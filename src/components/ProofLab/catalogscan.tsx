// Client side of the catalogue scan: prepares audio clips in the browser and sends them to the
// ClearVault backend, which signs the request and queries ACRCloud. The ACRCloud secret never
// reaches the browser.

import { currentLang, type Lang } from '../../i18n';

export interface ClipMeta {
  startSec: number;
  durationSec: number;
  stem: string | null; // null = clip of the full master
}

export type MatchKind = 'identical_recording' | 'sample_overlap';

export interface MatchSegment {
  uploadStartSec: number;
  uploadEndSec: number;
  refPlayOffsetSec: number | null;
  stem: string | null;
  score: number;
}

export interface CatalogMatch {
  kind: MatchKind;
  source: 'vendor_api';
  referenceId: string;
  referenceTitle: string | null;
  referenceArtist: string | null;
  referenceAlbum: string | null;
  referenceLabel: string | null;
  referenceReleaseDate: string | null;
  isrc: string | null;
  confidence: number;
  overlapRatio: number;
  segments: MatchSegment[];
  matchedStem: string | null;
  isSimulation: boolean;
}

export interface ScanError {
  clipIndex: number;
  code: number;
  message: string;
}

export interface CatalogScanResult {
  algorithm: 'acrcloud-identify-v1' | 'simulation-catalog-v0';
  status: 'completed' | 'partial' | 'unavailable';
  clipsScanned: number;
  clipsFailed: number;
  scannedSeconds: number;
  matches: CatalogMatch[];
  coverageNote: string;
  consentGiven: boolean;
  errors: ScanError[];
}

export type UnavailableCode = 'decode' | 'silent' | 'no_answer' | 'unreachable' | 'http' | 'timeout' | 'network' | 'error';

export type CatalogScanOutcome =
  | { state: 'skipped'; reason: 'consent_not_given' }
  // message = technical detail only; show it through unavailableText() so it follows the UI language.
  | { state: 'unavailable'; code: UnavailableCode; message: string; errors: ScanError[] }
  | { state: 'completed' | 'partial'; result: CatalogScanResult };

export interface CatalogScanProgress {
  stage: 'decoding' | 'uploading' | 'done';
  done: number;
  total: number;
}

export interface CatalogScanInput {
  master: File;
  stems: File[];
  consent: boolean;
  simulateMatch?: boolean; // only has an effect when the backend runs with MOCK_MODE=true
  apiBaseUrl?: string;
  apiToken?: string;
  onProgress?: (progress: CatalogScanProgress) => void;
  signal?: AbortSignal;
}

const SAMPLE_RATE = 22050;
const CLIP_SEC = 12;
const MIN_CLIP_SEC = 3;
const MIN_STRIDE_SEC = 15;
const MAX_MAIN_CLIPS = 24;
const MAX_TOTAL_CLIPS = 40; // must not exceed limits.maxClips on the backend
const SILENCE_DB = -50;
const REQUEST_TIMEOUT_MS = 120_000;

const round2 = (n: number): number => Math.round(n * 100) / 100;

function envValue(name: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return env?.[name];
}

// Empty = same origin, so the Vite dev proxy forwards /api to the backend (vite.config.ts).
const apiBase = (override?: string): string => (override ?? (envValue('VITE_API_URL') || '')).replace(/\/+$/, '');

export type BackendHealth = { online: false } | { online: true; mockMode: boolean };

export async function checkBackend(signal?: AbortSignal): Promise<BackendHealth> {
  try {
    const body = (await (await fetch(`${apiBase()}/api/health`, { signal })).json()) as { ok?: unknown; mockMode?: unknown };
    return body.ok === true ? { online: true, mockMode: body.mockMode === true } : { online: false };
  } catch {
    return { online: false };
  }
}
export interface TimelineHit {
  clipLabel: string;
  timeRange: string;
  startSec: number;
  score: number;
  trackLabel: string;
  refOffset: string | null;
  kind: MatchKind;
}

const fmtSec = (s: number): string => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

export function extractCatalogTimeline(outcome: CatalogScanOutcome | null | undefined): TimelineHit[] {
  if (!outcome || (outcome.state !== 'completed' && outcome.state !== 'partial')) return [];

  const hits: TimelineHit[] = [];
  for (const match of outcome.result.matches) {
    const trackLabel = [match.referenceTitle, match.referenceArtist].filter(Boolean).join(' – ') || match.referenceId;
    for (const seg of match.segments) {
      hits.push({
        clipLabel: seg.stem ? `Stem: ${seg.stem}` : 'Master mix',
        timeRange: `${fmtSec(seg.uploadStartSec)} – ${fmtSec(seg.uploadEndSec)}`,
        startSec: seg.uploadStartSec,
        score: Math.round(seg.score),
        trackLabel,
        refOffset: seg.refPlayOffsetSec !== null ? fmtSec(seg.refPlayOffsetSec) : null,
        kind: match.kind,
      });
    }
  }

  // Sortăm cronologic după poziția în piesa încărcată
  return hits.sort((a, b) => a.startSec - b.startSec || b.score - a.score);
}
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function decodeMono(file: File): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  const mono = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
  }
  return mono;
}

function rmsDb(samples: Float32Array, from: number, to: number): number {
  let energy = 0;
  for (let i = from; i < to; i++) energy += samples[i] * samples[i];
  const rms = Math.sqrt(energy / Math.max(1, to - from));
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

// Evenly spaced clip starts across the master, capped so one scan never exceeds MAX_MAIN_CLIPS requests.
export function planMainStarts(totalSec: number): number[] {
  if (totalSec <= CLIP_SEC) return [0];
  const lastStart = totalSec - CLIP_SEC;
  const stride = Math.max(MIN_STRIDE_SEC, lastStart / (MAX_MAIN_CLIPS - 1));
  const starts: number[] = [];
  for (let s = 0; s <= lastStart + 1e-6; s += stride) starts.push(round2(s));
  return starts;
}

// Start (in seconds) of the loudest window: the part of a stem most likely to be audible and matchable.
export function findLoudestWindowStart(samples: Float32Array, sampleRate: number, windowSec: number): number {
  const buckets = Math.floor(samples.length / sampleRate);
  if (buckets <= windowSec) return 0;
  const energy = new Float64Array(buckets);
  for (let b = 0; b < buckets; b++) {
    let e = 0;
    for (let i = b * sampleRate; i < (b + 1) * sampleRate; i++) e += samples[i] * samples[i];
    energy[b] = e;
  }
  let sum = 0;
  for (let b = 0; b < windowSec; b++) sum += energy[b];
  let best = sum;
  let bestStart = 0;
  for (let b = windowSec; b < buckets; b++) {
    sum += energy[b] - energy[b - windowSec];
    if (sum > best) {
      best = sum;
      bestStart = b - windowSec + 1;
    }
  }
  return bestStart;
}

interface ClipPayload {
  meta: ClipMeta;
  blob: Blob;
}

function makeClip(samples: Float32Array, startSec: number, stem: string | null): ClipPayload | null {
  const from = Math.floor(startSec * SAMPLE_RATE);
  const to = Math.min(samples.length, from + CLIP_SEC * SAMPLE_RATE);
  if (to - from < MIN_CLIP_SEC * SAMPLE_RATE) return null;
  if (rmsDb(samples, from, to) < SILENCE_DB) return null; // silence cannot match, and costs a request
  return {
    meta: { startSec: round2(startSec), durationSec: round2((to - from) / SAMPLE_RATE), stem },
    blob: encodeWav(samples.subarray(from, to), SAMPLE_RATE),
  };
}

const unavailable = (code: UnavailableCode, message = '', errors: ScanError[] = []): CatalogScanOutcome => ({
  state: 'unavailable',
  code,
  message,
  errors,
});

function isScanResult(value: unknown): value is CatalogScanResult {
  const v = value as Partial<CatalogScanResult> | null;
  return !!v && typeof v === 'object' && typeof v.status === 'string' && Array.isArray(v.matches);
}

export async function scanCatalog(input: CatalogScanInput): Promise<CatalogScanOutcome> {
  if (!input.consent) return { state: 'skipped', reason: 'consent_not_given' };

  const baseUrl = apiBase(input.apiBaseUrl);
  const apiToken = input.apiToken ?? envValue('VITE_API_TOKEN');
  const report = (stage: CatalogScanProgress['stage'], done: number, total: number): void =>
    input.onProgress?.({ stage, done, total });

  const clips: ClipPayload[] = [];
  const stemTotal = input.stems.length;

  try {
    report('decoding', 0, stemTotal + 1);
    const master = await decodeMono(input.master);
    for (const start of planMainStarts(master.length / SAMPLE_RATE)) {
      const clip = makeClip(master, start, null);
      if (clip) clips.push(clip);
    }
    report('decoding', 1, stemTotal + 1);
  } catch (err) {
    return unavailable('decode', err instanceof Error ? err.message : '');
  }

  // One clip per stem, taken from its loudest window. A stem that fails to decode is skipped, not fatal.
  const stemBudget = Math.max(0, MAX_TOTAL_CLIPS - clips.length);
  for (const [i, stemFile] of input.stems.slice(0, stemBudget).entries()) {
    try {
      const data = await decodeMono(stemFile);
      const clip = makeClip(data, findLoudestWindowStart(data, SAMPLE_RATE, CLIP_SEC), stemFile.name);
      if (clip) clips.push(clip);
    } catch {
      // Skipped stems show up in the scan coverage: clipsScanned is lower than the number of files.
    }
    report('decoding', i + 2, stemTotal + 1);
  }

  if (clips.length === 0) return unavailable('silent');

  const form = new FormData();
  form.append('consent', 'true');
  form.append('meta', JSON.stringify(clips.map((c) => c.meta)));
  if (input.simulateMatch) form.append('mockMatch', 'true');
  clips.forEach((c, i) => form.append('clips', c.blob, `clip-${i}.wav`));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  input.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  try {
    report('uploading', 0, clips.length);
    const res = await fetch(`${baseUrl}/api/catalog-scan`, {
      method: 'POST',
      body: form,
      headers: apiToken ? { 'x-api-key': apiToken } : undefined,
      signal: controller.signal,
    });

    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (isScanResult(body)) {
      if (body.status === 'unavailable') {
        return unavailable('no_answer', '', body.errors);
      }
      report('done', clips.length, clips.length);
      return { state: body.status === 'partial' ? 'partial' : 'completed', result: body };
    }
    // No JSON at all = not our backend: dev server without the /api proxy, or the backend is down (the proxy answers 5xx).
    if (!body) return unavailable('unreachable', String(res.status));
    const code = (body as { error?: unknown }).error;
    return unavailable('http', `HTTP ${res.status}${typeof code === 'string' ? ` · ${code}` : ''}`);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return unavailable('timeout');
    return unavailable('network');
  } finally {
    clearTimeout(timer);
  }
}

export interface CatalogCertificateSummary {
  state: CatalogScanOutcome['state'];
  algorithm: string | null;
  isSimulation: boolean;
  clipsScanned: number;
  scannedSeconds: number;
  matches: {
    referenceId: string;
    title: string | null;
    artist: string | null;
    isrc: string | null;
    kind: MatchKind;
    confidence: number;
    overlapRatio: number;
    matchedStem: string | null;
  }[];
  coverageNote: string;
  summary: string; // formatCatalogSummary(), human-readable
}

// Compact, signature-friendly summary for the certificate payload (no raw segments).
export function catalogForCertificate(outcome: CatalogScanOutcome): CatalogCertificateSummary {
  if (outcome.state === 'skipped') {
    return {
      state: 'skipped', algorithm: null, isSimulation: false, clipsScanned: 0, scannedSeconds: 0, matches: [],
      coverageNote: 'Catalogue scan not performed: the creator did not consent to third-party scanning.',
      summary: formatCatalogSummary(outcome),
    };
  }
  if (outcome.state === 'unavailable') {
    return {
      state: 'unavailable', algorithm: null, isSimulation: false, clipsScanned: 0, scannedSeconds: 0, matches: [],
      coverageNote: `Catalogue scan not completed: ${unavailableText(outcome, 'en')}.`,
      summary: formatCatalogSummary(outcome),
    };
  }
  const r = outcome.result;
  return {
    state: outcome.state,
    algorithm: r.algorithm,
    isSimulation: r.algorithm === 'simulation-catalog-v0',
    clipsScanned: r.clipsScanned - r.clipsFailed,
    scannedSeconds: r.scannedSeconds,
    matches: r.matches.map((m) => ({
      referenceId: m.referenceId,
      title: m.referenceTitle,
      artist: m.referenceArtist,
      isrc: m.isrc,
      kind: m.kind,
      confidence: m.confidence,
      overlapRatio: m.overlapRatio,
      matchedStem: m.matchedStem,
    })),
    coverageNote: r.coverageNote,
    summary: formatCatalogSummary(outcome),
  };
}

const UNAVAILABLE: Record<Lang, Record<UnavailableCode, (detail: string) => string>> = {
  ro: {
    decode: (d) => `masterul nu a putut fi decodat pentru scanare${d ? ` (${d})` : ''}`,
    silent: () => 'nu s-a găsit audio audibil de scanat',
    no_answer: () => 'serviciul de recunoaștere nu a răspuns pentru niciun fragment',
    unreachable: (d) => `backend-ul ClearVault nu răspunde (HTTP ${d}); pornește-l cu npm run dev:all`,
    http: (d) => `backend-ul a refuzat scanarea (${d})`,
    timeout: () => 'scanarea a expirat sau a fost anulată',
    network: () => 'backend-ul ClearVault nu poate fi contactat; verifică VITE_API_URL și ALLOWED_ORIGINS din backend',
    error: (d) => d,
  },
  en: {
    decode: (d) => `the master could not be decoded for scanning${d ? ` (${d})` : ''}`,
    silent: () => 'no audible audio was found to scan',
    no_answer: () => 'the recognition service did not answer for any clip',
    unreachable: (d) => `ClearVault backend unreachable (HTTP ${d}); start it with npm run dev:all`,
    http: (d) => `the backend rejected the scan (${d})`,
    timeout: () => 'the scan timed out or was cancelled',
    network: () => 'could not reach the ClearVault backend; check VITE_API_URL and the backend ALLOWED_ORIGINS',
    error: (d) => d,
  },
};

// Localised reason for an unavailable scan (the outcome keeps only a code and a technical detail).
export const unavailableText = (outcome: Extract<CatalogScanOutcome, { state: 'unavailable' }>, lang: Lang = currentLang()): string =>
  UNAVAILABLE[lang][outcome.code](outcome.message);

const SUMMARY = {
  ro: { skipped: 'Catalog Scan: Neautorizat de artist', unavailable: 'Catalog Scan: Indisponibil', sim: ' [SIMULARE]', completed: 'FINALIZAT', partial: 'PARȚIAL', none: (n: number) => `0 potriviri (${n} fragmente scanate)`, some: (n: number) => `${n} potrivire(i)` },
  en: { skipped: 'Catalog Scan: Not authorised by the artist', unavailable: 'Catalog Scan: Unavailable', sim: ' [SIMULATION]', completed: 'COMPLETED', partial: 'PARTIAL', none: (n: number) => `0 matches (${n} clips scanned)`, some: (n: number) => `${n} match(es)` },
};

// One-line human summary, shared by the certificate payload and the Proof Lab UI.
export function formatCatalogSummary(outcome: CatalogScanOutcome | null | undefined, lang: Lang = currentLang()): string {
  if (!outcome) return '—';
  const t = SUMMARY[lang];
  if (outcome.state === 'skipped') return t.skipped;
  if (outcome.state === 'unavailable') return `${t.unavailable} — ${unavailableText(outcome, lang)}`;
  const r = outcome.result;
  const head = t[outcome.state] + (r.algorithm === 'simulation-catalog-v0' ? t.sim : '');
  if (r.matches.length === 0) return `${head} · ${t.none(r.clipsScanned)}`;
  return `${head} · ${t.some(r.matches.length)}: ${r.matches
    .map((m) => `${[m.referenceTitle, m.referenceArtist].filter(Boolean).join(' – ') || m.referenceId} (${Math.round(m.confidence * 100)}%)`)
    .join(', ')}`;
}
