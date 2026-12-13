import { timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { identifyClip } from './acrcloud.js';
import { aggregate, type ScanItem } from './aggregate.js';
import { clipKey, getCached, setCached } from './cache.js';
import { config } from './config.js';
import { mockItems } from './mock.js';
import type { ClipMeta } from './types.js';
import { requestRfc3161Timestamp } from './tsa.js';

const app = express();
app.disable('x-powered-by');

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || config.allowedOrigins.includes(origin)) callback(null, true);
      else callback(new Error('Origin not allowed'));
    },
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'x-api-key'],
  })
);

app.use(rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }));
app.use(express.json({ limit: '16kb' }));
function requireToken(req: Request, res: Response, next: NextFunction): void {
  if (!config.apiToken) return next();
  const given = Buffer.from(String(req.header('x-api-key') ?? ''));
  const expected = Buffer.from(config.apiToken);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or invalid x-api-key.' });
    return;
  }
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.limits.maxClipBytes, files: config.limits.maxClips, fields: 10 },
});

type AudioKind = 'wav' | 'mp3';

// Checks real file signatures instead of trusting the client's content type.
function detectAudio(buf: Buffer): AudioKind | null {
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

function parseMetas(raw: unknown, expected: number): ClipMeta[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== expected) return null;

  const out: ClipMeta[] = [];
  for (const item of parsed as Record<string, unknown>[]) {
    const { startSec, durationSec, stem } = item ?? {};
    if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec < 0) return null;
    if (
      typeof durationSec !== 'number' ||
      !Number.isFinite(durationSec) ||
      durationSec <= 0 ||
      durationSec > config.limits.maxClipDurationSec
    ) {
      return null;
    }
    if (stem !== null && stem !== undefined && (typeof stem !== 'string' || stem.length > 80)) return null;
    out.push({ startSec, durationSec, stem: typeof stem === 'string' ? stem : null });
  }
  return out;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (; ;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mockMode: config.mockMode });
});

app.post('/api/catalog-scan', requireToken, upload.array('clips', config.limits.maxClips), async (req, res) => {
  const files = (req.files ?? []) as Express.Multer.File[];
  const body = (req.body ?? {}) as Record<string, string>;

  if (body.consent !== 'true') {
    res.status(400).json({ error: 'CONSENT_REQUIRED', message: 'The creator must consent to third-party catalogue scanning.' });
    return;
  }
  if (files.length === 0) {
    res.status(400).json({ error: 'NO_CLIPS', message: 'Send at least one audio clip in the "clips" field.' });
    return;
  }
  const metas = parseMetas(body.meta, files.length);
  if (!metas) {
    res.status(400).json({
      error: 'INVALID_META',
      message: 'Field "meta" must be a JSON array with one { startSec, durationSec, stem } entry per clip.',
    });
    return;
  }
  const kinds = files.map((f) => detectAudio(f.buffer));
  if (kinds.some((k) => k === null)) {
    res.status(400).json({ error: 'UNSUPPORTED_AUDIO', message: 'Clips must be WAV or MP3 files.' });
    return;
  }

  let items: ScanItem[];
  if (config.mockMode) {
    items = mockItems(metas, body.mockMatch === 'true');
  } else {
    items = await mapLimit(files, config.limits.maxConcurrent, async (file, i) => {
      const key = clipKey(file.buffer);
      const cached = getCached(key);
      if (cached) return { meta: metas[i], outcome: cached };

      const kind = kinds[i] as AudioKind;
      const outcome = await identifyClip(file.buffer, `clip-${i}.${kind}`, kind === 'wav' ? 'audio/wav' : 'audio/mpeg');
      setCached(key, outcome);
      return { meta: metas[i], outcome };
    });
  }

  const result = aggregate(items, config.mockMode);
  console.log(
    `[catalog-scan] clips=${result.clipsScanned} failed=${result.clipsFailed} matches=${result.matches.length} status=${result.status}`
  );
  res.status(result.status === 'unavailable' ? 502 : 200).json(result);
});
app.post('/api/timestamp', requireToken, async (req, res) => {
  const sha256Hex = String((req.body as { sha256Hex?: unknown })?.sha256Hex ?? '').trim();
  if (!/^[0-9a-f]{64}$/i.test(sha256Hex)) {
    res.status(400).json({
      error: 'INVALID_HASH',
      message: 'Field "sha256Hex" must be a 64-character SHA-256 hex digest.',
    });
    return;
  }

  try {
    const tsa = await requestRfc3161Timestamp(sha256Hex);
    console.log(`[timestamp] authority=${tsa.tsaUrl} time=${tsa.certifiedTime}`);
    res.json(tsa);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'TSA request failed';
    console.warn(`[timestamp] failed: ${message}`);
    res.status(502).json({ error: 'TSA_UNAVAILABLE', message });
  }
});

// Express 5 forwards errors from async handlers here.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? 'CLIP_TOO_LARGE' : 'UPLOAD_ERROR',
      message: tooBig ? 'Each clip must be under 5 MB. Send shorter clips (about 12 seconds).' : err.message,
    });
    return;
  }
  if (err instanceof Error && err.message === 'Origin not allowed') {
    res.status(403).json({ error: 'FORBIDDEN_ORIGIN', message: err.message });
    return;
  }
  console.error('[server] unhandled error:', err instanceof Error ? err.message : err);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' });
});

app.listen(config.port, () => {
  console.log(`ClearVault backend on http://localhost:${config.port} (mock mode: ${config.mockMode})`);
});
