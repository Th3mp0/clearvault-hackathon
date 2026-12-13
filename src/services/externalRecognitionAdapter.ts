// Recognition providers behind one interface. The local reference library always runs offline;
// cloud providers switch on when their VITE_* keys are present (see .env.example) and need no UI change.

export type ReferenceSource = {
  id: string;
  title: string;
  licensor: string; // who can grant a licence for it: matched against a certificate's licensor
  pack: string;
  bucket: 'Splice' | 'Tracklib' | 'Global Records Vault';
  url: string;
};

const REFS = `${import.meta.env.BASE_URL}audio/refs/`;

/** Bundled offline reference bucket: commercial sample packs plus the label's private vault. */
export const LOCAL_REFERENCES: ReferenceSource[] = [
  {
    id: 'SPL-94821',
    title: 'Midnight Noir Vocal Pack — Loop 04',
    licensor: 'Splice Sounds',
    pack: 'Midnight Noir Vocal Pack',
    bucket: 'Splice',
    url: `${REFS}splice_midnight-noir-vox_loop04.wav`,
  },
  {
    id: 'TL-808-12',
    title: 'Generic 808 Kit — Trap Loop 12',
    licensor: 'Tracklib',
    pack: 'Generic 808 Kit',
    bucket: 'Tracklib',
    url: `${REFS}tracklib_generic-808_loop12.wav`,
  },
  {
    id: 'GR-204',
    title: 'Global Records Vault — Demo Ref #GR-204',
    licensor: 'Global Records',
    pack: 'Global Records Vault',
    bucket: 'Global Records Vault',
    url: `${REFS}global-records_vault_gr-204.wav`,
  },
];

export type CloudMatch = { provider: string; title: string; artist: string; offsetSec: number | null; score: number | null };

export interface RecognitionAdapter {
  id: 'audd' | 'pex';
  label: string;
  configured: boolean;
  /** Identifies a short snippet (≤ 15 s works for every provider). */
  recognize(snippet: Blob): Promise<CloudMatch[]>;
}

const env = import.meta.env;
// Uploads of a whole master need longer than a JSON lookup, but no provider call may hang the scan forever.
const UPLOAD_TIMEOUT_MS = 15_000;

// AudD: one multipart POST with the API token (https://docs.audd.io/).
const audd: RecognitionAdapter = {
  id: 'audd',
  label: 'AudD',
  configured: !!env.VITE_AUDD_API_TOKEN,
  async recognize(snippet) {
    const form = new FormData();
    form.append('api_token', env.VITE_AUDD_API_TOKEN ?? '');
    form.append('file', snippet, 'snippet.wav');
    const res = await fetch('https://api.audd.io/', { method: 'POST', body: form, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`AudD HTTP ${res.status}`);
    const body = (await res.json()) as { status: string; result: { title: string; artist: string; timecode?: string } | null };
    if (body.status !== 'success' || !body.result) return [];
    const [m, s] = (body.result.timecode ?? '').split(':').map(Number);
    return [{ provider: 'AudD', title: body.result.title, artist: body.result.artist, offsetSec: Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : null, score: null }];
  },
};

// Pex / Audible Magic: neural attribution for pitch-shifted or time-stretched material. Their APIs are
// contract-gated (no public REST endpoint), so the slot stays unconfigured until a backend relay exists.
const pex: RecognitionAdapter = {
  id: 'pex',
  label: 'Pex / Audible Magic',
  configured: false,
  recognize: () => Promise.reject(new Error('Pex requires a server-side relay')),
};

export const CLOUD_ADAPTERS: RecognitionAdapter[] = [audd, pex];

// ---- AI vocal-clone detector (Suno / Udio / voice-clone forensics) ----------------------------
// Looks for > 16 kHz vocoder phase-coherence artefacts, flattened MFCC variance and C2PA assertions. That needs the
// full-band 44.1/48 kHz file and a trained model, so it runs behind a relay: POST the vocal stem to
// VITE_AI_DETECTOR_URL, which answers { aiProbability: 0–1, c2paVerified: boolean | null }.

export type AiDetection = { aiProbability: number; c2paVerified: boolean | null };

export const AI_DETECTOR = {
  label: 'AI vocal-clone detector',
  configured: !!env.VITE_AI_DETECTOR_URL,
  async detect(vocal: Blob): Promise<AiDetection> {
    const res = await fetch(env.VITE_AI_DETECTOR_URL ?? '', { method: 'POST', body: vocal, headers: { 'Content-Type': vocal.type || 'audio/wav' }, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`AI detector HTTP ${res.status}`);
    const body = (await res.json()) as Partial<AiDetection>;
    const p = Number(body.aiProbability);
    if (!Number.isFinite(p)) throw new Error('AI detector: no aiProbability');
    return { aiProbability: Math.min(1, Math.max(0, p)), c2paVerified: typeof body.c2paVerified === 'boolean' ? body.c2paVerified : null };
  },
};

// ---- Sample licence certificates ------------------------------------------------------------

export type LicenseCertificate = {
  fileName: string;
  licensor: string;
  pack: string;
  licenseId: string;
  licensee: string;
  entity?: string;
  expires?: string; // ISO date
  readable: boolean; // false: a PDF / image the browser cannot read fields from → manual review
};

/** Licensors whose certificates the A&R desk accepts. */
export const KNOWN_LICENSORS = ['Splice Sounds', 'Tracklib', 'Loopcloud', 'Global Records'];

export type CertificateCheck = { valid: boolean; problems: string[] };

/** Reads a JSON certificate's fields; other formats are kept as an attachment for manual A&R review. */
export async function readCertificate(file: File): Promise<LicenseCertificate> {
  const blank = { fileName: file.name, licensor: '', pack: '', licenseId: '', licensee: '', readable: false };
  if (!file.name.toLowerCase().endsWith('.json')) return blank;
  try {
    const j = JSON.parse(await file.text()) as Record<string, unknown>;
    const str = (k: string) => (typeof j[k] === 'string' ? (j[k] as string) : '');
    return { fileName: file.name, licensor: str('licensor'), pack: str('pack'), licenseId: str('licenseId'), licensee: str('licensee'), entity: str('entity') || undefined, expires: str('expires') || undefined, readable: true };
  } catch {
    return blank;
  }
}

/** The demo's readable Splice receipt in the artist's own name, so the label's scan can match it to the detected loop. */
export const demoSpliceReceipt = (licensee: string, entity: string) =>
  new File(
    [JSON.stringify({ licensor: 'Splice Sounds', pack: 'Midnight Noir Vocal Pack', licenseId: 'SPL-94821', licensee, entity, expires: '2027-12-31', order: 'Splice order #SPL-94821 · royalty-free sample licence' }, null, 2)],
    'Splice_License_SPL-94821.json',
    { type: 'application/json' },
  );

/** Cross-checks the licensee against the submitting account and the expiry against today. */
export function checkCertificate(cert: LicenseCertificate, account: { name: string; entity: string }, today = new Date()): CertificateCheck {
  const problems: string[] = [];
  if (!cert.readable) problems.push('unreadable');
  else {
    if (!cert.licensor || !cert.licenseId) problems.push('fields');
    else if (!KNOWN_LICENSORS.some((l) => l.toLowerCase() === cert.licensor.trim().toLowerCase())) problems.push('licensor');
    if (cert.licensee.trim().toLowerCase() !== account.name.trim().toLowerCase()) problems.push('licensee');
    if (cert.entity && cert.entity !== account.entity) problems.push('entity');
    if (cert.expires && new Date(cert.expires) < today) problems.push('expired');
  }
  return { valid: problems.length === 0, problems };
}

/** A valid certificate covers a reference when licensor and pack agree. */
export const certificateCovers = (cert: LicenseCertificate, ref: ReferenceSource) =>
  cert.licensor.toLowerCase() === ref.licensor.toLowerCase() && ref.pack.toLowerCase().includes(cert.pack.toLowerCase()) && cert.pack.length > 0;
