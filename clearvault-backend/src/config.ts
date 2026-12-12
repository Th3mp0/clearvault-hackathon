import 'dotenv/config';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`);
  return value;
};

const mockMode = process.env.MOCK_MODE === 'true';

export const config = {
  port: Number(process.env.PORT ?? 8787),
  mockMode,
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  apiToken: process.env.API_TOKEN ?? '',
  minScore: Number(process.env.MIN_SCORE ?? 60),
  acr: mockMode
    ? { host: '', accessKey: '', accessSecret: '' }
    : {
        host: required('ACR_HOST'),
        accessKey: required('ACR_ACCESS_KEY'),
        accessSecret: required('ACR_ACCESS_SECRET'),
      },
  limits: {
    maxClips: 40,
    maxClipBytes: 5 * 1024 * 1024 - 1024, // ACRCloud requires samples under 5 MB
    maxClipDurationSec: 60,
    maxConcurrent: 3,
    cacheTtlMs: 30 * 60 * 1000,
    cacheMaxEntries: 500,
    requestTimeoutMs: 20_000,
  },
} as const;
