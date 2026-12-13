import type { AssetKey, NegotiationError, NegotiationRole, OfferRevisionSnapshot, OfferStatus, PartialRightsRegime } from '../types/negotiation';

// Bilingual strings and formatters shared by the label's ModularNegotiationPanel and the artist's ArtistDealsAndPayouts.
export const CARD = 'rounded-2xl border border-white/[0.08] bg-[#18181B] p-5';
export const BTN = 'rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-40';
export const COBALT = 'rounded-full bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40';
export const INPUT = 'mt-1 block w-full rounded-lg border border-white/15 bg-[#121214] px-2 py-1.5 text-xs text-zinc-100 tabular-nums [color-scheme:dark] focus:border-[#2563EB] focus:outline-none';
export const eur = (v: number) => `€${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;

export const L = {
  ro: {
    title: 'Negociere modulară · Unbundling stems & versuri',
    sub: 'Labelul cumpără doar componentele de care are nevoie; artistul păstrează integral restul. O singură rundă de contra-ofertă.',
    assets: { drums: 'Drums', bass: 'Bass', vocals: 'Voce', synth: 'Synth', lyrics: 'Versuri' } as Record<AssetKey, string>,
    regime: { EXCLUSIVE_PARTIAL_BUYOUT: 'Buyout exclusiv parțial', NON_EXCLUSIVE_SYNC_CUE: 'Licență sync neexclusivă', CO_WRITE_SPLIT_REDUCTION: 'Co-write cu avans redus + split păstrat' } as Record<PartialRightsRegime, string>,
    status: { PENDING_ARTIST_REVIEW: 'Așteaptă răspunsul artistului', COUNTERED_BY_ARTIST: 'Contra-ofertă de la artist', ACCEPTED_INTO_ESCROW: 'Acceptată · blocată în Escrow', DECLINED: 'Refuzată · piesa rămâne disponibilă' } as Record<OfferStatus, string>,
    errors: {
      NO_ASSETS: 'Alege cel puțin o componentă.',
      BAD_AMOUNT: 'Suma trebuie să fie un număr pozitiv.',
      BAD_SPLITS: 'Split-urile trebuie să însumeze exact 100%.',
      WRONG_TURN: 'Nu e rândul tău să răspunzi.',
      COUNTER_USED: 'Runda de contra-ofertă a fost deja folosită.',
      CLOSED: 'Negocierea este închisă.',
      OPEN_OFFER_EXISTS: 'Piesa are deja o negociere activă.',
    } as Record<NegotiationError, string>,
    scope: 'Componente cerute',
    retained: 'Rămân 100% la artist',
    none: 'nimic',
    amount: 'Sumă ofertată (EUR)',
    full: (p: string, d: string) => `Preț piesă completă: ${p} · ${d} față de preț complet`,
    rights: 'Regim de drepturi',
    splits: 'Split redevențe (%) · artist / co-producător / label',
    lead: 'Artist',
    co: 'Co-producător',
    label: 'Label',
    note: 'Notă (opțional)',
    send: 'Trimite oferta către artist',
    counter: 'Contra-ofertă (o rundă)',
    sendCounter: 'Trimite contra-oferta',
    cancel: 'Anulează',
    accept: 'Acceptă · blochează în Escrow',
    acceptCounter: 'Acceptă contra-oferta în Escrow',
    decline: 'Refuză',
    from: (l: string, e: string, a: string, ae: string) => `${l} (${e}) → ${a} (${ae})`,
    by: (r: NegotiationRole, n: string) => `${r === 'LABEL' ? 'Label' : 'Artist'} · ${n}`,
    history: 'Istoric negociere',
    waitArtist: 'Se așteaptă decizia artistului.',
    waitLabel: 'Se așteaptă decizia labelului asupra contra-ofertei.',
    notOwner: 'Doar autorul piesei poate răspunde la această ofertă.',
    notSender: 'Doar labelul care a trimis oferta poate răspunde la contra-ofertă.',
    noOffer: 'Nicio ofertă modulară pentru această piesă.',
    locked: 'Termenii de mai sus sunt valoarea brută și scopul contractului în Escrow.',
    reopen: 'Poți trimite o ofertă nouă.',
    quote: (n: string) => `„${n}”`,
  },
  en: {
    title: 'Modular negotiation · Stem & lyrics unbundling',
    sub: 'The label buys only the components it needs; the artist keeps all the rest. One counter-offer round.',
    assets: { drums: 'Drums', bass: 'Bass', vocals: 'Vocals', synth: 'Synth', lyrics: 'Lyrics' } as Record<AssetKey, string>,
    regime: { EXCLUSIVE_PARTIAL_BUYOUT: 'Exclusive partial buyout', NON_EXCLUSIVE_SYNC_CUE: 'Non-exclusive sync cue', CO_WRITE_SPLIT_REDUCTION: 'Co-write: reduced advance + retained split' } as Record<PartialRightsRegime, string>,
    status: { PENDING_ARTIST_REVIEW: 'Awaiting artist review', COUNTERED_BY_ARTIST: 'Countered by artist', ACCEPTED_INTO_ESCROW: 'Accepted · locked into Escrow', DECLINED: 'Declined · track stays available' } as Record<OfferStatus, string>,
    errors: {
      NO_ASSETS: 'Pick at least one component.',
      BAD_AMOUNT: 'The amount must be a positive number.',
      BAD_SPLITS: 'Splits must add up to exactly 100%.',
      WRONG_TURN: 'It is not your turn to answer.',
      COUNTER_USED: 'The counter-offer round is already used.',
      CLOSED: 'The negotiation is closed.',
      OPEN_OFFER_EXISTS: 'This track already has a live negotiation.',
    } as Record<NegotiationError, string>,
    scope: 'Requested components',
    retained: 'Artist retains 100%',
    none: 'nothing',
    amount: 'Offer amount (EUR)',
    full: (p: string, d: string) => `Full-track price: ${p} · ${d} vs full price`,
    rights: 'Rights regime',
    splits: 'Royalty split (%) · artist / co-producer / label',
    lead: 'Artist',
    co: 'Co-producer',
    label: 'Label',
    note: 'Note (optional)',
    send: 'Send offer to artist',
    counter: 'Counter-offer (one round)',
    sendCounter: 'Send counter-offer',
    cancel: 'Cancel',
    accept: 'Accept · lock into Escrow',
    acceptCounter: 'Accept Counter-Offer into Escrow',
    decline: 'Decline',
    from: (l: string, e: string, a: string, ae: string) => `${l} (${e}) → ${a} (${ae})`,
    by: (r: NegotiationRole, n: string) => `${r === 'LABEL' ? 'Label' : 'Artist'} · ${n}`,
    history: 'Negotiation history',
    waitArtist: 'Waiting for the artist’s decision.',
    waitLabel: 'Waiting for the label’s decision on the counter-offer.',
    notOwner: 'Only the track’s author can answer this offer.',
    notSender: 'Only the label that sent the offer can answer the counter-offer.',
    noOffer: 'No modular offer for this track yet.',
    locked: 'The terms above are the escrow gross value and contract scope.',
    reopen: 'You can send a new offer.',
    quote: (n: string) => `“${n}”`,
  },
};
export type S = (typeof L)['en'];

export type Draft = Omit<OfferRevisionSnapshot, 'authorRole' | 'authorName' | 'timestamp'>;
export const pctVs = (amount: number, full: number) => {
  if (!(full > 0)) return '—';
  const p = Math.round((1 - amount / full) * 100);
  return p === 0 ? '0%' : `${p > 0 ? '−' : '+'}${Math.abs(p)}%`;
};

