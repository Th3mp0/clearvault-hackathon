import { config } from './config.js';
import type { AcrOutcome, AcrTrack } from './acrcloud.js';
import type { CatalogMatch, CatalogScanResult, ClipMeta, MatchSegment, ScanError } from './types.js';

export interface ScanItem {
  meta: ClipMeta;
  outcome: AcrOutcome;
}

const IDENTICAL_RECORDING_RATIO = 0.6;
const round = (n: number, digits = 3): number => Number(n.toFixed(digits));

export function aggregate(items: ScanItem[], isSimulation: boolean): CatalogScanResult {
  const errors: ScanError[] = [];
  let scannedSeconds = 0;

  interface Group {
    track: AcrTrack;
    segments: MatchSegment[];
    matchedSeconds: number;
    maxScore: number;
    stems: string[];
  }
  const groups = new Map<string, Group>();

  items.forEach(({ meta, outcome }, clipIndex) => {
    if (outcome.kind === 'error') {
      errors.push({ clipIndex, code: outcome.code, message: outcome.message });
      return;
    }
    scannedSeconds += meta.durationSec;
    if (outcome.kind !== 'match') return;

    for (const track of outcome.tracks) {
      if (track.score < config.minScore) continue;
      const group = groups.get(track.acrid) ?? { track, segments: [], matchedSeconds: 0, maxScore: 0, stems: [] };
      group.segments.push({
        uploadStartSec: round(meta.startSec, 2),
        uploadEndSec: round(meta.startSec + meta.durationSec, 2),
        refPlayOffsetSec: track.playOffsetSec === null ? null : round(track.playOffsetSec, 2),
        stem: meta.stem,
        score: track.score,
      });
      group.matchedSeconds += meta.durationSec;
      group.maxScore = Math.max(group.maxScore, track.score);
      if (meta.stem && !group.stems.includes(meta.stem)) group.stems.push(meta.stem);
      groups.set(track.acrid, group);
    }
  });

  const matches: CatalogMatch[] = [...groups.values()]
    .map((g) => {
      const overlapRatio = scannedSeconds > 0 ? Math.min(1, g.matchedSeconds / scannedSeconds) : 0;
      return {
        kind: overlapRatio >= IDENTICAL_RECORDING_RATIO ? ('identical_recording' as const) : ('sample_overlap' as const),
        source: 'vendor_api' as const,
        referenceId: g.track.acrid,
        referenceTitle: g.track.title,
        referenceArtist: g.track.artist,
        referenceAlbum: g.track.album,
        referenceLabel: g.track.label,
        referenceReleaseDate: g.track.releaseDate,
        isrc: g.track.isrc,
        confidence: round(g.maxScore / 100),
        overlapRatio: round(overlapRatio),
        segments: g.segments,
        matchedStem: g.stems[0] ?? null,
        isSimulation,
      };
    })
    .sort((a, b) => b.confidence - a.confidence);

  const clipsFailed = errors.length;
  const status: CatalogScanResult['status'] =
    clipsFailed === 0 ? 'completed' : clipsFailed === items.length ? 'unavailable' : 'partial';

  const coverageNote = isSimulation
    ? 'SIMULATION: results are generated, no catalogue was searched.'
    : `Searched ${items.length - clipsFailed} of ${items.length} sampled clips (${round(scannedSeconds, 1)} s) against the ACRCloud music catalogue. ` +
      'Audio between clips was not searched, and no private or custom catalogue was included. ' +
      'No match means no match in the sampled audio, not proof of originality.' +
      (clipsFailed > 0 ? ` ${clipsFailed} clip(s) failed and were not searched.` : '');

  return {
    algorithm: isSimulation ? 'simulation-catalog-v0' : 'acrcloud-identify-v1',
    status,
    clipsScanned: items.length,
    clipsFailed,
    scannedSeconds: round(scannedSeconds, 1),
    matches,
    coverageNote,
    consentGiven: true,
    errors,
  };
}
