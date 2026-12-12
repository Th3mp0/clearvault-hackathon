import type { PitchSubmission, StemTrack } from '../types';

// Live-demo case study: a real submission (Jador) against a real reference (Gims) whose MP3s the presenter drops
// into public/audio/showcase/ (git-ignored, see the README there). Nothing here is a finding: the lab computes it.

const DIR = `${import.meta.env.BASE_URL}audio/showcase/`;
export const SHOWCASE_ID = 'showcase-jador';
export const SHOWCASE_AUDIO = `${DIR}jador-piele-alba.mp3`;
export const SHOWCASE_REF_AUDIO = `${DIR}gims-ninao-ref.mp3`;
export const SHOWCASE_FALLBACK_AUDIO = `${import.meta.env.BASE_URL}audio/demos/night-drive_master.wav`;
export const SHOWCASE_REF = { title: 'Ninao', artist: 'Gims', lang: 'FR' } as const;
export const SHOWCASE_YOUTUBE = 'https://www.youtube.com/watch?v=SVxgSoMG860';

export const SHOWCASE_PAYLOAD = {
  daw: 'FL Studio 24 · Jador_PieleAlba_v3.flp',
  declaration: '100% Original Composition (No 3rd-Party Samples Declared)',
  stems: ['01_Drums_AfroBounce.wav', '02_Bass_Sub.wav', '03_Vocals_Lead_Jador.wav', '04_Guitar_Pluck_Hook.wav'],
};

export const SHOWCASE_LYRICS = [
  'Tu piele albă, eu maro',
  "E greu da' din ce e mișto",
  'Dacă mă vrei asumă-ți-o',
  'La cum iubești m-aș da și eu',
  'Stăpânește-ți inima',
  'Să nu iasă altceva',
].join('\n');

// StemTrack names are fixed by src/types.ts: the guitar hook sits in the "Synth" slot.
const stems: StemTrack[] = (['Drums', 'Bass', 'Vocals', 'Synth'] as const).map((name, i) => ({
  id: `${SHOWCASE_ID}-${name.toLowerCase()}`,
  name,
  muted: false,
  solo: false,
  frequencyHz: [80, 55, 440, 220][i],
}));

export const showcaseSubmission = (audioUrl: string): PitchSubmission => ({
  id: SHOWCASE_ID,
  briefId: 'brief-001',
  title: 'Tu piele albă, eu maro (Demo Master)',
  creatorName: 'Jador',
  entityType: 'PFA',
  taxId: '',
  bpm: 100,
  audioUrl,
  sha256Hash: '',
  c2paVerified: false,
  isAiQuarantined: false,
  watermarkHexId: '0x5A1B0C',
  priceEur: 1500,
  splitPercent: 50,
  status: 'AUDITION',
  stems,
});

// Word-level glosses into English, so RO and FR lyrics meet in one language before the lyrics engine compares them.
// shortcut: a small hand glossary (demo vocabulary), swap for a translation API before real catalogue use.
const RO: Record<string, string> = {
  tu: 'you', te: 'you', eu: 'i', ma: 'me', mi: 'me', m: 'me', piele: 'skin', alba: 'white', maro: 'brown', e: 'is', este: 'is',
  greu: 'hard', da: 'but', din: 'from', ce: 'what', misto: 'cool', daca: 'if', vrei: 'want', vreau: 'want',
  asuma: 'own', asumati: 'own', ti: 'yourself', o: 'it', la: 'at', cum: 'how', iubesti: 'love', iubesc: 'love',
  as: 'would', si: 'too', stapaneste: 'control', inima: 'heart', inimii: 'heart', sa: 'to', nu: 'not',
  iasa: 'come', altceva: 'else', noapte: 'night', zi: 'day', ochii: 'eyes', dragoste: 'love', meu: 'my', mea: 'my',
};
const FR: Record<string, string> = {
  tu: 'you', toi: 'you', te: 'you', je: 'i', j: 'i', moi: 'me', me: 'me', m: 'me', peau: 'skin', blanche: 'white',
  marron: 'brown', est: 'is', c: 'it', dur: 'hard', difficile: 'hard', mais: 'but', quoi: 'what', si: 'if',
  veux: 'want', veut: 'want', comme: 'how', aimes: 'love', aime: 'love', amour: 'love', coeur: 'heart', pas: 'not',
  ne: 'not', autre: 'else', chose: 'thing', nuit: 'night', jour: 'day', yeux: 'eyes', mon: 'my', ma: 'my',
  et: 'and', bebe: 'baby', viens: 'come', danse: 'dance', belle: 'beautiful', cherie: 'darling',
};

/** Line-preserving gloss: each known word becomes its English gloss, unknown words stay as they are. */
export function glossToEnglish(text: string, lang: 'RO' | 'FR') {
  const dict = lang === 'RO' ? RO : FR;
  return text
    .split('\n')
    .map((line) =>
      line
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter(Boolean)
        .map((w) => dict[w] ?? w)
        .join(' '),
    )
    .join('\n');
}
