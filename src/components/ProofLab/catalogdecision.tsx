import type { CatalogScanOutcome } from './catalogscan';
import type { DecisionReason } from './interfaces';


const pct = (n: number): string => `${Math.round(n * 100)}%`;

// Copying evidence is similarity, not proof of infringement: matches go to human review (never to
// automatic quarantine), and a reviewer can lift them, e.g. after seeing a sample licence.
export function catalogReasons(outcome: CatalogScanOutcome): DecisionReason[] {
  if (outcome.state === 'skipped') {
    return [{
      code: 'CATALOG_SCAN_SKIPPED', severity: 'review', source: 'catalog', overridable: true,
      message: 'Catalogue scan was not performed because third-party scanning was not consented to.',
    }];
  }
  if (outcome.state === 'unavailable') {
    return [{
      code: 'CATALOG_SCAN_UNAVAILABLE', severity: 'review', source: 'catalog', overridable: true,
      message: `Catalogue scan could not be completed: ${outcome.message}`,
    }];
  }

  const { result } = outcome;
  const reasons: DecisionReason[] = result.matches.map((m) => {
    const label = [m.referenceTitle, m.referenceArtist].filter(Boolean).join(' by ') || m.referenceId;
    const where = m.matchedStem ? ` (found in stem "${m.matchedStem}")` : '';
    const prefix = m.isSimulation ? '[SIMULATION] ' : '';
    const what = m.kind === 'identical_recording' ? 'Large part of the audio matches' : 'Part of the audio matches';
    return {
      code: m.kind === 'identical_recording' ? 'CATALOG_MATCH_IDENTICAL' : 'CATALOG_MATCH_SAMPLE',
      severity: 'review' as const,
      source: 'catalog' as const,
      overridable: true,
      message: `${prefix}${what} "${label}"${where}: ${pct(m.overlapRatio)} of scanned audio, confidence ${pct(m.confidence)}.`,
    };
  });

  if (result.status === 'partial') {
    reasons.push({
      code: 'CATALOG_SCAN_PARTIAL', severity: 'info', source: 'catalog', overridable: true,
      message: `${result.clipsFailed} of ${result.clipsScanned} clips could not be scanned.`,
    });
  }
  if (result.matches.length === 0) {
    reasons.push({
      code: 'CATALOG_NO_MATCH', severity: 'info', source: 'catalog', overridable: true,
      message: 'No match in the sampled audio. This is not proof of originality.',
    });
  }
  return reasons;
}