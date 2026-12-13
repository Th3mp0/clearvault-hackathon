// Dual-role modular negotiation: the label buys only some stems (and/or the lyrics) of a pitch; the artist keeps the rest.
// One round: Label offers -> Artist accepts, declines or counters once -> Label accepts or declines the counter.
// Pure functions (no Date.now / random inside), so the same inputs always give the same state; used by App.tsx and
// scripts/runForensicsBenchmark.ts.

export type AssetKey = 'drums' | 'bass' | 'vocals' | 'synth' | 'lyrics';

export interface ModularAssetSelection {
  drums: boolean;
  bass: boolean;
  vocals: boolean;
  synth: boolean;
  lyrics: boolean;
}

export type PartialRightsRegime =
  | 'EXCLUSIVE_PARTIAL_BUYOUT' // Label acquires exclusive rights ONLY to selected assets; artist retains 100% of unselected stems
  | 'NON_EXCLUSIVE_SYNC_CUE' // Commercial sync license limited to selected stems/cut
  | 'CO_WRITE_SPLIT_REDUCTION'; // Reduced upfront advance + retained publishing/master royalty split for artist

export type OfferStatus =
  | 'PENDING_ARTIST_REVIEW' // Sent by Label/Producer -> awaiting Artist decision
  | 'COUNTERED_BY_ARTIST' // 1-round structured counter-proposal sent back by Artist -> awaiting Label decision
  | 'ACCEPTED_INTO_ESCROW' // Accepted -> locked into Deal Escrow & Legal with partial scope
  | 'DECLINED'; // Rejected cleanly; full track remains available in catalog

export interface SplitAllocation {
  leadCreator: number; // e.g., Artist / Topline
  coProducer: number; // e.g., Beatmaker / Collaborator
  label: number; // e.g., Label / Sync Agency
}

export interface OfferRevisionSnapshot {
  authorRole: 'LABEL' | 'ARTIST';
  authorName: string;
  amountEur: number;
  selectedAssets: ModularAssetSelection;
  rightsRegime: PartialRightsRegime;
  splits: SplitAllocation;
  note: string;
  timestamp: string;
}

export interface ModularCounterOffer {
  id: string;
  pitchId: string;
  trackTitle: string;
  trackBpm: number;
  fromLabelName: string;
  fromLabelEntity: string; // e.g., "SRL"
  toArtistName: string;
  toArtistEntity: string; // e.g., "PFA"
  originalFullPriceEur: number;
  currentOffer: OfferRevisionSnapshot;
  history: OfferRevisionSnapshot[];
  status: OfferStatus;
  createdAt: string;
  updatedAt: string;
  /** Set when the artist signs and collects the escrow payout of an accepted deal. */
  settledAt?: string;
}

// ---- Engine -------------------------------------------------------------------------------------

export const ASSET_KEYS: AssetKey[] = ['drums', 'bass', 'vocals', 'synth', 'lyrics'];
export const REGIMES: PartialRightsRegime[] = ['EXCLUSIVE_PARTIAL_BUYOUT', 'NON_EXCLUSIVE_SYNC_CUE', 'CO_WRITE_SPLIT_REDUCTION'];
export type NegotiationRole = OfferRevisionSnapshot['authorRole'];
export type NegotiationError = 'NO_ASSETS' | 'BAD_AMOUNT' | 'BAD_SPLITS' | 'WRONG_TURN' | 'COUNTER_USED' | 'CLOSED' | 'OPEN_OFFER_EXISTS';
export type NegotiationResult = { ok: true; next: ModularCounterOffer } | { ok: false; error: NegotiationError };
export type OfferHeader = Omit<ModularCounterOffer, 'id' | 'currentOffer' | 'history' | 'status' | 'createdAt' | 'updatedAt'>;

export const selectedAssets = (s: ModularAssetSelection) => ASSET_KEYS.filter((k) => s[k]);
/** What the artist keeps: every asset the offer leaves out. */
export const retainedAssets = (s: ModularAssetSelection) => ASSET_KEYS.filter((k) => !s[k]);
/** Whose move it is; null once the offer is closed. */
export const turnOf = (o: ModularCounterOffer): NegotiationRole | null =>
  o.status === 'PENDING_ARTIST_REVIEW' ? 'ARTIST' : o.status === 'COUNTERED_BY_ARTIST' ? 'LABEL' : null;
/** A pitch has at most one live negotiation; a declined one can be reopened with a new offer. */
export const activeOfferFor = (offers: ModularCounterOffer[], pitchId: string) => offers.find((o) => o.pitchId === pitchId && o.status !== 'DECLINED') ?? null;

const fail = (error: NegotiationError): NegotiationResult => ({ ok: false, error });

function checkRevision(r: OfferRevisionSnapshot): NegotiationError | null {
  if (!selectedAssets(r.selectedAssets).length) return 'NO_ASSETS';
  if (!Number.isFinite(r.amountEur) || r.amountEur <= 0) return 'BAD_AMOUNT';
  const s = [r.splits.leadCreator, r.splits.coProducer, r.splits.label];
  if (!s.every((v) => Number.isFinite(v) && v >= 0) || Math.abs(s[0] + s[1] + s[2] - 100) > 0.05) return 'BAD_SPLITS';
  return null;
}
const clean = (r: OfferRevisionSnapshot): OfferRevisionSnapshot => ({ ...r, amountEur: Math.round(r.amountEur * 100) / 100, note: r.note.trim() });

/** Label opens a negotiation on a pitch that has no live one. */
export function createOffer(offers: ModularCounterOffer[], header: OfferHeader, rev: OfferRevisionSnapshot, id: string): NegotiationResult {
  if (rev.authorRole !== 'LABEL') return fail('WRONG_TURN');
  if (activeOfferFor(offers, header.pitchId)) return fail('OPEN_OFFER_EXISTS');
  const bad = checkRevision(rev);
  if (bad) return fail(bad);
  const r = clean(rev);
  return { ok: true, next: { ...header, id, currentOffer: r, history: [r], status: 'PENDING_ARTIST_REVIEW', createdAt: r.timestamp, updatedAt: r.timestamp } };
}

/** The artist's single structured counter-proposal. */
export function counterOffer(o: ModularCounterOffer, rev: OfferRevisionSnapshot): NegotiationResult {
  if (!turnOf(o)) return fail('CLOSED');
  if (rev.authorRole !== 'ARTIST' || turnOf(o) !== 'ARTIST') return fail('WRONG_TURN');
  if (o.history.some((h) => h.authorRole === 'ARTIST')) return fail('COUNTER_USED');
  const bad = checkRevision(rev);
  if (bad) return fail(bad);
  const r = clean(rev);
  return { ok: true, next: { ...o, currentOffer: r, history: [...o.history, r], status: 'COUNTERED_BY_ARTIST', updatedAt: r.timestamp } };
}

/** Only the side whose turn it is closes the offer: accepted terms lock into escrow, a decline leaves the track free. */
function close(o: ModularCounterOffer, by: NegotiationRole, at: string, status: 'ACCEPTED_INTO_ESCROW' | 'DECLINED'): NegotiationResult {
  const turn = turnOf(o);
  if (!turn) return fail('CLOSED');
  if (turn !== by) return fail('WRONG_TURN');
  return { ok: true, next: { ...o, status, updatedAt: at } };
}
export const acceptOffer = (o: ModularCounterOffer, by: NegotiationRole, at: string) => close(o, by, at, 'ACCEPTED_INTO_ESCROW');
export const declineOffer = (o: ModularCounterOffer, by: NegotiationRole, at: string) => close(o, by, at, 'DECLINED');

const STATUSES: OfferStatus[] = ['PENDING_ARTIST_REVIEW', 'COUNTERED_BY_ARTIST', 'ACCEPTED_INTO_ESCROW', 'DECLINED'];
const isRevision = (r: unknown): r is OfferRevisionSnapshot => {
  const v = r as OfferRevisionSnapshot | null;
  return (
    !!v &&
    (v.authorRole === 'LABEL' || v.authorRole === 'ARTIST') &&
    typeof v.authorName === 'string' &&
    typeof v.note === 'string' &&
    typeof v.timestamp === 'string' &&
    REGIMES.includes(v.rightsRegime) &&
    !!v.selectedAssets &&
    ASSET_KEYS.every((k) => typeof v.selectedAssets[k] === 'boolean') &&
    !!v.splits &&
    checkRevision(v) === null
  );
};
/** Saved offers from localStorage: anything malformed (older build, hand-edited storage) is dropped, never half-loaded. */
export function parseOffers(raw: unknown): ModularCounterOffer[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((o): o is ModularCounterOffer => {
    const v = o as ModularCounterOffer | null;
    return (
      !!v &&
      ['id', 'pitchId', 'trackTitle', 'fromLabelName', 'fromLabelEntity', 'toArtistName', 'toArtistEntity', 'createdAt', 'updatedAt'].every((k) => typeof v[k as keyof ModularCounterOffer] === 'string') &&
      Number.isFinite(v.trackBpm) &&
      Number.isFinite(v.originalFullPriceEur) &&
      STATUSES.includes(v.status) &&
      isRevision(v.currentOffer) &&
      Array.isArray(v.history) &&
      v.history.length > 0 &&
      v.history.every(isRevision)
    );
  });
}

// ---- Contract scope (shared by the label's Escrow export and the artist's Deals & Payouts export) ----

/** Partial scope of an accepted modular deal, as written into clearance_manifest.json and the C2PA JSON-LD. */
export const modularScopeJson = (d: ModularCounterOffer | undefined) =>
  d
    ? {
        offerId: d.id,
        rightsRegime: d.currentOffer.rightsRegime,
        licensedAssets: selectedAssets(d.currentOffer.selectedAssets),
        retainedByArtist: selectedAssets(d.currentOffer.selectedAssets).length ? retainedAssets(d.currentOffer.selectedAssets) : [],
        agreedAmountEur: d.currentOffer.amountEur,
        originalFullPriceEur: d.originalFullPriceEur,
        splits: d.currentOffer.splits,
        parties: { label: `${d.fromLabelName} (${d.fromLabelEntity})`, artist: `${d.toArtistName} (${d.toArtistEntity})` },
        revisions: d.history.length,
        acceptedAt: d.updatedAt,
      }
    : null;
/** One-sentence contract recital of the licensed scope. */
export const scopeLine = (d: ModularCounterOffer) =>
  `${selectedAssets(d.currentOffer.selectedAssets).join(' + ')} (${d.currentOffer.rightsRegime}); the Rights Holder retains 100% of ${retainedAssets(d.currentOffer.selectedAssets).join(', ') || 'no other component'}`;

// Same rates as the Escrow engine (DealEscrowAndLegal: PLATFORM_FEE_RATE, INDIVIDUAL_WITHHOLDING_RATE).
export const PLATFORM_FEE = 0.06;
export const TAX_WITHHOLDING = 0.1;
/** Artist's estimated take-home on a gross amount: 6% platform fee first, then 10% withholding on the remainder. */
export function netPayout(gross: number) {
  const fee = Math.round(gross * PLATFORM_FEE * 100) / 100;
  const tax = Math.round((gross - fee) * TAX_WITHHOLDING * 100) / 100;
  return { gross, fee, tax, net: Math.round((gross - fee - tax) * 100) / 100 };
}
