import { createHash } from 'node:crypto';
import { config } from './config.js';
import type { AcrOutcome } from './acrcloud.js';

interface Entry {
  expiresAt: number;
  outcome: AcrOutcome;
}

const store = new Map<string, Entry>();

export const clipKey = (audio: Buffer): string => createHash('sha256').update(audio).digest('hex');

export function getCached(key: string): AcrOutcome | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    store.delete(key);
    return null;
  }
  return entry.outcome;
}

// Only successful lookups are cached; errors must stay retryable.
export function setCached(key: string, outcome: AcrOutcome): void {
  if (outcome.kind === 'error') return;
  if (store.size >= config.limits.cacheMaxEntries) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, { expiresAt: Date.now() + config.limits.cacheTtlMs, outcome });
}
