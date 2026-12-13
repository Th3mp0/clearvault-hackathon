import { useState, useSyncExternalStore } from 'react';
import { Braces, Check, FileText, Pause, Play } from 'lucide-react';
import type { PitchSubmission } from '../types';
import { useLang } from '../i18n';
import { annexAJson, safe, writeClearanceAnnex, type SampleClearanceAnnex } from '../utils/clearanceAnnexPdf';
import {
  ASSET_KEYS,
  modularScopeJson,
  netPayout,
  scopeLine,
  selectedAssets,
  type ModularCounterOffer,
  type NegotiationError,
  type OfferStatus,
} from '../types/negotiation';
import { OfferForm, Terms } from './ModularNegotiationPanel';
import { eur, L, type Draft } from './negotiationStrings';
import { fmt, transport, useDuration, waveform } from './AudioEngineAndTracer';

const CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E]';
const PRIMARY = 'whitespace-nowrap rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#1D4ED8]';
const SECONDARY = 'whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.05] px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/[0.1]';
const GHOST = 'whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-zinc-400 transition hover:bg-white/[0.05] hover:text-white';
const BADGE = 'inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium';
const TONE = {
  emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
  amber: 'border-amber-500/25 bg-amber-500/10 text-amber-400',
  blue: 'border-blue-500/25 bg-blue-500/10 text-blue-400',
  zinc: 'border-white/[0.1] bg-white/[0.04] text-zinc-400',
};
const BARS = 64;

// Open negotiations first, then sealed deals, then declined ones.
const ORDER: Record<OfferStatus, number> = { PENDING_ARTIST_REVIEW: 0, COUNTERED_BY_ARTIST: 1, ACCEPTED_INTO_ESCROW: 2, DECLINED: 3 };
const isOpen = (o: ModularCounterOffer) => o.status === 'PENDING_ARTIST_REVIEW' || o.status === 'COUNTERED_BY_ARTIST';
const isReady = (o: ModularCounterOffer) => o.status === 'ACCEPTED_INTO_ESCROW' && !o.settledAt;
const FILTERS = { all: () => true, ready: isReady, counter: isOpen, settled: (o: ModularCounterOffer) => !!o.settledAt };
type Filter = keyof typeof FILTERS;

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
const slug = (v: string) => v.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');

/** C2PA-style JSON-LD for a sealed modular deal: provenance, do-not-train, licensed scope, payout and Annex A. */
function dealManifest(o: ModularCounterOffer, track: PitchSubmission | undefined, annex: SampleClearanceAnnex | undefined) {
  return {
    '@context': 'https://c2pa.org/schemas/v1',
    claim_generator: 'ClearVault Deals/1.0',
    title: o.trackTitle,
    'c2pa.assertions': [
      {
        label: 'stds.schema-org.CreativeWork',
        data: { '@type': 'MusicRecording', name: o.trackTitle, author: { '@type': 'Person', name: o.toArtistName }, identifier: track?.watermarkHexId ?? o.pitchId },
      },
      { label: 'c2pa.hash.data', data: { alg: 'sha256', hash: track?.sha256Hash ?? null } },
      { label: 'c2pa.training-mining', data: { entries: { 'c2pa.ai_generative_training': { use: 'notAllowed' }, 'c2pa.ai_training': { use: 'notAllowed' }, 'c2pa.data_mining': { use: 'notAllowed' } } } },
      { label: 'clearvault.modular-license', data: modularScopeJson(o) },
      { label: 'clearvault.payout-estimate', data: { currency: 'EUR', ...netPayout(o.currentOffer.amountEur) } },
    ],
    annexA: annexAJson(annex),
  };
}

async function downloadPdf(o: ModularCounterOffer, annex: SampleClearanceAnnex | undefined) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const r = o.currentOffer;
  const p = netPayout(r.amountEur);
  const pdfEur = (v: number) => `EUR ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  let y = 20;
  const line = (text: string, size = 10, style: 'normal' | 'bold' = 'normal', gap = 2) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    for (const l of doc.splitTextToSize(safe(text), 178) as string[]) {
      if (y > 280) {
        doc.addPage();
        y = 20;
      }
      doc.text(l, 16, y);
      y += size * 0.45;
    }
    y += gap;
  };
  line('MODULAR RIGHTS LICENSE & REVENUE AGREEMENT', 14, 'bold', 4);
  line(`Deal ID: ${o.id}  ·  Accepted into escrow: ${o.updatedAt}${o.settledAt ? `  ·  Payout settled: ${o.settledAt}` : ''}`, 9);
  line(
    `This agreement is executed electronically between ${o.toArtistName} ("Rights Holder", ${o.toArtistEntity}) and ${o.fromLabelName} ("Licensee", ${o.fromLabelEntity}) via ClearVault Escrow, governing the sound recording "${o.trackTitle}" (${o.trackBpm} BPM). Licensed scope is limited to ${scopeLine(o)}.`,
    10,
    'normal',
    4,
  );
  line('Financial terms', 11, 'bold');
  line(`Agreed amount: ${pdfEur(r.amountEur)} (full-track price ${pdfEur(o.originalFullPriceEur)})`);
  line(`Platform fee 6%: ${pdfEur(p.fee)}  ·  Tax withholding 10%: ${pdfEur(p.tax)}  ·  Estimated net to Rights Holder: ${pdfEur(p.net)}`);
  line(`Royalty splits: Lead creator ${r.splits.leadCreator}% / Co-producer ${r.splits.coProducer}% / Label ${r.splits.label}%  ·  Regime: ${r.rightsRegime}`, 10, 'normal', 4);
  line('Negotiation record', 11, 'bold');
  o.history.forEach((h, i) => line(`${i + 1}. ${h.authorRole} ${h.authorName} · ${h.timestamp} · ${pdfEur(h.amountEur)} · ${selectedAssets(h.selectedAssets).join(' + ')}${h.note ? ` · "${h.note}"` : ''}`, 9, 'normal', 1));
  writeClearanceAnnex(doc, annex, `${o.trackTitle} · ${o.toArtistName} · ${o.toArtistEntity}`);
  doc.save(`ClearVault_Deal_${slug(o.trackTitle)}_${slug(o.id)}.pdf`);
}

function DealRow({
  o,
  track,
  annex,
  active,
  onSelect,
  onCounter,
  onAccept,
  onDecline,
  onCollect,
}: {
  o: ModularCounterOffer;
  track: PitchSubmission | undefined;
  annex: SampleClearanceAnnex | undefined;
  active: boolean;
  onSelect?: (id: string) => void;
  onCounter: (d: Draft) => NegotiationError | null;
  onAccept: () => NegotiationError | null | void;
  onDecline: () => NegotiationError | null | void;
  onCollect?: () => void;
}) {
  const { t, lang } = useLang();
  const a = t.ar;
  const s = L[lang];
  const [countering, setCountering] = useState(false);
  const [error, setError] = useState<NegotiationError | null>(null);
  const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const fileDuration = useDuration(track?.audioUrl);
  const r = o.currentOffer;
  const licensed = selectedAssets(r.selectedAssets);
  const full = licensed.length === ASSET_KEYS.length;
  const labelNote = [...o.history].reverse().find((h) => h.authorRole === 'LABEL')?.note;
  const current = !!track && player.trackId === track.id;
  const playing = current && player.playing;
  const duration = current && player.duration ? player.duration : fileDuration;
  const played = current && player.duration ? Math.round((player.position / player.duration) * BARS) : 0;
  const [statusText, tone] = o.settledAt
    ? [a.sSettled, TONE.blue]
    : o.status === 'ACCEPTED_INTO_ESCROW'
      ? [a.sAccepted, TONE.emerald]
      : o.status === 'PENDING_ARTIST_REVIEW'
        ? [full ? a.sOffer : a.sReceived, TONE.amber]
        : o.status === 'COUNTERED_BY_ARTIST'
          ? [a.sSent, TONE.amber]
          : [a.sDeclined, TONE.zinc];
  const run = (fn: () => NegotiationError | null | void) => setError(fn() || null);
  const annexBtn = (
    <button type="button" onClick={() => void downloadPdf(o, annex)} className={`inline-flex items-center justify-center gap-1.5 ${SECONDARY}`}>
      <FileText aria-hidden="true" className="size-4" /> {a.annex}
    </button>
  );

  return (
    <article
      aria-label={o.trackTitle}
      className={`${CARD} grid grid-cols-1 items-center gap-4 p-4 transition xl:grid-cols-12 ${active ? 'border-[#2563EB]/50' : 'hover:border-white/[0.15]'}`}
    >
      <div className="flex min-w-0 items-center gap-3 xl:col-span-3">
        <button
          type="button"
          disabled={!track}
          onClick={() => {
            if (!track) return;
            onSelect?.(track.id);
            transport.request(track.id, { toggle: true });
          }}
          aria-label={playing ? a.pause(o.trackTitle) : a.play(o.trackTitle)}
          className={`grid size-11 shrink-0 place-items-center rounded-full transition active:scale-95 disabled:opacity-40 ${
            playing ? 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]' : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]'
          }`}
        >
          {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 translate-x-px fill-current" />}
        </button>
        <div className="min-w-0">
          <h3 className="text-sm leading-snug font-semibold break-words text-white">{o.trackTitle}</h3>
          <p className="text-xs break-words text-zinc-400">
            {o.fromLabelName} · {o.fromLabelEntity}
          </p>
          <span className="mt-1 inline-block rounded bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-300">
            {full ? a.fullBuyout : a.modular(licensed.map((k) => s.assets[k]).join(' + '))}
          </span>
        </div>
      </div>

      <div className="min-w-0 space-y-2 xl:col-span-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!track}
            aria-label={a.seek(o.trackTitle)}
            onClick={(e) => {
              if (!track) return;
              const box = e.currentTarget.getBoundingClientRect();
              onSelect?.(track.id);
              transport.request(track.id, { at: (e.clientX - box.left) / box.width });
            }}
            className="flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-[2px] disabled:cursor-not-allowed"
          >
            {waveform(track?.sha256Hash ?? o.pitchId, BARS).map((h, i) => (
              <span key={i} style={{ height: `${h}%` }} className={`flex-1 rounded-[1px] ${i < played ? 'bg-[#3B82F6]' : 'bg-white/20'}`} />
            ))}
          </button>
          <span className="w-10 shrink-0 text-right text-xs text-zinc-400 tabular-nums">{duration ? fmt(duration) : '--:--'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span role="status" className={`${BADGE} ${tone}`}>
            {statusText}
          </span>
          <span className="text-base font-bold text-white tabular-nums">{eur(r.amountEur)}</span>
          <span className="text-xs text-zinc-500 tabular-nums">{a.netEst(eur(netPayout(r.amountEur).net))}</span>
        </div>
        <p className="text-xs text-zinc-300 tabular-nums">
          {s.lead} {r.splits.leadCreator}% · {s.co} {r.splits.coProducer}% · {s.label} {r.splits.label}%
        </p>
        {labelNote && <p className="text-xs break-words text-zinc-400">{s.quote(labelNote)}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 xl:col-span-4 xl:justify-end">
        {o.settledAt ? (
          <>
            <span className={`${BADGE} ${TONE.emerald} gap-1 py-1`}>
              <Check aria-hidden="true" className="size-3.5" /> {a.completed}
            </span>
            {annexBtn}
          </>
        ) : o.status === 'ACCEPTED_INTO_ESCROW' ? (
          <>
            {onCollect && (
              <button type="button" onClick={onCollect} className={PRIMARY}>
                {a.collect}
              </button>
            )}
            {annexBtn}
          </>
        ) : o.status === 'PENDING_ARTIST_REVIEW' ? (
          <>
            <button type="button" onClick={() => run(onAccept)} className={PRIMARY}>
              {a.accept}
            </button>
            <button type="button" aria-expanded={countering} onClick={() => setCountering((v) => !v)} className={SECONDARY}>
              {a.counterSplit}
            </button>
            <button type="button" onClick={() => run(onDecline)} className={GHOST}>
              {a.decline}
            </button>
          </>
        ) : o.status === 'COUNTERED_BY_ARTIST' ? (
          <p className="text-xs text-amber-400 xl:text-right">{a.waitLabel}</p>
        ) : null}
        {o.status === 'ACCEPTED_INTO_ESCROW' && (
          <button
            type="button"
            onClick={() => download(`ClearVault_Deal_${slug(o.trackTitle)}_${slug(o.id)}.jsonld`, new Blob([JSON.stringify(dealManifest(o, track, annex), null, 2)], { type: 'application/ld+json' }))}
            className={`inline-flex items-center gap-1.5 ${GHOST} text-xs`}
          >
            <Braces aria-hidden="true" className="size-3.5" /> {a.manifest}
          </button>
        )}
        {error && (
          <p role="alert" className="w-full text-xs text-rose-300 xl:text-right">
            {s.errors[error]}
          </p>
        )}
      </div>

      {o.status === 'PENDING_ARTIST_REVIEW' && countering && (
        <div className="space-y-3 rounded-xl border border-white/[0.1] bg-[#0F1117] p-4 xl:col-span-12">
          <div>
            <p className="text-sm font-semibold text-white">{a.counterSplit}</p>
            <p className="text-xs text-zinc-400">{a.counterHint}</p>
          </div>
          <OfferForm
            s={s}
            initial={{ ...r, note: '' }}
            full={o.originalFullPriceEur}
            submit={a.sendCounter}
            quick={[20, 35]}
            showTotal
            className="space-y-3"
            onCancel={() => setCountering(false)}
            onSubmit={(draft) => {
              const err = onCounter(draft);
              if (!err) setCountering(false);
              return err;
            }}
          />
        </div>
      )}

      <details className="text-[11px] text-zinc-400 xl:col-span-12">
        <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">
          {a.history} <span className="tabular-nums">({o.history.length})</span>
        </summary>
        <ol className="mt-2 space-y-2">
          {o.history.map((h, i) => (
            <li key={i} className="rounded-lg border border-white/[0.06] bg-[#0F1117] p-2">
              <p className="mb-1 text-zinc-500 tabular-nums">
                {i + 1}. {s.by(h.authorRole, h.authorName)} · {new Date(h.timestamp).toLocaleString(lang === 'ro' ? 'ro-RO' : 'en-GB')}
              </p>
              <Terms s={s} r={h} full={o.originalFullPriceEur} />
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

/** The artist's Deals & Payouts page: every label offer on their tracks, with KPIs, counter-offers, payouts and exports. */
export default function ArtistDealsAndPayouts({
  offers,
  tracks,
  annexFor,
  query = '',
  onClearQuery,
  activeId = null,
  onSelectTrack,
  onCounter,
  onAccept,
  onDecline,
  onCollect,
}: {
  offers: ModularCounterOffer[];
  tracks: PitchSubmission[];
  annexFor: (pitchId: string) => SampleClearanceAnnex | undefined;
  query?: string;
  onClearQuery?: () => void;
  activeId?: string | null;
  onSelectTrack?: (id: string) => void;
  onCounter: (o: ModularCounterOffer, d: Draft) => NegotiationError | null;
  onAccept: (o: ModularCounterOffer) => NegotiationError | null | void;
  onDecline: (o: ModularCounterOffer) => NegotiationError | null | void;
  onCollect?: (o: ModularCounterOffer) => void;
}) {
  const { t, lang } = useLang();
  const a = t.ar;
  const s = L[lang];
  const [filter, setFilter] = useState<Filter>('all');
  const q = query.trim().toLowerCase();
  const typeOf = (o: ModularCounterOffer) => {
    const lic = selectedAssets(o.currentOffer.selectedAssets);
    return lic.length === ASSET_KEYS.length ? a.fullBuyout : a.modular(lic.map((k) => s.assets[k]).join(' + '));
  };
  const matching = offers.filter((o) => !q || [o.trackTitle, o.fromLabelName, typeOf(o)].some((v) => v.toLowerCase().includes(q)));
  const shown = matching.filter(FILTERS[filter]).sort((x, y) => ORDER[x.status] - ORDER[y.status]);
  const sum = (list: ModularCounterOffer[]) => list.reduce((total, o) => total + o.currentOffer.amountEur, 0);
  const kpis: [string, string][] = [
    [a.kActive, String(offers.length)],
    [a.kReady, eur(sum(offers.filter(isReady)))],
    [a.kCounter, String(offers.filter(isOpen).length)],
    [a.kSettled, eur(sum(offers.filter(FILTERS.settled)))],
  ];
  const labels: Record<Filter, string> = { all: a.dAll, ready: a.dReady, counter: a.dCounter, settled: a.dSettled };

  return (
    <div className="space-y-6 p-6">
      <section className={`${CARD} flex flex-col justify-between gap-4 px-5 py-4 lg:flex-row lg:items-center`}>
        <div className="min-w-0">
          <p className="text-[11px] font-medium tracking-wider text-blue-400 uppercase">{a.dlKicker}</p>
          <h2 className="mt-1 text-lg font-semibold text-white">{t.navDealsArtist}</h2>
          <p className="mt-0.5 text-sm text-zinc-400">{a.dlSub}</p>
        </div>
        <dl className="flex flex-wrap items-center gap-y-3">
          {kpis.map(([k, v], i) => (
            <div key={k} className={`px-5 ${i ? 'border-l border-white/[0.08]' : 'lg:pl-0'}`}>
              <dt className="text-[11px] whitespace-nowrap text-zinc-500">{k}</dt>
              <dd className="text-lg font-semibold text-white tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-white">{a.dealsTitle}</h2>
          <div role="radiogroup" aria-label={a.dealsAria} className="flex flex-wrap gap-1.5">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={filter === f}
                onClick={() => setFilter(f)}
                className={`rounded-full border px-3 py-1 text-xs whitespace-nowrap tabular-nums transition-colors ${
                  filter === f ? 'border-[#2563EB]/40 bg-[#2563EB]/15 text-blue-300' : 'border-white/[0.08] text-zinc-300 hover:border-white/20 hover:text-white'
                }`}
              >
                {labels[f]} ({matching.filter(FILTERS[f]).length})
              </button>
            ))}
          </div>
        </div>
        {q && (
          <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] px-3 py-1 text-xs text-zinc-300">
            {a.searching(query.trim())}
            {onClearQuery && (
              <button type="button" onClick={onClearQuery} className="font-medium text-blue-300 hover:text-white">
                {a.clearFilter}
              </button>
            )}
          </span>
        )}
      </div>

      {shown.length ? (
        <div className="space-y-3">
          {shown.map((o) => {
            const track = tracks.find((tr) => tr.id === o.pitchId);
            return (
              <DealRow
                key={o.id}
                o={o}
                track={track}
                annex={annexFor(o.pitchId)}
                active={!!track && track.id === activeId}
                onSelect={onSelectTrack}
                onCounter={(draft) => onCounter(o, draft)}
                onAccept={() => onAccept(o)}
                onDecline={() => onDecline(o)}
                onCollect={onCollect && (() => onCollect(o))}
              />
            );
          })}
        </div>
      ) : (
        <p className={`${CARD} p-5 text-sm text-zinc-400`}>{offers.length ? a.noDealsMatch : a.noDeals}</p>
      )}
    </div>
  );
}
