import { useState } from 'react';
import { DEAL_MODULES, acceptOffer, makeOffer, newNegotiation, offerGap, type DealModule, type Party } from '../utils/dealMath';

const fmt = (v: number) => `€${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const PARTY: Record<Party, string> = { LABEL_AR: 'Label', CREATOR_B2B: 'Artist' };

/** Alternating module-scoped offers between label and artist; the accepted amount becomes the escrow gross. */
export default function ModularCounterOffer({ onAccept }: { onAccept: (amountEur: number, modules: DealModule[]) => void }) {
  const [neg, setNeg] = useState(newNegotiation);
  const [by, setBy] = useState<Party>('LABEL_AR');
  const [modules, setModules] = useState<DealModule[]>(['Vocals', 'Lyrics']);
  const [amount, setAmount] = useState('650');
  const [error, setError] = useState<string | null>(null);
  const gap = offerGap(neg);
  const last = neg.offers.at(-1);

  const apply = (r: ReturnType<typeof makeOffer>) => {
    if (!r.ok) return setError(r.error);
    setError(null);
    setNeg(r.next);
    return r.next;
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-white/[0.08] bg-[#121214] p-3 text-[11px] text-zinc-400" aria-label="Modular counter-offer">
      <p className="font-semibold tracking-wider text-zinc-500 uppercase">Modular counter-offer</p>
      <div role="radiogroup" aria-label="Offer as" className="flex flex-wrap gap-1.5">
        {(['LABEL_AR', 'CREATOR_B2B'] as Party[]).map((p) => (
          <button key={p} type="button" role="radio" aria-checked={by === p} onClick={() => setBy(p)} className={`rounded-full border px-2.5 py-0.5 ${by === p ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200' : 'border-white/10 hover:text-zinc-200'}`}>
            as {PARTY[p]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {DEAL_MODULES.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={modules.includes(m)}
            onClick={() => setModules((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]))}
            className={`rounded-full border px-2.5 py-0.5 ${modules.includes(m) ? 'border-emerald-500/40 text-emerald-300' : 'border-white/10 hover:text-zinc-200'}`}
          >
            {m}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          step={50}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Offer amount (EUR)"
          className="w-24 rounded-lg border border-white/15 bg-[#18181B] px-2 py-1 font-mono text-xs text-zinc-100 tabular-nums [color-scheme:dark] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
        />
        <button type="button" disabled={neg.agreedEur !== null} onClick={() => apply(makeOffer(neg, { by, modules, amountEur: Number.parseFloat(amount) }))} className="rounded-full border border-white/15 px-3 py-1 text-zinc-200 hover:border-white/30 disabled:opacity-40">
          Send offer
        </button>
        <button
          type="button"
          disabled={!last || last.by === by || neg.agreedEur !== null}
          onClick={() => {
            const r = acceptOffer(neg, by);
            if (!r.ok) return setError(r.error);
            setError(null);
            setNeg(r.next);
            onAccept(r.next.agreedEur!, last!.modules);
          }}
          className="rounded-full bg-[#2563EB] px-3 py-1 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
        >
          Accept into Escrow
        </button>
      </div>
      {neg.offers.length > 0 && (
        <ol className="space-y-0.5 tabular-nums">
          {neg.offers.map((o, i) => (
            <li key={i}>
              {i + 1}. {PARTY[o.by]}: {o.modules.join(' + ')} · <span className="font-mono text-zinc-200">{fmt(o.amountEur)}</span>
            </li>
          ))}
        </ol>
      )}
      {gap && neg.agreedEur === null && <p className="tabular-nums">Gap {fmt(gap.gapEur)} ({gap.gapPct.toFixed(1)}%)</p>}
      {neg.agreedEur !== null && <p className="text-emerald-300 tabular-nums">Accepted {fmt(neg.agreedEur)}: escrow gross updated.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}
