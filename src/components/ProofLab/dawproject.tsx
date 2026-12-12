import { computeFileSha256 } from './hashcalculation';
import type { DawProjectAnalysis, DawProjectFormat } from './interfaces';



type ParsedProject = Omit<DawProjectAnalysis, 'filename' | 'sizeBytes' | 'sha256'>;

const TAIL_BYTES = 2 * 1024 * 1024;
const FLP_READ_BYTES = 1024 * 1024;

const invalid = (format: DawProjectFormat, details: string): ParsedProject => ({
  format,
  structureValid: false,
  detectedDaw: null,
  detectedVersion: null,
  trackCount: null,
  details,
});

const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

function formatFromExtension(ext: string): DawProjectFormat {
  if (ext === 'als') return 'ableton';
  if (ext === 'flp') return 'fl_studio';
  if (ext === 'rpp') return 'reaper';
  if (ext === 'logicx' || ext === 'zip') return 'logic';
  return 'unverifiable';
}

async function parseAbleton(file: File): Promise<ParsedProject> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x1f || head[1] !== 0x8b) {
    return invalid('ableton', 'Fișierul .als nu este un Live Set comprimat gzip.');
  }
  const xml = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const match = xml.match(/<Ableton\b[^>]*\bCreator="([^"]+)"/);
  if (!match) return invalid('ableton', 'Nu s-a găsit elementul rădăcină <Ableton>.');

  const creator = match[1];
  const trackCount = (xml.match(/<(?:AudioTrack|MidiTrack)\s/g) ?? []).length;
  return {
    format: 'ableton',
    structureValid: true,
    detectedDaw: 'Ableton Live',
    detectedVersion: creator.replace(/^Ableton Live\s*/i, '') || null,
    trackCount,
    details: `Live Set valid, creat de "${creator}".`,
  };
}

async function parseFlStudio(file: File): Promise<ParsedProject> {
  const buf = new Uint8Array(await file.slice(0, Math.min(file.size, FLP_READ_BYTES)).arrayBuffer());
  if (buf.length < 22 || ascii(buf, 0, 4) !== 'FLhd') {
    return invalid('fl_studio', 'Lipsește antetul FLhd.');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 8 + view.getUint32(4, true);
  if (pos + 8 > buf.length || ascii(buf, pos, pos + 4) !== 'FLdt') {
    return invalid('fl_studio', 'Lipsește blocul de date FLdt.');
  }
  pos += 8;

  let version: string | null = null;
  while (pos < buf.length && version === null) {
    const id = buf[pos++];
    if (id < 64) {
      pos += 1;
    } else if (id < 128) {
      pos += 2;
    } else if (id < 192) {
      pos += 4;
    } else {
      let len = 0;
      let shift = 0;
      let b: number;
      do {
        b = buf[pos++];
        len += (b & 0x7f) * 2 ** shift;
        shift += 7;
      } while ((b & 0x80) !== 0 && pos < buf.length);
      if (id === 199) {
        version = ascii(buf, pos, Math.min(pos + len, buf.length)).replace(/\0/g, '').trim();
      }
      pos += len;
    }
  }

  return {
    format: 'fl_studio',
    structureValid: true,
    detectedDaw: 'FL Studio',
    detectedVersion: version,
    trackCount: null,
    details: version ? `Proiect FL Studio valid, versiunea ${version}.` : 'Proiect FL Studio valid, versiune necunoscută.',
  };
}

async function parseReaper(file: File): Promise<ParsedProject> {
  const text = await file.text();
  const match = text.match(/^\uFEFF?<REAPER_PROJECT\s+\S+\s+"([^"]+)"/);
  if (!match) return invalid('reaper', 'Fișierul nu începe cu <REAPER_PROJECT>.');
  const trackCount = (text.match(/^\s*<TRACK\b/gm) ?? []).length;
  return {
    format: 'reaper',
    structureValid: true,
    detectedDaw: 'REAPER',
    detectedVersion: match[1],
    trackCount,
    details: `Proiect REAPER valid, versiunea ${match[1]}.`,
  };
}

async function parseLogic(file: File): Promise<ParsedProject> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    return invalid('logic', 'Proiectul Logic trebuie încărcat ca arhivă .zip a pachetului .logicx.');
  }
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - TAIL_BYTES)).arrayBuffer());
  const names = new TextDecoder('latin1').decode(tail).toLowerCase();
  if (!names.includes('projectdata')) {
    return invalid('logic', 'Arhiva nu conține ProjectData, deci nu pare un pachet Logic Pro.');
  }
  return {
    format: 'logic',
    structureValid: true,
    detectedDaw: 'Logic Pro',
    detectedVersion: null,
    trackCount: null,
    details: 'Pachet Logic Pro valid (ProjectData prezent).',
  };
}

export async function analyzeDawProject(file: File): Promise<DawProjectAnalysis> {
  const sha256 = await computeFileSha256(file);
  const base = { filename: file.name, sizeBytes: file.size, sha256 };
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const format = formatFromExtension(ext);

  try {
    if (format === 'ableton') return { ...base, ...(await parseAbleton(file)) };
    if (format === 'fl_studio') return { ...base, ...(await parseFlStudio(file)) };
    if (format === 'reaper') return { ...base, ...(await parseReaper(file)) };
    if (format === 'logic') return { ...base, ...(await parseLogic(file)) };
  } catch {
    return { ...base, ...invalid(format, 'Fișierul nu a putut fi citit ca proiect valid.') };
  }

  return {
    ...base,
    ...invalid('unverifiable', `Formatul .${ext} este acceptat, dar structura lui nu poate fi verificată în browser.`),
  };
}

export function declaredDawMatches(declared: string, format: DawProjectFormat): boolean {
  const aliases: Record<DawProjectFormat, string[]> = {
    ableton: ['ableton'],
    fl_studio: ['fl studio', 'fruity'],
    reaper: ['reaper'],
    logic: ['logic'],
    unverifiable: [],
  };
  const d = declared.trim().toLowerCase();
  return aliases[format].some((alias) => d.includes(alias));
}