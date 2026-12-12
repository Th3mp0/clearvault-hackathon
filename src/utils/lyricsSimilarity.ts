// Lyrics forensics math. Pure functions: runs in the browser and in Node (scripts/runForensicsBenchmark.ts).
//  1. Normalisation: NFD + combining-mark strip, so ă/â/î/ș/ț and the cedilla forms ş/ţ fold to the same ASCII.
//  2. Copy detection: Smith-Waterman local alignment on word tokens (+2 match, −1 mismatch, −1 gap), per stanza.
//  3. Paraphrase detection: blended score of alignment, content-word TF cosine (stopwords removed) and phonetic
//     cadence (syllables per line + rhyme endings), with weights an A&R feedback loop can recalibrate.
//  4. AI stylometry: burstiness σ/μ of syllables per line, LLM cliché lexicon and AABB rhyme density.

export type LyricsReference = { id: string; title: string; author: string; text: string };
export type LineMatch = { line: string; stanza: number; score: number; refLine: string | null };
export type LyricsVerdict = 'CLEARED' | 'ADVISORY' | 'FLAGGED' | 'INVALID';
export type LyricsWeights = { sw: number; lex: number; cadence: number; threshold: number };
export type AiStylometry = { burstiness: number; cliches: string[]; aabb: number; score: number; humanReviewRequired: boolean };
/** none: no real word overlap, so no reference is named; partial: some shared words; high: copied or flagged. */
export type LexicalTier = 'none' | 'partial' | 'high';
export type LyricsResult = {
  verdict: LyricsVerdict;
  tier: LexicalTier;
  lexical: number; // lexicalOverlapScore = mean(sw, jaccard, lex): word evidence only, no cadence
  message: string | null; // validation message for INVALID input
  reference: LyricsReference | null;
  matchedStanza: number | null;
  sw: number; // best per-stanza Smith-Waterman similarity
  lex: number; // content-word cosine of that stanza vs the reference stanza
  cadence: number; // syllable + rhyme-ending agreement of that stanza
  score: number; // w·[sw, lex, cadence]
  jaccard: number; // word-trigram Jaccard, whole text
  containment: number; // word-trigram containment, whole text
  cosine: number; // all-word TF cosine, whole text
  ai: AiStylometry;
  lines: LineMatch[];
};

export const DEFAULT_WEIGHTS: LyricsWeights = { sw: 0.45, lex: 0.3, cadence: 0.25, threshold: 0.6 };
const ADVISORY_AT = 0.4;
// Lexical tiers (Tool 2): below every partial floor the internal catalogue holds nothing worth naming; a stanza at
// SW_HIGH or more is copied regardless of weights.
const SW_PARTIAL = 0.25;
const SW_HIGH = 0.5;
const JACCARD_PARTIAL = 0.15;
const COSINE_PARTIAL = 0.2;
const LEXICAL_MIN = 0.25;
const MIN_TOKENS = 4;

export const normalizeWords = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(Boolean);

// After normalisation (no diacritics). Function words carry no authorship signal.
const STOPWORDS = new Set(
  (
    'the a an and or but i im you me my your we our us it its is are was be been to of in on at for with that this so just all oh ' +
    'yeah no not do dont can will when what like up down out from by as if they them he she his her there then now got get ' +
    'si sa se nu in de la cu pe un o ca eu tu el ea noi voi ei ma te mi ti e este sunt am ai al ale lui din pentru dar mai ' +
    'tot cand care ce cum asa doar ne va le il meu mea tau ta lor iar fi fost sau prin spre dupa unde aici acum'
  ).split(' '),
);
const content = (w: string[]) => w.filter((x) => !STOPWORDS.has(x));

/** Vowel groups, with English silent final e. Works on normalised (diacritic-free) words. */
export function syllables(word: string) {
  const groups = word.match(/[aeiouy]+/g)?.length ?? 0;
  const silentE = groups > 1 && /[^aeiouy]e$/.test(word) && !/le$/.test(word);
  return Math.max(word ? 1 : 0, groups - (silentE ? 1 : 0));
}
const lineSyllables = (line: string) => normalizeWords(line).reduce((s, w) => s + syllables(w), 0);

/** Rhyme key: last vowel group of the last word plus its coda, at least 3 letters. */
export function rhymeKey(line: string) {
  const w = normalizeWords(line).at(-1) ?? '';
  const m = w.match(/[aeiouy]+[^aeiouy]*$/)?.[0] ?? w;
  return m.length >= 3 ? m : w.slice(-3);
}

/** Word n-grams; a text shorter than n words is one shingle. */
export const shingles = (words: string[], n = 3) => {
  const out = new Set<string>();
  if (words.length && words.length < n) out.add(words.join(' '));
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(' '));
  return out;
};
const overlap = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const s of a) if (b.has(s)) n++;
  return n;
};
export const jaccard = (a: Set<string>, b: Set<string>) => (a.size + b.size ? overlap(a, b) / (a.size + b.size - overlap(a, b)) : 0);
export const containment = (a: Set<string>, b: Set<string>) => (a.size ? overlap(a, b) / a.size : 0);

export function cosineTf(a: string[], b: string[]) {
  const tf = (w: string[]) => w.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const ta = tf(a);
  const tb = tf(b);
  let dot = 0;
  for (const [k, v] of ta) dot += v * (tb.get(k) ?? 0);
  const norm = (m: Map<string, number>) => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0));
  return dot ? dot / (norm(ta) * norm(tb)) : 0;
}

/** Smith-Waterman local alignment score over tokens, normalised by the best possible score 2·min(|a|, |b|). */
export function smithWaterman(a: string[], b: string[]) {
  if (!a.length || !b.length) return 0;
  let prev = new Float64Array(b.length + 1);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Float64Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.max(0, prev[j - 1] + (a[i - 1] === b[j - 1] ? 2 : -1), prev[j] - 1, cur[j - 1] - 1);
      if (cur[j] > best) best = cur[j];
    }
    prev = cur;
  }
  return best / (2 * Math.min(a.length, b.length));
}

type Stanza = { n: number; lines: string[]; words: string[] };
const stanzasOf = (text: string): Stanza[] => {
  const out: Stanza[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) out.push({ n: out.length + 1, lines: cur, words: normalizeWords(cur.join(' ')) });
    cur = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line) cur.push(line);
    else flush();
  }
  flush();
  return out;
};

/** Syllable-count agreement line by line (0.6) and identical rhyme endings (0.4), over the shorter stanza. */
export function cadence(a: string[], b: string[]) {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let syl = 0;
  let rhyme = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = [lineSyllables(a[i]), lineSyllables(b[i])];
    syl += Math.max(x, y) ? 1 - Math.abs(x - y) / Math.max(x, y) : 0;
    rhyme += rhymeKey(a[i]) === rhymeKey(b[i]) ? 1 : 0;
  }
  return (0.6 * syl + 0.4 * rhyme) / n;
}

// Phrases large language models overuse in generated lyrics (normalised form).
const CLICHES = [
  'neon lights', 'shadows dance', 'echoes in the night', 'in the night', 'heart on fire', 'chasing dreams', 'broken wings',
  'city lights', 'stars align', 'endless sky', 'burning bright', 'whispers in the dark', 'lost in the moment', 'we rise',
  'lumini de neon', 'umbrele danseaza', 'ecouri in noapte', 'inima in flacari', 'visele zboara', 'stele aliniate',
  'cerul fara sfarsit', 'aripi frante', 'soapte in intuneric', 'ne ridicam',
];

/** Burstiness B = σ/μ of syllables per line (human verse varies; generated verse is metronomic) plus cliché hits. */
export function aiStylometry(text: string): AiStylometry {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const syl = lines.map(lineSyllables).filter((s) => s > 0);
  const mu = syl.reduce((a, b) => a + b, 0) / Math.max(1, syl.length);
  const sigma = Math.sqrt(syl.reduce((a, s) => a + (s - mu) ** 2, 0) / Math.max(1, syl.length));
  const burstiness = mu > 0 ? sigma / mu : 0;
  const flat = ` ${normalizeWords(text).join(' ')} `;
  const cliches = CLICHES.filter((c) => flat.includes(` ${c} `));
  let pairs = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) if (rhymeKey(lines[i]) === rhymeKey(lines[i + 1])) pairs++;
  const aabb = lines.length >= 2 ? pairs / Math.floor(lines.length / 2) : 0;
  if (syl.length < 4) return { burstiness, cliches, aabb, score: 0, humanReviewRequired: false };
  const uniform = Math.min(1, Math.max(0, (0.3 - burstiness) / 0.15));
  const score = 0.4 * uniform + 0.4 * Math.min(1, cliches.length / 3) + 0.2 * aabb;
  // Clichés are required: a metronomic human pop chorus alone must not be sent to review.
  return { burstiness, cliches, aabb, score, humanReviewRequired: score >= 0.6 && cliches.length >= 2 };
}

const blend = (w: LyricsWeights, f: { sw: number; lex: number; cadence: number }) => w.sw * f.sw + w.lex * f.lex + w.cadence * f.cadence;

/** Compares a lyric against every reference: best stanza alignment, blended paraphrase score, AI stylometry, verdict. */
export function compareLyrics(text: string, refs: LyricsReference[], weights: LyricsWeights = DEFAULT_WEIGHTS): LyricsResult {
  const words = normalizeWords(text ?? '');
  const ai = aiStylometry(text ?? '');
  const base = { reference: null, matchedStanza: null, sw: 0, lex: 0, cadence: 0, score: 0, jaccard: 0, containment: 0, cosine: 0, lexical: 0, tier: 'none' as const, ai, lines: [] };
  if (words.length < MIN_TOKENS)
    return { ...base, verdict: 'INVALID', message: words.length ? `Text too short: ${words.length} word(s), at least ${MIN_TOKENS} needed.` : 'No lyrics to analyse.' };

  const mine = stanzasOf(text);
  let best: Omit<LyricsResult, 'verdict' | 'message' | 'ai' | 'lines' | 'jaccard' | 'containment' | 'cosine' | 'lexical' | 'tier'> & { refStanza: Stanza | null } = { ...base, refStanza: null };
  for (const ref of refs) {
    for (const rs of stanzasOf(ref.text)) {
      for (const st of mine) {
        if (st.words.length < MIN_TOKENS) continue;
        const sw = smithWaterman(st.words, rs.words);
        const lex = cosineTf(content(st.words), content(rs.words));
        // Cadence only reinforces shared words: a syllable count alone must never pick a reference.
        const f = { sw, lex, cadence: sw >= SW_PARTIAL || lex >= COSINE_PARTIAL ? cadence(st.lines, rs.lines) : 0 };
        const score = blend(weights, f);
        if (score > best.score) best = { reference: ref, matchedStanza: st.n, ...f, score, refStanza: rs };
      }
    }
  }
  const refWords = best.reference ? normalizeWords(best.reference.text) : [];
  const [sh, rsh] = [shingles(words), shingles(refWords)];
  const refLines = best.reference ? best.reference.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const lines: LineMatch[] = mine.flatMap((st) =>
    st.lines.map((line) => {
      const lw = normalizeWords(line);
      let score = 0;
      let refLine: string | null = null;
      for (const r of refLines) {
        const s = smithWaterman(lw, normalizeWords(r));
        if (s > score) [score, refLine] = [s, r];
      }
      return { line, stanza: st.n, score, refLine };
    }),
  );
  const jac = jaccard(sh, rsh);
  const lexical = (best.sw + jac + best.lex) / 3;
  const tier: LexicalTier =
    best.sw >= SW_HIGH || (best.score >= weights.threshold && lexical >= LEXICAL_MIN) ? 'high' : best.sw >= SW_PARTIAL || jac >= JACCARD_PARTIAL || best.lex >= COSINE_PARTIAL ? 'partial' : 'none';
  const metrics = { jaccard: jac, containment: containment(sh, rsh), cosine: cosineTf(words, refWords), lexical, tier, ai, message: null };
  // No lexical overlap: no reference, no aligned lines, and a verdict only the AI stylometry can raise.
  if (tier === 'none')
    return { ...base, ...metrics, sw: best.sw, lex: best.lex, verdict: ai.humanReviewRequired ? 'ADVISORY' : 'CLEARED', lines: lines.map((l) => ({ ...l, score: 0, refLine: null })) };
  const verdict: LyricsVerdict = tier === 'high' ? 'FLAGGED' : best.score >= ADVISORY_AT || ai.humanReviewRequired ? 'ADVISORY' : 'CLEARED';
  const { refStanza: _drop, ...rest } = best;
  void _drop;
  return { ...rest, ...metrics, verdict, lines };
}

/** A line split into its words, each marked when the reference shares it: a content word, or a two-word phrase with one. */
export function sharedSpans(line: string, refText: string) {
  const ref = normalizeWords(refText);
  const words = new Set(content(ref));
  const pairs = new Set(ref.slice(1).flatMap((w, i) => (STOPWORDS.has(w) && STOPWORDS.has(ref[i]) ? [] : [`${ref[i]} ${w}`])));
  const toks = line.trim().split(/(\s+)/);
  const norm = toks.map((t) => normalizeWords(t).join(''));
  return toks.map((text, i) => {
    const n = norm[i];
    const hit = !!n && (words.has(n) || (!!norm[i - 2] && pairs.has(`${norm[i - 2]} ${n}`)) || (!!norm[i + 2] && pairs.has(`${n} ${norm[i + 2]}`)));
    return { text, hit };
  });
}

// ---- Human-in-the-loop calibration --------------------------------------------------------------
// A&R decisions are labels: Approve & Clear Flag = 0 (false positive), Confirm Quarantine = 1. One logistic step:
// p = σ(k·(w·x − θ)),  w ← w + η(y − p)x,  θ ← θ − η(y − p). Weights are clipped to [0.05, 0.9] and renormalised,
// θ to [0.45, 0.85], so no sequence of decisions can explode or produce NaN.
const K = 10;
const ETA = 0.15;
const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
export const flagProbability = (w: LyricsWeights, f: { sw: number; lex: number; cadence: number }) => 1 / (1 + Math.exp(-K * (blend(w, f) - w.threshold)));

export function updateWeights(w: LyricsWeights, f: { sw: number; lex: number; cadence: number }, confirmed: boolean): LyricsWeights {
  const err = (confirmed ? 1 : 0) - flagProbability(w, f);
  const raw = { sw: clamp(w.sw + ETA * err * f.sw, 0.05, 0.9), lex: clamp(w.lex + ETA * err * f.lex, 0.05, 0.9), cadence: clamp(w.cadence + ETA * err * f.cadence, 0.05, 0.9) };
  const sum = raw.sw + raw.lex + raw.cadence;
  return { sw: raw.sw / sum, lex: raw.lex / sum, cadence: raw.cadence / sum, threshold: clamp(w.threshold - ETA * err * 0.5, 0.45, 0.85) };
}

const WEIGHTS_KEY = 'cv_lyrics_weights';
/** Saved weights, validated; any storage error or malformed value falls back to the defaults. */
export function loadWeights(store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): LyricsWeights {
  try {
    const v = JSON.parse(store?.getItem(WEIGHTS_KEY) ?? 'null') as Partial<LyricsWeights> | null;
    const ok = v && (['sw', 'lex', 'cadence', 'threshold'] as const).every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]));
    return ok ? (v as LyricsWeights) : DEFAULT_WEIGHTS;
  } catch {
    return DEFAULT_WEIGHTS;
  }
}
export function saveWeights(w: LyricsWeights, store: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try {
    store?.setItem(WEIGHTS_KEY, JSON.stringify(w));
  } catch {
    // Storage blocked: the calibration lives for this session only.
  }
}

// Offline reference base: the label's catalogue. Original texts written for the demo (no third-party lyrics are
// bundled); a production desk plugs a licensed lyrics catalogue in here.
export const LYRICS_REFERENCES: LyricsReference[] = [
  {
    id: 'GR-L-204',
    title: 'Neon Harbour',
    author: 'Global Records Vault',
    text: 'Lights on the water keep calling my name\nI drive through the city and nothing feels the same\n\nHold on to the night we were made of\nHold on to the night we were made of\nEvery red signal is a door I never close',
  },
  {
    id: 'TL-L-012',
    title: 'Paper Crown',
    author: 'Tracklib Catalogue',
    text: 'I built a paper crown out of the letters you sent\nWore it to the party and forgot where it went\n\nWe are the echo in an empty hall\nWe are the echo when the curtains fall',
  },
  {
    id: 'SPL-L-118',
    title: 'Static Bloom',
    author: 'Splice Sounds Vocal Pack',
    text: 'Static in the radio, flowers in the rain\nSay it one more time before the morning train\n\nBloom, bloom, under the static sky\nBloom, bloom, we never say goodbye',
  },
  {
    id: 'GR-L-311',
    title: 'Vară pe Asfalt',
    author: 'Global Records Vault',
    text: 'Pe asfaltul încins ne-am promis că rămânem\nTelefonul pe silențios, orașul doarme liniștit\n\nȚine-mă de mână până se aprinde ziua\nȚine-mă de mână, nu-mi da drumul niciodată\nDansăm pe acoperiș până pleacă luna',
  },
  {
    id: 'GR-L-312',
    title: 'Scrisori din Ploaie',
    author: 'Global Records Vault',
    text: 'Am scris pe geam cu degetul numele tău\nȘi ploaia l-a șters ca pe un vis de-al meu\n\nTu ești furtuna care-mi bate la ușă\nEu sunt chibritul care arde în cenușă',
  },
];

export const NO_LYRICS = { ro: 'Această piesă nu conține versuri (Track instrumental).', en: 'This track contains no lyrics (instrumental track).' };
export const NO_LYRICS_REPORT = { ro: 'N/A — Piesa nu conține versuri', en: 'N/A — The track contains no lyrics' };

// Lyric fixtures for the scripts' engine tests only: never shown as a track's lyrics (see vocalPresence.ts).
export const DEMO_LYRICS: Record<string, string> = {
  'sub-001':
    'Headlights on the highway, I am running out of road\nYour voice on the dashboard is the only thing I know\n\nHold on to the night we were made of\nHold on to the night we were made of\nEvery red signal is a door I never close',
  'sub-002': 'Glass hearts in a cold machine\nPerfect voice and a perfect scene\n\nNobody breathes in the chorus line\nNobody bleeds but the beat is fine',
  'sub-003': 'Over the horizon the glass is turning gold\nStories in the static that nobody has told\n\nWalk with me slowly, the tide is coming home',
  'sub-004':
    'Velvet on the wires, static on my skin\nSay it one more time before the morning train\n\nBloom, bloom, under the static sky\nTurn the dial down and let the silence in',
};
