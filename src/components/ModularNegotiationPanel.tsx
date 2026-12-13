import { useState } from 'react';
import { Handshake } from 'lucide-react';
import type { PitchSubmission } from '../types';
import { useLang } from '../i18n';
import {
  ASSET_KEYS,
  REGIMES,
  retainedAssets,
  selectedAssets,
  turnOf,
  type ModularCounterOffer,
  type NegotiationError,
  type NegotiationRole,
  type OfferRevisionSnapshot,
  type PartialRightsRegime,
} from '../types/negotiation';
import { BTN, CARD, COBALT, eur, INPUT, L, pctVs, type Draft, type S } from './negotiationStrings';

export function OfferForm({
  s,
  initial,
  full,
  submit,
  onSubmit,
  onCancel,
  quick,
  showTotal = false,
  className = 'mt-3 space-y-3 rounded-xl border border-white/[0.08] bg-[#121214] p-3',
}: {
  s: S;
  initial: Draft;
  full: number;
  submit: string;
  onSubmit: (d: Draft) => NegotiationError | null;
  onCancel?: () => void;
  /** % raises over the initial amount, offered as one-click chips */
  quick?: number[];
  /** Live split total under the split inputs (artist counter-offer). */
  showTotal?: boolean;
  className?: string;
}) {
  const [d, setD] = useState(initial);
  const [amount, setAmount] = useState(String(initial.amountEur));
  const [error, setError] = useState<NegotiationError | null>(null);
  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
  const split = (k: keyof Draft['splits'], label: string) => (
    <label className="text-[11px] text-zinc-400">
      {label}
      <input type="number" min={0} max={100} step={0.5} value={Number.isFinite(d.splits[k]) ? d.splits[k] : ''} onChange={(e) => setD({ ...d, splits: { ...d.splits, [k]: num(e.target.value) } })} className={INPUT} />
    </label>
  );
  const total = d.splits.leadCreator + d.splits.coProducer + d.splits.label;
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        setError(onSubmit({ ...d, amountEur: num(amount) }));
      }}
    >
      <fieldset>
        <legend className="text-[11px] text-zinc-400">{s.scope}</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {ASSET_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={d.selectedAssets[k]}
              onClick={() => setD({ ...d, selectedAssets: { ...d.selectedAssets, [k]: !d.selectedAssets[k] } })}
              className={`rounded-full border px-3 py-1 text-xs transition-colors ${d.selectedAssets[k] ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200' : 'border-white/10 text-zinc-400 hover:text-zinc-200'}`}
            >
              {s.assets[k]}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">
          {s.retained}: {retainedAssets(d.selectedAssets).map((k) => s.assets[k]).join(', ') || s.none}
        </p>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[11px] text-zinc-400">
          {s.amount}
          <input type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} />
          {quick && (
            <span className="mt-1 flex flex-wrap gap-1.5">
              {quick.map((p) => (
                <button key={p} type="button" onClick={() => setAmount(String(Math.round(initial.amountEur * (1 + p / 100))))} className={BTN}>
                  +{p}%
                </button>
              ))}
            </span>
          )}
          <span className="mt-1 block text-zinc-500 tabular-nums">{s.full(eur(full), pctVs(num(amount) || 0, full))}</span>
        </label>
        <label className="text-[11px] text-zinc-400">
          {s.rights}
          <select value={d.rightsRegime} onChange={(e) => setD({ ...d, rightsRegime: e.target.value as PartialRightsRegime })} className={INPUT}>
            {REGIMES.map((r) => (
              <option key={r} value={r}>
                {s.regime[r]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="text-[11px] text-zinc-400">{s.splits}</legend>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {split('leadCreator', s.lead)}
          {split('coProducer', s.co)}
          {split('label', s.label)}
        </div>
        {showTotal && (
          <p aria-live="polite" className={`mt-1.5 text-[11px] font-medium tabular-nums ${Math.abs(total - 100) <= 0.05 ? 'text-emerald-400' : 'text-amber-400'}`}>
            Total: {Number.isFinite(total) ? Math.round(total * 10) / 10 : '—'}%
          </p>
        )}
      </fieldset>
      <label className="block text-[11px] text-zinc-400">
        {s.note}
        <textarea rows={2} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} className={INPUT} />
      </label>
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {s.errors[error]}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={COBALT}>
          {submit}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={BTN}>
            {s.cancel}
          </button>
        )}
      </div>
    </form>
  );
}

export function Terms({ s, r, full }: { s: S; r: OfferRevisionSnapshot; full: number }) {
  return (
    <div className="space-y-1.5 text-xs tabular-nums">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-xl font-bold text-white">{eur(r.amountEur)}</span>
        <span className="text-zinc-400">{s.full(eur(full), pctVs(r.amountEur, full))}</span>
      </p>
      <p className="flex flex-wrap gap-1.5">
        {selectedAssets(r.selectedAssets).map((k) => (
          <span key={k} className="rounded-full border border-[#2563EB]/60 bg-[#2563EB]/20 px-2.5 py-0.5 text-blue-200">
            {s.assets[k]}
          </span>
        ))}
        <span className="rounded-full border border-white/[0.08] px-2.5 py-0.5 text-zinc-400">
          {s.retained}: {retainedAssets(r.selectedAssets).map((k) => s.assets[k]).join(', ') || s.none}
        </span>
      </p>
      <p className="text-zinc-300">
        {s.regime[r.rightsRegime]} · {s.lead} {r.splits.leadCreator}% / {s.co} {r.splits.coProducer}% / {s.label} {r.splits.label}%
      </p>
      {r.note && <p className="break-words text-zinc-400">{s.quote(r.note)}</p>}
    </div>
  );
}

/** Both sides' view of a track's modular deal; the state itself lives in App.tsx, so it survives account switches. */
export default function ModularNegotiationPanel({
  track,
  role,
  accountName,
  offer,
  onCreate,
  onCounter,
  onAccept,
  onDecline,
}: {
  track: PitchSubmission;
  role: NegotiationRole;
  accountName: string;
  offer: ModularCounterOffer | null;
  onCreate: (d: Draft) => NegotiationError | null;
  onCounter: (d: Draft) => NegotiationError | null;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const { lang } = useLang();
  const s = L[lang];
  const [countering, setCountering] = useState(false);
  const turn = offer && turnOf(offer);
  const full = offer?.originalFullPriceEur ?? track.priceEur;
  const myTurn = turn === role && (role === 'ARTIST' ? offer?.toArtistName === accountName : offer?.fromLabelName === accountName);
  const canOpen = role === 'LABEL' && (!offer || offer.status === 'DECLINED');
  const fresh: Draft = {
    amountEur: Math.max(50, Math.round((track.priceEur * 0.45) / 50) * 50),
    selectedAssets: { drums: false, bass: false, vocals: true, synth: false, lyrics: true },
    rightsRegime: 'EXCLUSIVE_PARTIAL_BUYOUT',
    splits: { leadCreator: 50, coProducer: 20, label: 30 },
    note: '',
  };
  const statusTone =
    offer?.status === 'ACCEPTED_INTO_ESCROW' ? 'border-emerald-500/30 text-emerald-300' : offer?.status === 'DECLINED' ? 'border-white/15 text-zinc-400' : 'border-amber-500/30 text-amber-300';

  return (
    <section aria-label={s.title} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Handshake className="size-4 text-blue-400" /> {s.title}
          </h2>
          <p className="mt-0.5 text-[11px] text-zinc-500">{s.sub}</p>
        </div>
        {offer && (
          <span role="status" className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusTone}`}>
            {s.status[offer.status]}
          </span>
        )}
      </div>

      {offer ? (
        <div className="mt-3 space-y-3">
          <p className="text-[11px] text-zinc-500">
            {track.title} · {track.bpm} BPM · {s.from(offer.fromLabelName, offer.fromLabelEntity, offer.toArtistName, offer.toArtistEntity)}
          </p>
          <Terms s={s} r={offer.currentOffer} full={full} />
          {offer.status === 'ACCEPTED_INTO_ESCROW' && <p className="text-[11px] text-emerald-300">{s.locked}</p>}
          {turn && myTurn && !countering && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onAccept} className={COBALT}>
                {offer.status === 'COUNTERED_BY_ARTIST' ? s.acceptCounter : s.accept}
              </button>
              {role === 'ARTIST' && (
                <button type="button" onClick={() => setCountering(true)} className={BTN}>
                  {s.counter}
                </button>
              )}
              <button type="button" onClick={onDecline} className={`${BTN} border-rose-500/30 text-rose-300`}>
                {s.decline}
              </button>
            </div>
          )}
          {turn && !myTurn && (
            <p className="text-[11px] text-zinc-400">{turn !== role ? (turn === 'ARTIST' ? s.waitArtist : s.waitLabel) : role === 'ARTIST' ? s.notOwner : s.notSender}</p>
          )}
          {countering && turn === 'ARTIST' && (
            <OfferForm
              s={s}
              initial={{ ...offer.currentOffer }}
              full={full}
              submit={s.sendCounter}
              onCancel={() => setCountering(false)}
              onSubmit={(d) => {
                const err = onCounter(d);
                if (!err) setCountering(false);
                return err;
              }}
            />
          )}
          <details className="text-[11px] text-zinc-400">
            <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">
              {s.history} <span className="tabular-nums">({offer.history.length})</span>
            </summary>
            <ol className="mt-2 space-y-2">
              {offer.history.map((h, i) => (
                <li key={i} className="rounded-lg border border-white/[0.08] bg-[#121214] p-2">
                  <p className="mb-1 text-zinc-500 tabular-nums">
                    {i + 1}. {s.by(h.authorRole, h.authorName)} · {new Date(h.timestamp).toLocaleString(lang === 'ro' ? 'ro-RO' : 'en-GB')}
                  </p>
                  <Terms s={s} r={h} full={full} />
                </li>
              ))}
            </ol>
          </details>
        </div>
      ) : (
        role === 'ARTIST' && <p className="mt-3 text-xs text-zinc-500">{s.noOffer}</p>
      )}
      {canOpen && (
        <>
          {offer?.status === 'DECLINED' && <p className="mt-3 text-[11px] text-zinc-400">{s.reopen}</p>}
          <OfferForm s={s} initial={fresh} full={track.priceEur} submit={s.send} onSubmit={onCreate} />
        </>
      )}
    </section>
  );
}
