import type { MetadataFileScan, MetadataFinding, MetadataScanResult, Signature } from "./interfaces";


const SIGNATURES: Signature[] = [
  { label: 'Suno', pattern: /\bsuno(?:\.ai|\.com)?\b/i, kind: 'generator' },
  { label: 'Udio', pattern: /\budio\b/i, kind: 'generator' },
  { label: 'ElevenLabs', pattern: /\beleven\s?labs\b/i, kind: 'generator' },
  { label: 'Stable Audio', pattern: /\bstable\s?audio\b|\bstability\.ai\b/i, kind: 'generator' },
  { label: 'MusicGen / AudioCraft', pattern: /\bmusicgen\b|\baudiocraft\b/i, kind: 'generator' },
  { label: 'Google Lyria', pattern: /\blyria\b/i, kind: 'generator' },
  { label: 'Riffusion', pattern: /\briffusion\b/i, kind: 'generator' },
  { label: 'Mubert', pattern: /\bmubert\b/i, kind: 'generator' },
  { label: 'Soundraw', pattern: /\bsoundraw\b/i, kind: 'generator' },
  { label: 'Boomy', pattern: /\bboomy\b/i, kind: 'generator' },
  { label: 'AIVA', pattern: /\baiva\b/i, kind: 'generator' },
  { label: 'Beatoven', pattern: /\bbeatoven\b/i, kind: 'generator' },
  { label: 'Conversie vocală (RVC / So-VITS / DiffSinger)', pattern: /\brvc\b|\bso-?vits(?:-?svc)?\b|\bdiff-?singer\b/i, kind: 'generator' },
  { label: 'Demucs', pattern: /\bdemucs\b/i, kind: 'separator' },
  { label: 'Spleeter', pattern: /\bspleeter\b/i, kind: 'separator' },
  { label: 'LALAL.AI', pattern: /\blalal(?:\.ai)?\b/i, kind: 'separator' },
  { label: 'Moises', pattern: /\bmoises\b/i, kind: 'separator' },
  { label: 'LANDR', pattern: /\blandr\b/i, kind: 'assistive' },
  { label: 'eMastered', pattern: /\bemastered\b/i, kind: 'assistive' },
  { label: 'CloudBounce', pattern: /\bcloudbounce\b/i, kind: 'assistive' },
  { label: 'iZotope', pattern: /\bizotope\b/i, kind: 'assistive' },
];

const MAX_TAG_BYTES = 8 * 1024 * 1024;
const MAX_CHUNK_BYTES = 512 * 1024;
const COMPOSITE_RE = /compositewithtrainedalgorithmicmedia/gi;
const TRAINED_RE = /trainedalgorithmicmedia/i;
const C2PA_RE = /c2pa|jumb/i;

interface ParsedMeta {
  container: 'mp3' | 'wav';
  fields: Record<string, string>;
  raw: string;
  c2pa: boolean;
}

const latin1 = (b: Uint8Array): string => new TextDecoder('latin1').decode(b);
const ascii = (b: Uint8Array, s: number, e: number): string => String.fromCharCode(...b.subarray(s, e));
const printable = (s: string): string => s.replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim();

function addField(fields: Record<string, string>, key: string, value: string): void {
  const v = value.trim();
  if (!v) return;
  let k = key;
  let n = 2;
  while (k in fields) k = `${key}#${n++}`;
  fields[k] = v;
}

const syncsafe = (b: Uint8Array, o: number): number =>
  ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);

function decodeId3Text(bytes: Uint8Array, enc: number): string {
  let label = 'utf-8';
  let body = bytes;
  if (enc === 0) {
    label = 'latin1';
  } else if (enc === 1) {
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      label = 'utf-16be';
      body = bytes.subarray(2);
    } else {
      label = 'utf-16le';
      body = bytes.subarray(bytes[0] === 0xff && bytes[1] === 0xfe ? 2 : 0);
    }
  } else if (enc === 2) {
    label = 'utf-16be';
  }
  return new TextDecoder(label).decode(body).replace(/\0+/g, ' | ').replace(/( \| )+$/, '').trim();
}

async function readId3(file: File): Promise<ParsedMeta | null> {
  const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (head.length < 10 || ascii(head, 0, 3) !== 'ID3') return null;

  const major = head[3];
  const tagSize = syncsafe(head, 6);
  const buf = new Uint8Array(await file.slice(10, 10 + Math.min(tagSize, MAX_TAG_BYTES)).arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const fields: Record<string, string> = {};
  const rawParts: string[] = [];
  let c2pa = false;

  let pos = 0;
  if (head[5] & 0x40 && buf.length >= 4) {
    pos = major === 4 ? syncsafe(buf, 0) : view.getUint32(0) + 4;
  }
  const idLen = major === 2 ? 3 : 4;
  const hdrLen = major === 2 ? 6 : 10;

  while (pos + hdrLen <= buf.length) {
    const id = ascii(buf, pos, pos + idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const size =
      major === 2
        ? (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5]
        : major === 4
          ? syncsafe(buf, pos + 4)
          : view.getUint32(pos + 4);
    if (size <= 0) break;
    const start = pos + hdrLen;
    const body = buf.subarray(start, Math.min(start + size, buf.length));

    if (id[0] === 'T') {
      addField(fields, id, decodeId3Text(body.subarray(1), body[0]));
    } else if (id === 'COMM' || id === 'COM' || id === 'USLT' || id === 'ULT') {
      addField(fields, id, decodeId3Text(body.subarray(4), body[0]));
    } else if (id === 'GEOB' || id === 'GEO' || id === 'PRIV' || id === 'PRV') {
      const text = latin1(body);
      rawParts.push(text);
      if (C2PA_RE.test(text.slice(0, 256))) c2pa = true;
      addField(fields, id, printable(text.slice(0, 160)));
    }
    pos = start + size;
  }

  const raw = rawParts.join('\n');
  if (C2PA_RE.test(raw)) c2pa = true;
  return { container: 'mp3', fields, raw, c2pa };
}

async function readWav(file: File): Promise<ParsedMeta | null> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (head.length < 12 || ascii(head, 0, 4) !== 'RIFF' || ascii(head, 8, 12) !== 'WAVE') return null;

  const fields: Record<string, string> = {};
  const rawParts: string[] = [];
  let c2pa = false;
  let pos = 12;

  for (let n = 0; n < 256 && pos + 8 <= file.size; n++) {
    const h = new Uint8Array(await file.slice(pos, pos + 8).arrayBuffer());
    const id = ascii(h, 0, 4);
    const size = new DataView(h.buffer).getUint32(4, true);
    const bodyStart = pos + 8;

    if (id !== 'data' && id !== 'fmt ') {
      const body = new Uint8Array(
        await file.slice(bodyStart, bodyStart + Math.min(size, MAX_CHUNK_BYTES)).arrayBuffer()
      );
      const lower = id.toLowerCase();

      if (id === 'LIST' && body.length >= 4 && ascii(body, 0, 4) === 'INFO') {
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        let p = 4;
        while (p + 8 <= body.length) {
          const sid = ascii(body, p, p + 4);
          const ssz = view.getUint32(p + 4, true);
          addField(fields, `INFO:${sid}`, latin1(body.subarray(p + 8, Math.min(p + 8 + ssz, body.length))).replace(/\0+$/, ''));
          p += 8 + ssz + (ssz % 2);
        }
      } else if (id === 'bext') {
        addField(fields, 'bext:Description', latin1(body.subarray(0, 256)).split('\0')[0]);
        addField(fields, 'bext:Originator', latin1(body.subarray(256, 288)).split('\0')[0]);
        if (body.length > 602) addField(fields, 'bext:CodingHistory', printable(latin1(body.subarray(602))));
      } else if (id === 'iXML') {
        const text = latin1(body);
        rawParts.push(text);
        addField(fields, 'iXML', printable(text).slice(0, 400));
      } else if (lower === 'c2pa') {
        c2pa = true;
        rawParts.push(latin1(body));
      } else if (lower === 'id3 ') {
        const text = latin1(body);
        rawParts.push(text);
        addField(fields, 'id3 chunk', printable(text).slice(0, 400));
      }
    }
    pos = bodyStart + size + (size % 2);
  }

  const raw = rawParts.join('\n');
  if (C2PA_RE.test(raw)) c2pa = true;
  return { container: 'wav', fields, raw, c2pa };
}

async function scanFile(file: File): Promise<{ scan: MetadataFileScan; findings: MetadataFinding[] }> {
  const findings: MetadataFinding[] = [];
  const empty: MetadataFileScan = { filename: file.name, container: 'unknown', fields: {}, c2paManifestPresent: false };

  let parsed: ParsedMeta | null = null;
  try {
    parsed = (await readId3(file)) ?? (await readWav(file));
  } catch {
    findings.push({
      code: 'METADATA_UNREADABLE',
      severity: 'info',
      filename: file.name,
      field: '-',
      value: '-',
      detail: 'Metadatele nu au putut fi citite. Absența lor nu este o dovadă în niciun sens.',
    });
    return { scan: empty, findings };
  }
  if (!parsed) return { scan: empty, findings };

  const seen = new Set<string>();
  for (const [field, value] of Object.entries(parsed.fields)) {
    for (const sig of SIGNATURES) {
      if (!sig.pattern.test(value)) continue;
      const key = `${sig.label}|${sig.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const meta =
        sig.kind === 'generator'
          ? { code: 'AI_GENERATOR_TAG' as const, severity: 'critical' as const, detail: `Metadatele indică un generator AI: ${sig.label}.` }
          : sig.kind === 'separator'
            ? { code: 'STEM_SEPARATION_TOOL' as const, severity: 'warning' as const, detail: `Software de separare automată (${sig.label}). Stem-urile pot proveni din separarea unui mix existent.` }
            : { code: 'ASSISTIVE_AI_TOOL' as const, severity: 'info' as const, detail: `Mastering asistat (${sig.label}). Permis de politică, dar declarat.` };
      findings.push({ ...meta, filename: file.name, field, value: value.slice(0, 120) });
    }
  }

  const rawWithoutComposite = parsed.raw.replace(COMPOSITE_RE, '');
  if (TRAINED_RE.test(rawWithoutComposite)) {
    findings.push({
      code: 'AI_SOURCE_DECLARED',
      severity: 'critical',
      filename: file.name,
      field: 'c2pa/digitalSourceType',
      value: 'trainedAlgorithmicMedia',
      detail: 'Un manifest de proveniență declară conținut generat de un model antrenat.',
    });
  } else if (parsed.raw.search(/compositewithtrainedalgorithmicmedia/i) !== -1) {
    findings.push({
      code: 'AI_SOURCE_COMPOSITE',
      severity: 'warning',
      filename: file.name,
      field: 'c2pa/digitalSourceType',
      value: 'compositeWithTrainedAlgorithmicMedia',
      detail: 'Manifestul declară conținut compus parțial cu AI. Necesită verificare umană.',
    });
  }

  if (parsed.c2pa) {
    findings.push({
      code: 'C2PA_MANIFEST_PRESENT',
      severity: 'info',
      filename: file.name,
      field: 'c2pa',
      value: 'prezent',
      detail: 'Manifest C2PA detectat. Semnătura lui nu a fost validată criptografic aici.',
    });
  }

  return {
    scan: { filename: file.name, container: parsed.container, fields: parsed.fields, c2paManifestPresent: parsed.c2pa },
    findings,
  };
}

export async function scanMetadata(files: File[]): Promise<MetadataScanResult> {
  const results = await Promise.all(files.map(scanFile));
  const findings = results.flatMap((r) => r.findings);
  const verdict: MetadataScanResult['verdict'] = findings.some((f) => f.severity === 'critical')
    ? 'ai_declared'
    : findings.some((f) => f.severity === 'warning')
      ? 'suspicious'
      : 'no_signals';

  return {
    algorithm: 'clearvault-metascan-v1',
    files: results.map((r) => r.scan),
    findings,
    verdict,
    watermarkDetection: {
      status: 'not_available',
      note: 'Watermark-urile proprietare ale generatoarelor nu pot fi detectate fără detectoarele vendorilor. Slot rezervat pentru integrare în backend.',
    },
  };
}