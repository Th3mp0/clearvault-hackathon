import { currentLang, type Lang } from '../../i18n';
import { unavailableText, type CatalogScanOutcome } from './catalogscan';
import type { DecisionReason } from './interfaces';


const pct = (n: number): string => `${Math.round(n * 100)}%`;

const ro = {
  skipped: 'Catalog Scan: Neautorizat de artist (fără consimțământ pentru scanarea externă).',
  unavailable: (d: string) => `Catalog Scan: Indisponibil (${d})`,
  sim: '[SIMULARE] ',
  stem: (s: string) => ` (în stem-ul „${s}”)`,
  identical: 'O mare parte din audio se potrivește cu',
  sample: 'O parte din audio se potrivește cu',
  match: (what: string, label: string, where: string, overlap: string, conf: string) =>
    `${what} „${label}”${where}: ${overlap} din audio scanat, încredere ${conf}. O potrivire indică similaritate, nu încălcare.`,
  partial: (failed: number, total: number) => `${failed} din ${total} fragmente nu au putut fi scanate.`,
  none: 'Nicio potrivire în fragmentele eșantionate. Asta nu dovedește originalitatea.',
};
const en: typeof ro = {
  skipped: 'Catalog Scan: Not authorised by the artist (no consent for third-party scanning).',
  unavailable: (d) => `Catalog Scan: Unavailable (${d})`,
  sim: '[SIMULATION] ',
  stem: (s) => ` (in the "${s}" stem)`,
  identical: 'A large part of the audio matches',
  sample: 'Part of the audio matches',
  match: (what, label, where, overlap, conf) =>
    `${what} "${label}"${where}: ${overlap} of the scanned audio, confidence ${conf}. A match shows similarity, not infringement.`,
  partial: (failed, total) => `${failed} of ${total} clips could not be scanned.`,
  none: 'No match in the sampled clips. This does not prove originality.',
};
const TXT: Record<Lang, typeof ro> = { ro, en };

// O potrivire e similaritate, nu dovadă de încălcare: merge la review uman (niciodată carantină automată),
// iar un reviewer o poate ridica, de ex. după ce vede licența sample-ului.
// Scan sărit/indisponibil = 'info': serviciul extern e opțional și nu trebuie să blocheze verdictul.
export function catalogReasons(outcome: CatalogScanOutcome, lang: Lang = currentLang()): DecisionReason[] {
  const t = TXT[lang];
  if (outcome.state === 'skipped') {
    return [{ code: 'CATALOG_SCAN_SKIPPED', severity: 'info', source: 'catalog', overridable: true, message: t.skipped }];
  }
  if (outcome.state === 'unavailable') {
    return [{
      code: 'CATALOG_SCAN_UNAVAILABLE', severity: 'info', source: 'catalog', overridable: true,
      message: t.unavailable(unavailableText(outcome, lang)),
    }];
  }

  const { result } = outcome;
  const reasons: DecisionReason[] = result.matches.map((m) => {
    const label = [m.referenceTitle, m.referenceArtist].filter(Boolean).join(' – ') || m.referenceId;
    const where = m.matchedStem ? t.stem(m.matchedStem) : '';
    const what = m.kind === 'identical_recording' ? t.identical : t.sample;
    return {
      code: m.kind === 'identical_recording' ? 'CATALOG_MATCH_IDENTICAL' : 'CATALOG_MATCH_SAMPLE',
      severity: 'review' as const,
      source: 'catalog' as const,
      overridable: true,
      message: (m.isSimulation ? t.sim : '') + t.match(what, label, where, pct(m.overlapRatio), pct(m.confidence)),
    };
  });

  if (result.status === 'partial') {
    reasons.push({
      code: 'CATALOG_SCAN_PARTIAL', severity: 'info', source: 'catalog', overridable: true,
      message: t.partial(result.clipsFailed, result.clipsScanned),
    });
  }
  if (result.matches.length === 0) {
    reasons.push({ code: 'CATALOG_NO_MATCH', severity: 'info', source: 'catalog', overridable: true, message: t.none });
  }
  return reasons;
}
