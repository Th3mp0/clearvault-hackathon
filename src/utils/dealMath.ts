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
