// Escrow deal math shared by DealEscrowAndLegal and scripts/runForensicsBenchmark.ts.

/**
 * Rescales three shares proportionally so they sum to exactly 100.0% (one decimal).
 * The rounding residue goes to the lead creator; returns null when every share is 0 or a share is not a number.
 */
export function balanceSplits(creator: number, coProducer: number, label: number) {
  const total = creator + coProducer + label;
  if (!(total > 0) || ![creator, coProducer, label].every((v) => Number.isFinite(v) && v >= 0)) return null;
  const co = Math.round((coProducer / total) * 1000) / 10;
  let lb = Math.round((label / total) * 1000) / 10;
  let cr = Math.round((100 - co - lb) * 10) / 10;
  // Both minor shares rounded up while the creator held ~0%: take the excess back from the label share.
  if (cr < 0) {
    lb = Math.round((lb + cr) * 10) / 10;
    cr = 0;
  }
  return { creator: cr, coProducer: co, label: lb };
}

// ---- Modular counter-offer ----------------------------------------------------------------------
// The label licenses only the modules it needs (e.g. Vocals + Lyrics) and the two sides alternate offers until the
// party that did not make the last offer accepts it; the accepted amount becomes the escrow gross.
export type DealModule = 'Beat' | 'Vocals' | 'Lyrics' | 'Master';
export const DEAL_MODULES: DealModule[] = ['Beat', 'Vocals', 'Lyrics', 'Master'];
export type Party = 'LABEL_AR' | 'CREATOR_B2B';
export type Offer = { by: Party; modules: DealModule[]; amountEur: number };
export type Negotiation = { offers: Offer[]; agreedEur: number | null };

export const newNegotiation = (): Negotiation => ({ offers: [], agreedEur: null });

/** Adds an offer; the same side cannot bid twice in a row, and an accepted deal is closed. */
export function makeOffer(n: Negotiation, offer: Offer): { ok: true; next: Negotiation } | { ok: false; error: string } {
  if (n.agreedEur !== null) return { ok: false, error: 'Deal already accepted' };
  if (!offer.modules.length) return { ok: false, error: 'Pick at least one module' };
  if (!Number.isFinite(offer.amountEur) || offer.amountEur <= 0) return { ok: false, error: 'Amount must be a positive number' };
  if (n.offers.at(-1)?.by === offer.by) return { ok: false, error: 'Wait for the other side to answer' };
  return { ok: true, next: { ...n, offers: [...n.offers, { ...offer, amountEur: Math.round(offer.amountEur * 100) / 100 }] } };
}

/** The side that did not make the last offer accepts it. */
export function acceptOffer(n: Negotiation, by: Party): { ok: true; next: Negotiation } | { ok: false; error: string } {
  const last = n.offers.at(-1);
  if (!last) return { ok: false, error: 'No offer to accept' };
  if (n.agreedEur !== null) return { ok: false, error: 'Deal already accepted' };
  if (last.by === by) return { ok: false, error: 'You cannot accept your own offer' };
  return { ok: true, next: { ...n, agreedEur: last.amountEur } };
}

/** Gap between the last two offers, for the "€650 vs €1,500" readout. */
export function offerGap(n: Negotiation) {
  const [a, b] = n.offers.slice(-2);
  if (!a || !b) return null;
  const gapEur = Math.abs(a.amountEur - b.amountEur);
  return { gapEur, gapPct: (gapEur / Math.max(a.amountEur, b.amountEur)) * 100 };
}
