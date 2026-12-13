import { useState } from 'react';
import { Braces, FileText, Handshake, Hourglass, ShieldCheck, Wallet } from 'lucide-react';
import type { PitchSubmission } from '../types';
import { useLang } from '../i18n';
import { annexAJson, safe, writeClearanceAnnex, type SampleClearanceAnnex } from '../utils/clearanceAnnexPdf';
import {
  ASSET_KEYS,
  modularScopeJson,
  netPayout,
  retainedAssets,
  scopeLine,
  selectedAssets,
  type ModularCounterOffer,
  type NegotiationError,
  type OfferStatus,
} from '../types/negotiation';
import { OfferForm, Terms } from './ModularNegotiationPanel';
import { BTN, CARD, COBALT, eur, L, type Draft } from './negotiationStrings';

const D = {
  ro: {
    title: 'Deal-uri & Încasări',
    sub: 'Ofertele labelurilor pentru piesele tale: acceptă, refuză sau trimite o contra-ofertă. Deal-urile acceptate se blochează în Escrow.',
    kpiPending: 'Oferte în așteptare / negociere',
    kpiSealed: 'Deal-uri acceptate & sigilate',
    kpiNet: 'Încasare netă estimată (PFA)',
    breakdown: (g: string, f: string, t: string) => `Brut ${g} − comision platformă 6% ${f} − reținere fiscală 10% ${t}`,
    noneSealed: 'Niciun deal sigilat încă.',
    fullBadge: 'Piesă integrală · Acceptată la casting',
    partialBadge: (a: string) => `Doar ${a} · Contra-ofertă modulară`,
    offered: 'Ofertă label',
    fullPrice: 'Preț piesă completă',
    net: 'Încasarea ta netă estimată',
    licensed: 'Cedezi labelului',
    keeps: 'Păstrezi 100%',
    fullBuyout: 'Nimic — buyout pe piesa întreagă',
    labelNote: 'Nota labelului',
    accept: 'Acceptă oferta & Blochează în Escrow',
    counter: 'Negociază / Trimite contra-ofertă',
    decline: 'Refuză',
    sendCounter: 'Trimite contra-oferta către Label',
    waitLabel: 'Contra-oferta ta a fost trimisă. Se așteaptă decizia labelului.',
    history: 'Cronologia negocierii',
    pdf: 'Contract PDF (cu Anexa A)',
    jsonld: 'Manifest JSON-LD (C2PA)',
    empty: 'Nicio ofertă încă. Când un label îți face o ofertă pe o piesă, apare aici.',
    and: ' + ',
  },
  en: {
    title: 'Deals & Payouts',
    sub: 'Label offers on your tracks: accept, decline or send a counter-offer. Accepted deals lock into Escrow.',
    kpiPending: 'Pending / In Negotiation',
    kpiSealed: 'Sealed Deals',
    kpiNet: 'Estimated Net Payout (PFA)',
    breakdown: (g: string, f: string, t: string) => `Gross ${g} − 6% platform fee ${f} − 10% tax withholding ${t}`,
    noneSealed: 'No sealed deals yet.',
    fullBadge: 'Full Track · Casting Accepted',
    partialBadge: (a: string) => `${a} Only · Modular Counter-Offer`,
    offered: 'Label offer',
    fullPrice: 'Full-track price',
    net: 'Your estimated net',
    licensed: 'You license to the label',
    keeps: 'You retain 100%',
    fullBuyout: 'None — Full Track Buyout',
    labelNote: 'Label note',
    accept: 'Accept Offer & Lock in Escrow',
    counter: 'Counter-Offer Price',
    decline: 'Decline',
    sendCounter: 'Send Counter-Offer to Label',
    waitLabel: 'Your counter-offer was sent. Waiting for the label’s decision.',
    history: 'Negotiation history',
    pdf: 'Contract PDF (with Annex A)',
    jsonld: 'JSON-LD manifest (C2PA)',
    empty: 'No offers yet. When a label makes an offer on one of your tracks, it shows up here.',
    and: ' + ',
  },
};

// Open negotiations first, then sealed deals, then declined ones.
const ORDER: Record<OfferStatus, number> = { PENDING_ARTIST_REVIEW: 0, COUNTERED_BY_ARTIST: 1, ACCEPTED_INTO_ESCROW: 2, DECLINED: 3 };
const isOpen = (o: ModularCounterOffer) => o.status === 'PENDING_ARTIST_REVIEW' || o.status === 'COUNTERED_BY_ARTIST';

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
  line(`Deal ID: ${o.id}  ·  Accepted into escrow: ${o.updatedAt}`, 9);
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

function Kpi({ icon: Icon, label, value, detail }: { icon: typeof Wallet; label: string; value: string; detail?: string }) {
  return (
    <div className={CARD}>
      <p className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
        <Icon className="size-3.5 text-blue-400" /> {label}
      </p>
      <p className="mt-2 text-2xl font-bold text-white tabular-nums">{value}</p>
      {detail && <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">{detail}</p>}
    </div>
  );
}

function DealCard({
  o,
  track,
  annex,
  onCounter,
  onAccept,
  onDecline,
}: {
  o: ModularCounterOffer;
  track: PitchSubmission | undefined;
  annex: SampleClearanceAnnex | undefined;
  onCounter: (d: Draft) => NegotiationError | null;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const { lang } = useLang();
  const s = L[lang];
  const d = D[lang];
  const [countering, setCountering] = useState(false);
  const r = o.currentOffer;
  const licensed = selectedAssets(r.selectedAssets);
  const kept = retainedAssets(r.selectedAssets);
  const full = licensed.length === ASSET_KEYS.length;
  const labelNote = [...o.history].reverse().find((h) => h.authorRole === 'LABEL')?.note;
  const tone =
    o.status === 'ACCEPTED_INTO_ESCROW' ? 'border-emerald-500/30 text-emerald-300' : o.status === 'DECLINED' ? 'border-white/15 text-zinc-400' : 'border-amber-500/30 text-amber-300';

  return (
    <article aria-label={o.trackTitle} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold break-words text-white">{o.trackTitle}</h3>
          <p className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">
            {o.trackBpm} BPM · {o.fromLabelName} {o.fromLabelEntity}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${full ? 'border-[#2563EB]/60 text-blue-200' : 'border-violet-500/40 text-violet-200'}`}>
            {full ? d.fullBadge : d.partialBadge(licensed.map((k) => s.assets[k]).join(d.and))}
          </span>
          <span role="status" className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${tone}`}>
            {s.status[o.status]}
          </span>
        </div>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          [d.offered, eur(r.amountEur), 'text-white'],
          [d.fullPrice, eur(o.originalFullPriceEur), 'text-zinc-300'],
          [d.net, eur(netPayout(r.amountEur).net), 'text-emerald-300'],
        ].map(([k, v, c]) => (
          <div key={k} className="rounded-xl border border-white/[0.08] bg-[#121214] p-3">
            <dt className="text-[11px] text-zinc-500">{k}</dt>
            <dd className={`mt-1 text-lg font-bold tabular-nums ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
        <div>
          <p className="text-[11px] text-zinc-500">{d.licensed}</p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {licensed.map((k) => (
              <span key={k} className="rounded-full border border-[#2563EB]/60 bg-[#2563EB]/20 px-2.5 py-0.5 text-blue-200">
                {s.assets[k]}
              </span>
            ))}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-zinc-500">{d.keeps}</p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {kept.length ? (
              kept.map((k) => (
                <span key={k} className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-200">
                  {s.assets[k]}
                </span>
              ))
            ) : (
              <span className="rounded-full border border-white/[0.08] px-2.5 py-0.5 text-zinc-400">{d.fullBuyout}</span>
            )}
          </p>
        </div>
      </div>

      <p className="mt-3 text-xs text-zinc-300 tabular-nums">
        {s.regime[r.rightsRegime]} · {s.lead} {r.splits.leadCreator}% / {s.co} {r.splits.coProducer}% / {s.label} {r.splits.label}%
      </p>
      {labelNote && (
        <p className="mt-2 text-xs break-words text-zinc-400">
          <span className="text-zinc-500">{d.labelNote}: </span>
          {s.quote(labelNote)}
        </p>
      )}

      {o.status === 'PENDING_ARTIST_REVIEW' && !countering && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onAccept} className={COBALT}>
            {d.accept}
          </button>
          <button type="button" onClick={() => setCountering(true)} className={BTN}>
            {d.counter}
          </button>
          <button type="button" onClick={onDecline} className={`${BTN} border-rose-500/30 text-rose-300`}>
            {d.decline}
          </button>
        </div>
      )}
      {o.status === 'PENDING_ARTIST_REVIEW' && countering && (
        <OfferForm
          s={s}
          initial={{ ...r, note: '' }}
          full={o.originalFullPriceEur}
          submit={d.sendCounter}
          quick={[20, 35]}
          onCancel={() => setCountering(false)}
          onSubmit={(draft) => {
            const err = onCounter(draft);
            if (!err) setCountering(false);
            return err;
          }}
        />
      )}
      {o.status === 'COUNTERED_BY_ARTIST' && <p className="mt-4 text-[11px] text-amber-300">{d.waitLabel}</p>}
      {o.status === 'ACCEPTED_INTO_ESCROW' && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => void downloadPdf(o, annex)} className={`inline-flex items-center gap-1.5 ${BTN}`}>
            <FileText className="size-3.5" /> {d.pdf}
          </button>
          <button
            type="button"
            onClick={() =>
              download(`ClearVault_Deal_${slug(o.trackTitle)}_${slug(o.id)}.jsonld`, new Blob([JSON.stringify(dealManifest(o, track, annex), null, 2)], { type: 'application/ld+json' }))
            }
            className={`inline-flex items-center gap-1.5 ${BTN}`}
          >
            <Braces className="size-3.5" /> {d.jsonld}
          </button>
        </div>
      )}

      <details className="mt-4 text-[11px] text-zinc-400">
        <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">
          {d.history} <span className="tabular-nums">({o.history.length})</span>
        </summary>
        <ol className="mt-2 space-y-2">
          {o.history.map((h, i) => (
            <li key={i} className="rounded-lg border border-white/[0.08] bg-[#121214] p-2">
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

/** The artist's Deals & Payouts page: every label offer on their tracks, with KPIs, counter-offers and sealed-deal exports. */
export default function ArtistDealsAndPayouts({
  offers,
  tracks,
  annexFor,
  onCounter,
  onAccept,
  onDecline,
}: {
  offers: ModularCounterOffer[];
  tracks: PitchSubmission[];
  annexFor: (pitchId: string) => SampleClearanceAnnex | undefined;
  onCounter: (o: ModularCounterOffer, d: Draft) => NegotiationError | null;
  onAccept: (o: ModularCounterOffer) => void;
  onDecline: (o: ModularCounterOffer) => void;
}) {
  const { lang } = useLang();
  const d = D[lang];
  const sealed = offers.filter((o) => o.status === 'ACCEPTED_INTO_ESCROW');
  const totals = sealed.map((o) => netPayout(o.currentOffer.amountEur)).reduce((a, p) => ({ gross: a.gross + p.gross, fee: a.fee + p.fee, tax: a.tax + p.tax, net: a.net + p.net }), { gross: 0, fee: 0, tax: 0, net: 0 });
  const sorted = [...offers].sort((a, b) => ORDER[a.status] - ORDER[b.status]);

  return (
    <div className="space-y-6 p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold text-white">
          <Handshake className="size-5 text-blue-400" /> {d.title}
        </h2>
        <p className="mt-1 text-xs text-zinc-400">{d.sub}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Kpi icon={Hourglass} label={d.kpiPending} value={String(offers.filter(isOpen).length)} />
        <Kpi icon={ShieldCheck} label={d.kpiSealed} value={String(sealed.length)} />
        <Kpi icon={Wallet} label={d.kpiNet} value={eur(totals.net)} detail={sealed.length ? d.breakdown(eur(totals.gross), eur(totals.fee), eur(totals.tax)) : d.noneSealed} />
      </div>
      {sorted.length ? (
        sorted.map((o) => (
          <DealCard
            key={o.id}
            o={o}
            track={tracks.find((t) => t.id === o.pitchId)}
            annex={annexFor(o.pitchId)}
            onCounter={(draft) => onCounter(o, draft)}
            onAccept={() => onAccept(o)}
            onDecline={() => onDecline(o)}
          />
        ))
      ) : (
        <p className={`${CARD} text-xs text-zinc-400`}>{d.empty}</p>
      )}
    </div>
  );
}
