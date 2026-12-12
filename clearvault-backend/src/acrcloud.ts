import { createHmac } from 'node:crypto';
import { config } from './config.js';

export interface AcrTrack {
  acrid: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  label: string | null;
  releaseDate: string | null;
  isrc: string | null;
  score: number; // 0..100
  playOffsetSec: number | null;
}

export type AcrOutcome =
  | { kind: 'match'; tracks: AcrTrack[] }
  | { kind: 'no_match' }
  | { kind: 'error'; code: number; message: string };

interface RawMusic {
  acrid?: string;
  title?: string;
  artists?: { name?: string }[];
  album?: { name?: string };
  label?: string;
  release_date?: string;
  score?: number;
  play_offset_ms?: number;
  external_ids?: { isrc?: string | string[] };
}

interface RawResponse {
  status?: { code?: number; msg?: string };
  metadata?: { music?: RawMusic[]; custom_files?: RawMusic[] };
}

const firstString = (v: string | string[] | undefined): string | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

function toTrack(raw: RawMusic, index: number): AcrTrack {
  return {
    acrid: raw.acrid ?? `unknown-${index}`,
    title: raw.title ?? null,
    artist: raw.artists?.map((a) => a.name).filter(Boolean).join(', ') || null,
    album: raw.album?.name ?? null,
    label: raw.label ?? null,
    releaseDate: raw.release_date ?? null,
    isrc: firstString(raw.external_ids?.isrc),
    score: typeof raw.score === 'number' ? raw.score : 0,
    playOffsetSec: typeof raw.play_offset_ms === 'number' ? raw.play_offset_ms / 1000 : null,
  };
}

// Signing scheme from the ACRCloud Identification API docs:
// HMAC-SHA1 over "POST\n/v1/identify\n{access_key}\n{data_type}\n1\n{timestamp}", base64-encoded.
function signRequest(timestamp: string): string {
  const stringToSign = ['POST', '/v1/identify', config.acr.accessKey, 'audio', '1', timestamp].join('\n');
  return createHmac('sha1', config.acr.accessSecret).update(stringToSign).digest('base64');
}

async function postOnce(audio: Buffer, filename: string, contentType: string): Promise<AcrOutcome> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const form = new FormData();
  form.append('sample', new Blob([new Uint8Array(audio)], { type: contentType }), filename);
  form.append('access_key', config.acr.accessKey);
  form.append('sample_bytes', String(audio.length));
  form.append('timestamp', timestamp);
  form.append('signature', signRequest(timestamp));
  form.append('data_type', 'audio');
  form.append('signature_version', '1');

  const res = await fetch(`https://${config.acr.host}/v1/identify`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(config.limits.requestTimeoutMs),
  });
  if (res.status >= 500) throw new Error(`ACRCloud HTTP ${res.status}`);

  const body = (await res.json()) as RawResponse;
  const code = body.status?.code ?? -1;

  if (code === 0) {
    const raw = [...(body.metadata?.music ?? []), ...(body.metadata?.custom_files ?? [])];
    return raw.length > 0 ? { kind: 'match', tracks: raw.map(toTrack) } : { kind: 'no_match' };
  }
  if (code === 1001) return { kind: 'no_match' };
  return { kind: 'error', code, message: body.status?.msg ?? 'Unknown ACRCloud error' };
}

// One retry for network failures and 5xx responses. Application-level error codes are not retried.
export async function identifyClip(audio: Buffer, filename: string, contentType: string): Promise<AcrOutcome> {
  let lastMessage = 'Request failed';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await postOnce(audio, filename, contentType);
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : 'Request failed';
    }
  }
  return { kind: 'error', code: -1, message: lastMessage };
}
