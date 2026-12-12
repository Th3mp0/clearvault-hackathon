import type { CatalogScanOutcome } from './catalogscan';
import type { DecisionReason } from './interfaces';


const pct = (n: number): string => `${Math.round(n * 100)}%`;

// O potrivire e similaritate, nu dovadă de încălcare: merge la review uman (niciodată carantină automată),
// iar un reviewer o poate ridica, de ex. după ce vede licența sample-ului.
// Scan sărit/indisponibil = 'info': serviciul extern e opțional și nu trebuie să blocheze verdictul.
export function catalogReasons(outcome: CatalogScanOutcome): DecisionReason[] {
  if (outcome.state === 'skipped') {
    return [{
      code: 'CATALOG_SCAN_SKIPPED', severity: 'info', source: 'catalog', overridable: true,
      message: 'Catalog Scan: Neautorizat de artist (fără consimțământ pentru scanarea externă).',
    }];
  }
  if (outcome.state === 'unavailable') {
    return [{
      code: 'CATALOG_SCAN_UNAVAILABLE', severity: 'info', source: 'catalog', overridable: true,
      message: `Catalog Scan: Indisponibil / Neconfigurat (${outcome.message})`,
    }];
  }

  const { result } = outcome;
  const reasons: DecisionReason[] = result.matches.map((m) => {
    const label = [m.referenceTitle, m.referenceArtist].filter(Boolean).join(' – ') || m.referenceId;
    const where = m.matchedStem ? ` (în stem-ul „${m.matchedStem}”)` : '';
    const prefix = m.isSimulation ? '[SIMULARE] ' : '';
    const what = m.kind === 'identical_recording' ? 'O mare parte din audio se potrivește cu' : 'O parte din audio se potrivește cu';
    return {
      code: m.kind === 'identical_recording' ? 'CATALOG_MATCH_IDENTICAL' : 'CATALOG_MATCH_SAMPLE',
      severity: 'review' as const,
      source: 'catalog' as const,
      overridable: true,
      message: `${prefix}${what} „${label}”${where}: ${pct(m.overlapRatio)} din audio scanat, încredere ${pct(m.confidence)}. O potrivire indică similaritate, nu încălcare.`,
    };
  });

  if (result.status === 'partial') {
    reasons.push({
      code: 'CATALOG_SCAN_PARTIAL', severity: 'info', source: 'catalog', overridable: true,
      message: `${result.clipsFailed} din ${result.clipsScanned} fragmente nu au putut fi scanate.`,
    });
  }
  if (result.matches.length === 0) {
    reasons.push({
      code: 'CATALOG_NO_MATCH', severity: 'info', source: 'catalog', overridable: true,
      message: 'Nicio potrivire în fragmentele eșantionate. Asta nu dovedește originalitatea.',
    });
  }
  return reasons;
}
