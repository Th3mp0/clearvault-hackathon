import type { ScanItem } from './aggregate.js';
import type { ClipMeta } from './types.js';

// Deterministic fake results for demos without ACRCloud. Always flagged as simulation by aggregate().
export function mockItems(metas: ClipMeta[], forceMatch: boolean): ScanItem[] {
  return metas.map((meta, i) => {
    const hit = forceMatch && i >= 1 && i <= 2;
    return {
      meta,
      outcome: hit
        ? {
            kind: 'match' as const,
            tracks: [
              {
                acrid: 'simulated-0001',
                title: 'Simulated Reference Track',
                artist: 'Simulated Artist',
                album: null,
                label: null,
                releaseDate: null,
                isrc: null,
                score: 92,
                playOffsetSec: 64 + i * 12,
              },
            ],
          }
        : { kind: 'no_match' as const },
    };
  });
}
