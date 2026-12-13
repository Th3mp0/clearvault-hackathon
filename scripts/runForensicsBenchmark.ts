// ClearVault forensics benchmark: runs the production engines on lyric, audio and deal cases and prints
// expected vs actual, metrics, latency and a TP/FP/FN/TN summary. Exits 1 on any failure.
// Run: node scripts/runForensicsBenchmark.ts   (OFFLINE=1 skips the live lyrics.ovh probe)
// Lyrics below are original texts written for this suite: no third-party lyrics are reproduced.
import { jsPDF } from 'jspdf';
import {
  DEFAULT_WEIGHTS,
  DEMO_LYRICS,
  LYRICS_REFERENCES,
  compareLyrics,
  flagProbability,
  loadWeights,
  normalizeWords,
  saveWeights,
  updateWeights,
  type LyricsResult,
  type LyricsWeights,
} from '../src/utils/lyricsSimilarity.ts';
import { OSINT_TIMEOUT_MS, osintDorks, osintLookup } from '../src/services/lyricsOsint.ts';
import { ANALYSIS_SR, analyzeStem, nullResidualDb, prepareReference } from '../src/utils/sampleForensicsEngine.ts';
import { balanceSplits } from '../src/utils/dealMath.ts';
import { acceptOffer, counterOffer, createOffer, declineOffer, parseOffers, retainedAssets, type ModularCounterOffer, type NegotiationResult, type OfferRevisionSnapshot } from '../src/types/negotiation.ts';
import { annexAJson, writeClearanceAnnex, type SampleClearanceAnnex } from '../src/utils/clearanceAnnexPdf.ts';

type Row = { suite: string; name: string; expected: string; actual: string; metrics: string; ms: number; pass: boolean; positive?: boolean; predicted?: boolean };
const rows: Row[] = [];
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

async function run(suite: string, name: string, expected: string, fn: () => unknown | Promise<unknown>) {
  const t0 = performance.now();
  try {
    const r = (await fn()) as { actual: string; metrics?: string; pass: boolean; positive?: boolean; predicted?: boolean };
    rows.push({ suite, name, expected, metrics: r.metrics ?? '', actual: r.actual, pass: r.pass, positive: r.positive, predicted: r.predicted, ms: performance.now() - t0 });
  } catch (e) {
    rows.push({ suite, name, expected, actual: `CRASH: ${(e as Error).message}`, metrics: '', pass: false, ms: performance.now() - t0 });
  }
}

const finite = (o: unknown): boolean =>
  typeof o === 'number' ? Number.isFinite(o) : Array.isArray(o) ? o.every(finite) : o && typeof o === 'object' ? Object.values(o).every(finite) : o !== undefined;

// ================================ Suite 1 — lyrics forensics & OSINT ================================
const L = {
  roHuman:
    'Am coborât la metrou cu gândul la tine\nBiletul mototolit, ceasul o ia înainte\nMama zice că-s pierdut, eu zic că-s doar pe drum\nȘi-n căști se-aude Bucureștiul, gălăgie și fum\n\nNu-ți promit castele, n-am nici bani de taxi\nDar îți fac cafea la trei și-ți cânt până adormi',
  enHuman:
    "My landlord paints the hallway every second June\nThe colour never changes, it's a kind of tired moon\nI keep your postcard from Lisbon taped beside the sink\nIt says the weather's lovely and you're learning how to think\n\nWe could split a train ticket, we could split the difference\nI still owe you a sweater and a decent explanation",
  popRepeat: 'Hai, hai, hai, mai stai o noapte\nHai, hai, hai, mai stai o noapte\nNu pleca acum, mai stai, mai stai\nHai, hai, hai, mai stai o noapte',
  // Generic radio phrase ("ține-mă de mână") that also occurs in a catalogue reference: the classic false positive.
  popGeneric: 'Ține-mă de mână, hai să fugim din oraș\nVara asta-i a noastră, nu mai stăm la taifas\nȚine-mă de mână, pune muzica tare\nDansăm până dimineața pe nisipul de la mare',
  aiEn: 'Neon lights are shining bright tonight\nShadows dance beneath the pale moonlight\nEchoes in the night are calling me\nChasing dreams until my heart is free\nStars align above the endless sky\nBurning bright together we will fly',
  aiRo: 'Lumini de neon pe strada mea\nUmbrele dansează lângă ea\nEcouri în noapte mă chemau\nVisele zboară cum le visau\nStele aliniate peste noi\nInima în flăcări pentru doi',
  copyEn: DEMO_LYRICS['sub-001'],
  copyRo: 'Am plecat din Cluj cu două genți și-un vis\nPe autostradă noaptea totul pare permis\n\nȚine-mă de mână până se aprinde ziua\nȚine-mă de mână, nu-mi da drumul niciodată\nDansăm pe acoperiș până pleacă luna',
  paraEn: 'Coffee on the window and the radio is low\nI count the passing taxis like I have somewhere to go\n\nYou are the whisper in an empty hall\nYou are the whisper as the curtains fall',
  paraRo: 'Am lăsat lumina aprinsă pe hol\nTelefonul vibrează, dar ecranul e gol\n\nTu ești vântul care-mi bate în ușă\nEu sunt scânteia ce moare în cenușă',
};

const lyricCase = (name: string, text: string, expect: LyricsResult['verdict'][], positive: boolean, extra?: (r: LyricsResult) => boolean, weights?: LyricsWeights) =>
  run('1 Lyrics', name, expect.join('|'), () => {
    const r = compareLyrics(text, LYRICS_REFERENCES, weights);
    const ok = expect.includes(r.verdict) && finite({ ...r, reference: 0, matchedStanza: 0, message: 0, lines: r.lines.map((l) => l.score), ai: { ...r.ai, cliches: 0, humanReviewRequired: 0 } }) && (extra?.(r) ?? true);
    return {
      actual: r.verdict + (r.ai.humanReviewRequired ? ' +AI-review' : ''),
      metrics: `SW ${pct(r.sw)} lex ${pct(r.lex)} cad ${pct(r.cadence)} score ${pct(r.score)} | B ${r.ai.burstiness.toFixed(2)} cliché ${r.ai.cliches.length} ${r.reference ? `→ ${r.reference.id}#${r.matchedStanza}` : ''}`,
      pass: ok,
      positive,
      predicted: r.verdict === 'FLAGGED',
    };
  });

async function suite1() {
  await lyricCase('RO original (human)', L.roHuman, ['CLEARED'], false, (r) => !r.ai.humanReviewRequired);
  await lyricCase('EN original (human)', L.enHuman, ['CLEARED'], false, (r) => !r.ai.humanReviewRequired);
  await lyricCase('RO pop chorus, heavy repetition', L.popRepeat, ['CLEARED', 'ADVISORY'], false, (r) => !r.ai.humanReviewRequired);
  await lyricCase('RO pop, generic phrase in catalogue', L.popGeneric, ['CLEARED', 'ADVISORY'], false);
  await lyricCase('EN AI-generated (LLM clichés)', L.aiEn, ['ADVISORY', 'CLEARED'], false, (r) => r.ai.humanReviewRequired);
  await lyricCase('RO AI-generated (clișee LLM)', L.aiRo, ['ADVISORY', 'CLEARED'], false, (r) => r.ai.humanReviewRequired);
  await lyricCase('EN copied chorus (GR-L-204)', L.copyEn, ['FLAGGED'], true, (r) => r.reference?.id === 'GR-L-204' && r.sw >= 0.75 && r.lines.filter((l) => l.score >= 0.99).length >= 3);
  await lyricCase('RO refren copiat (GR-L-311)', L.copyRo, ['FLAGGED'], true, (r) => r.reference?.id === 'GR-L-311' && r.sw >= 0.75);
  await lyricCase('EN paraphrase, 31% swapped (TL-L-012)', L.paraEn, ['FLAGGED'], true, (r) => r.reference?.id === 'TL-L-012');
  await lyricCase('RO parafrază, 33% înlocuit (GR-L-312)', L.paraRo, ['FLAGGED'], true, (r) => r.reference?.id === 'GR-L-312');
  for (const [name, text] of [['empty ""', ''], ['1 word "da"', 'da'], ['emoji only', '🔥🔥 💔 ✨ !!! ???']] as const)
    await run('1 Lyrics', `edge: ${name}`, 'INVALID + message', () => {
      const r = compareLyrics(text, LYRICS_REFERENCES);
      return { actual: `${r.verdict}: ${r.message}`, pass: r.verdict === 'INVALID' && !!r.message && finite(r.score) };
    });
  await run('1 Lyrics', 'edge: 200-line song', 'no crash, < 2 s', () => {
    const text = Array.from({ length: 200 }, (_, i) => `${i % 8 === 7 ? '\n' : ''}Linia ${i} din cântecul lung cu ritm ${i % 5} și rimă ${['ploaie', 'oraș', 'noapte', 'mare'][i % 4]}`).join('\n');
    const t0 = performance.now();
    const r = compareLyrics(text, LYRICS_REFERENCES);
    const ms = performance.now() - t0;
    return { actual: `${r.verdict} in ${ms.toFixed(0)} ms, ${r.lines.length} lines`, pass: ms < 2000 && r.lines.length === 200 && finite(r.score) };
  });
  await run('1 Lyrics', 'edge: cedilla ş/ţ vs comma ș/ț', 'identical tokens & score', () => {
    const comma = L.copyRo;
    const cedilla = comma.replace(/ș/g, 'ş').replace(/ț/g, 'ţ').replace(/Ș/g, 'Ş').replace(/Ț/g, 'Ţ');
    const [a, b] = [compareLyrics(comma, LYRICS_REFERENCES), compareLyrics(cedilla, LYRICS_REFERENCES)];
    return { actual: `${pct(a.score)} vs ${pct(b.score)}`, pass: cedilla !== comma && normalizeWords(comma).join() === normalizeWords(cedilla).join() && a.score === b.score };
  });

  // OSINT
  await run('1 OSINT', 'dork links (genius / musixmatch / versuri.ro)', '4 encoded URLs with exact phrase', () => {
    const d = osintDorks(L.paraRo, 'Artist', 'Titlu');
    const decoded = d.map((x) => decodeURIComponent(new URL(x.url).searchParams.get('q') ?? ''));
    const ok = d.length === 4 && ['genius.com', 'musixmatch.com', 'versuri.ro'].every((s, i) => decoded[i].startsWith(`site:${s} "`)) && decoded.every((q) => L.paraRo.split('\n').some((line) => line && q.includes(`"${line}"`)));
    return { actual: decoded[0], pass: ok };
  });
  await run('1 OSINT', 'dorks on empty input', '[] no crash', () => ({ actual: JSON.stringify(osintDorks('', '', '')), pass: osintDorks('', '', '').length === 0 }));
  await run('1 OSINT', `hung endpoint → timeout ${OSINT_TIMEOUT_MS} ms`, 'offline, no throw', async () => {
    const hang: typeof fetch = (_u, init) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    const r = await osintLookup({ text: L.enHuman, artist: 'A', title: 'B' }, hang);
    return { actual: `${r.status} after ${r.ms} ms, ${r.dorks.length} dorks`, pass: r.status === 'offline' && r.ms >= OSINT_TIMEOUT_MS - 50 && r.ms < OSINT_TIMEOUT_MS + 1000 && r.dorks.length === 4 };
  });
  await run('1 OSINT', 'HTTP 500 / malformed JSON', 'offline, no throw', async () => {
    const r500 = await osintLookup({ text: 'x y z w', title: 'T' }, async () => new Response('err', { status: 500 }));
    const bad = await osintLookup({ text: 'x y z w', title: 'T' }, async () => new Response('{not json', { status: 200 }));
    const weird = await osintLookup({ text: 'x y z w', title: 'T' }, async () => new Response(JSON.stringify({ data: [{ title: null }, 7, { title: 'ok', link: 'javascript:alert(1)' }] }), { status: 200 }));
    return { actual: `${r500.status} / ${bad.status} / ${weird.status} ${weird.candidates.length} cand.`, pass: r500.status === 'offline' && bad.status === 'offline' && weird.candidates.length === 0 };
  });
  if (process.env.OFFLINE !== '1')
    await run('1 OSINT', 'live lyrics.ovh (Coldplay — Yellow)', 'online with candidates, or graceful offline', async () => {
      const r = await osintLookup({ text: 'I counted every window on the avenue tonight', artist: 'Coldplay', title: 'Yellow', fetchLyrics: true });
      const top = r.candidates[0];
      const ok = r.status === 'offline' ? r.dorks.length === 4 : !!top && top.confidence >= 0 && top.confidence <= 1 && /^https?:/.test(top.url);
      return { actual: `${r.status} ${r.ms} ms · ${r.candidates.length} cand.${top ? ` · top "${top.title}" ${pct(top.confidence)}` : ''} · lyrics align ${r.lyricsMatch === null ? '—' : pct(r.lyricsMatch)}`, pass: ok };
    });
}

// ================================ Suite 2 — adaptive calibration ================================
async function suite2() {
  const feats = (text: string, w: LyricsWeights) => {
    const r = compareLyrics(text, LYRICS_REFERENCES, w);
    return { sw: r.sw, lex: r.lex, cadence: r.cadence };
  };
  await run('2 Adaptive', '10 A&R decisions (5 approve pop FP, 5 confirm copied hook)', 'bounded, deterministic, FP↓, TP kept', () => {
    const replay = () => {
      let w = DEFAULT_WEIGHTS;
      for (let i = 0; i < 10; i++) w = i % 2 === 0 ? updateWeights(w, feats(L.popGeneric, w), false) : updateWeights(w, feats(L.copyRo, w), true);
      return w;
    };
    const w = replay();
    const fpBefore = flagProbability(DEFAULT_WEIGHTS, feats(L.popGeneric, DEFAULT_WEIGHTS));
    const fpAfter = flagProbability(w, feats(L.popGeneric, w));
    const tpAfter = flagProbability(w, feats(L.copyRo, w));
    const bounded = [w.sw, w.lex, w.cadence].every((v) => v >= 0.04 && v <= 0.9) && Math.abs(w.sw + w.lex + w.cadence - 1) < 1e-9 && w.threshold >= 0.45 && w.threshold <= 0.85;
    const deterministic = JSON.stringify(replay()) === JSON.stringify(w);
    const stillFlags = compareLyrics(L.copyRo, LYRICS_REFERENCES, w).verdict === 'FLAGGED' && compareLyrics(L.paraRo, LYRICS_REFERENCES, w).verdict === 'FLAGGED';
    return {
      actual: `P(flag|pop) ${pct(fpBefore)}→${pct(fpAfter)} · P(flag|copy) ${pct(tpAfter)}`,
      metrics: `w sw ${w.sw.toFixed(3)} lex ${w.lex.toFixed(3)} cad ${w.cadence.toFixed(3)} θ ${w.threshold.toFixed(3)}`,
      pass: finite(w) && bounded && deterministic && fpAfter < fpBefore && tpAfter > 0.5 && stillFlags,
    };
  });
  await run('2 Adaptive', '1,000 adversarial updates', 'no NaN / explosion', () => {
    let w = DEFAULT_WEIGHTS;
    for (let i = 0; i < 1000; i++) w = updateWeights(w, { sw: i % 3 ? 1 : 0, lex: Number.NaN, cadence: i % 2 }, i % 5 === 0);
    return { actual: JSON.stringify(Object.fromEntries(Object.entries(w).map(([k, v]) => [k, +v.toFixed(3)]))), pass: finite(w) && w.threshold >= 0.45 && w.threshold <= 0.85 };
  });
  await run('2 Adaptive', 'persist + corrupted storage', 'round-trip, corrupt → defaults', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const w = updateWeights(DEFAULT_WEIGHTS, { sw: 0.2, lex: 0.6, cadence: 0.7 }, false);
    saveWeights(w, store);
    const back = loadWeights(store);
    mem.set('cv_lyrics_weights', '{"sw":"x"');
    const corrupt = loadWeights(store);
    const throwing = loadWeights({ getItem: () => { throw new Error('SecurityError'); } });
    saveWeights(w, { setItem: () => { throw new Error('QuotaExceeded'); } });
    return { actual: 'ok', pass: JSON.stringify(back) === JSON.stringify(w) && corrupt === DEFAULT_WEIGHTS && throwing === DEFAULT_WEIGHTS };
  });
}

// ================================ Suite 3 — sample DSP ================================
const SR_GEN = 44100;
// Deterministic PRNG so the noise in the hi-hats is identical on every run.
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
/** Plucked harmonic notes (3 partials, exponential decay) at 44.1 kHz. */
function melody(notes: number[], noteSec: number, semis = 0, gain = 0.5) {
  const per = Math.round(noteSec * SR_GEN);
  const out = new Float32Array(per * notes.length);
  notes.forEach((m, i) => {
    const f = midiHz(m + semis);
    for (let n = 0; n < per; n++) {
      const t = n / SR_GEN;
      const env = Math.exp(-3 * t) * Math.min(1, n / 200);
      out[i * per + n] = gain * env * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.25 * Math.sin(6 * Math.PI * f * t));
    }
  });
  return out;
}
function drums(sec: number, bpm = 120, seed = 7) {
  const out = new Float32Array(Math.round(sec * SR_GEN));
  const beat = Math.round((60 / bpm) * SR_GEN);
  const noise = rng(seed);
  for (let b = 0; b * beat < out.length; b++) {
    for (let n = 0; n < 0.25 * SR_GEN && b * beat + n < out.length; n++) {
      const t = n / SR_GEN;
      out[b * beat + n] += 0.8 * Math.exp(-18 * t) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-30 * t)) * t); // kick
    }
    const off = b * beat + (beat >> 1);
    for (let n = 0; n < 0.05 * SR_GEN && off + n < out.length; n++) out[off + n] += 0.3 * Math.exp(-90 * (n / SR_GEN)) * noise(); // hat
  }
  return out;
}
const place = (len: number, parts: [Float32Array, number][]) => {
  const out = new Float32Array(Math.round(len * SR_GEN));
  for (const [x, at] of parts) {
    const o = Math.round(at * SR_GEN);
    for (let i = 0; i < x.length && o + i < out.length; i++) out[o + i] += x[i];
  }
  return out;
};
/** 44.1 → 22.05 kHz like the browser decode: 2-tap average (anti-alias) then keep every other sample. */
const toAnalysis = (x: Float32Array) => Float32Array.from({ length: x.length >> 1 }, (_, i) => 0.5 * (x[2 * i] + x[2 * i + 1]));

async function suite3() {
  const MOTIF = [64, 67, 71, 72, 74, 71, 67, 69]; // 8 notes × 0.5 s = 4 s
  const BACKING = [50, 53, 57, 52, 55, 59, 48, 52, 55, 60];
  const motifRef = prepareReference('REF-MOTIF', toAnalysis(melody(MOTIF, 0.5)));
  const backing = (sec: number) => melody(Array.from({ length: Math.ceil(sec / 0.6) }, (_, i) => BACKING[i % BACKING.length]), 0.6, 0, 0.25);
  const vocalCase = (name: string, semis: number, positive: boolean) =>
    run('3 DSP', name, positive ? `flag, t≈12.0 s, ${semis >= 0 ? '+' : ''}${semis} st, ≥75%` : 'clear, < 55%', () => {
      const stem = toAnalysis(place(30, [[backing(30), 0], ...(positive ? ([[melody(MOTIF, 0.5, semis), 12]] as [Float32Array, number][]) : [[melody([60, 62, 65, 69, 70, 65, 62, 57], 0.45, 0), 9] as [Float32Array, number]])]));
      const m = analyzeStem('Vocals', stem, [motifRef]);
      const pass = positive ? m.verdict === 'flag' && m.total >= 0.75 && Math.abs((m.startSec ?? -99) - 12) < 0.15 && m.semitones === semis : m.verdict === 'clear' && m.total < 0.55;
      return { actual: `${m.verdict} ${pct(m.total)} @${m.startSec?.toFixed(2) ?? '—'} s ${m.semitones >= 0 ? '+' : ''}${m.semitones} st`, metrics: `const ${pct(m.constellation)} chroma ${pct(m.chroma)}`, pass, positive, predicted: m.verdict === 'flag' };
    });
  await vocalCase('exact motif at 12.0 s in 30 s vocal', 0, true);
  await vocalCase('motif pitch-shifted +2 st', 2, true);
  await vocalCase('motif pitch-shifted −3 st', -3, true);
  await vocalCase('unrelated original melody', 0, false);
  await run('3 DSP', 'pitch sweep −6…+6 st (13 transpositions)', 'all flagged with exact semitones', () => {
    const got = Array.from({ length: 13 }, (_, i) => i - 6).map((st) => {
      const m = analyzeStem('Vocals', toAnalysis(place(20, [[backing(20), 0], [melody(MOTIF, 0.5, st), 6]])), [motifRef]);
      return { st, ok: m.verdict === 'flag' && m.semitones === st && Math.abs((m.startSec ?? -9) - 6) < 0.15 };
    });
    const miss = got.filter((g) => !g.ok).map((g) => g.st);
    return { actual: `${13 - miss.length}/13 detected${miss.length ? ` (missed ${miss.join(', ')})` : ''}`, pass: miss.length === 0 };
  });
  await run('3 DSP', '12 random unrelated melodies', '0 false flags', () => {
    const r = rng(42);
    let flags = 0;
    let worst = 0;
    for (let i = 0; i < 12; i++) {
      const notes = Array.from({ length: 10 }, () => 55 + Math.floor((r() + 1) * 10));
      const m = analyzeStem('Vocals', toAnalysis(place(15, [[backing(15), 0], [melody(notes, 0.4 + 0.05 * (i % 3)), 3]])), [motifRef]);
      if (m.verdict === 'flag') flags++;
      worst = Math.max(worst, m.total);
    }
    return { actual: `${flags} flags, worst ${pct(worst)}`, pass: flags === 0, positive: false, predicted: flags > 0 };
  });
  await run('3 DSP', 'generic 4/4 kick + hat on Drums', 'ADVISORY only, never flag', () => {
    const ref = prepareReference('REF-808', toAnalysis(drums(4)));
    const m = analyzeStem('Drums', toAnalysis(drums(20, 120, 7)), [ref]);
    return { actual: `${m.verdict} ${pct(m.total)}`, pass: m.verdict === 'advisory', positive: false, predicted: m.verdict === 'flag' };
  });
  await run('3 DSP', 'null test: 4 stems rebuild master / 1 fake stem', '< −18 dB / > −18 dB', () => {
    const st = [drums(10), backing(10), place(10, [[melody(MOTIF, 0.5), 2]]), melody([40, 43, 45, 47], 2.5, 0, 0.2)].map(toAnalysis);
    const master = st[0].map((_, i) => st.reduce((s, x) => s + x[i], 0));
    const good = nullResidualDb(master, st);
    const fake = nullResidualDb(master, [st[0], st[1], toAnalysis(melody([70, 72, 74, 76, 77], 2, 0)), st[3]]);
    const empty = nullResidualDb(new Float32Array(0), []);
    return { actual: `${good.toFixed(1)} dB / ${fake.toFixed(1)} dB`, pass: good < -18 && fake > -18 && Number.isFinite(empty) };
  });
  await run('3 DSP', 'edge: empty / silent buffers', 'no NaN', () => {
    const m = analyzeStem('Vocals', new Float32Array(0), [prepareReference('Z', new Float32Array(100))]);
    return { actual: `${m.verdict} ${m.total}`, pass: finite(m.total) && m.verdict === 'clear' };
  });
  void ANALYSIS_SR;
}

// ================================ Suite 4 — counter-offer → escrow ================================
async function suite4() {
  await run('4 Escrow', 'Vocals + Lyrics €650 (Label) → Artist counters €1,000 → Label accepts', 'one round, closed, 100.0% split, manifest/PDF complete', () => {
    const T = '2026-01-01T00:00:00.000Z';
    const header = { pitchId: 'sub-001', trackTitle: 'Night Drive', trackBpm: 120, fromLabelName: 'Northbeam Records', fromLabelEntity: 'SRL', toArtistName: 'Andrei Pop', toArtistEntity: 'PFA', originalFullPriceEur: 1500 };
    const rev = (authorRole: 'LABEL' | 'ARTIST', amountEur: number, over: Partial<OfferRevisionSnapshot> = {}): OfferRevisionSnapshot => ({
      authorRole, authorName: authorRole === 'LABEL' ? header.fromLabelName : header.toArtistName, amountEur,
      selectedAssets: { drums: false, bass: false, vocals: true, synth: false, lyrics: true }, rightsRegime: 'EXCLUSIVE_PARTIAL_BUYOUT',
      splits: { leadCreator: 50, coProducer: 20, label: 30 }, note: '', timestamp: T, ...over,
    });
    let n: ModularCounterOffer;
    const step = (r: NegotiationResult) => {
      if (!r.ok) throw new Error(r.error);
      n = r.next;
    };
    step(createOffer([], header, rev('LABEL', 650), 'offer-1'));
    const dup = createOffer([n!], header, rev('LABEL', 700), 'offer-2'); // one live negotiation per pitch
    const labelOwn = acceptOffer(n!, 'LABEL', T); // the label cannot accept its own offer
    step(counterOffer(n!, rev('ARTIST', 1000))); // role switched Label → Artist: one structured counter
    const second = counterOffer(n!, rev('ARTIST', 900));
    const artistOwn = acceptOffer(n!, 'ARTIST', T);
    step(acceptOffer(n!, 'LABEL', T)); // back to Label: accepts the counter into escrow
    const after = declineOffer(n!, 'ARTIST', T);
    const reopen = createOffer([n!], header, rev('LABEL', 700), 'offer-3'); // accepted deal stays the only live one
    const fresh = createOffer([], header, rev('LABEL', 650), 'x');
    const declined = fresh.ok ? declineOffer(fresh.next, 'ARTIST', T) : fresh;
    const afterDecline = declined.ok && createOffer([declined.next], header, rev('LABEL', 800), 'offer-4').ok;
    const bad = [
      createOffer([], header, rev('LABEL', 5, { selectedAssets: { drums: false, bass: false, vocals: false, synth: false, lyrics: false } }), 'b1'),
      createOffer([], header, rev('LABEL', Number.NaN), 'b2'),
      createOffer([], header, rev('LABEL', 500, { splits: { leadCreator: 50, coProducer: 20, label: 20 } }), 'b3'),
      createOffer([], header, rev('ARTIST', 500), 'b4'),
    ];
    const restored = parseOffers(JSON.parse(JSON.stringify([n!, { id: 'junk' }, null, 7])));
    const gap = { gapEur: 1000 - 650, gapPct: ((1000 - 650) / 1000) * 100 };
    const ok1 = n!.status === 'ACCEPTED_INTO_ESCROW' && n!.history.length === 2 && retainedAssets(n!.currentOffer.selectedAssets).join(',') === 'drums,bass,synth' && restored.length === 1 && restored[0].status === 'ACCEPTED_INTO_ESCROW';

    const splits = balanceSplits(47.5, 20, 30)!;
    const total = Math.round((splits.creator + splits.coProducer + splits.label) * 10) / 10;
    const gross = n!.currentOffer.amountEur;
    const net = gross * 0.94;
    const annex: SampleClearanceAnnex = {
      auditedAt: new Date(0).toISOString(), status: 'Clear', score: 100, nullDb: -76.1, declaration: 'original', masterSha: 'a'.repeat(64),
      stems: [{ kind: 'Vocals', sha256: 'b'.repeat(64), verdict: 'clear', similarity: 41, semitones: 0, reference: null }],
      license: null, warranty: 'Warranty', taxClause: 'PFA', audit: [],
    };
    const manifest = { gross, net, splits, annexA: annexAJson(annex), fallback: annexAJson(undefined) };
    const hasUndefined = JSON.stringify(manifest, (_k, v) => (v === undefined ? '__UNDEF__' : v)).includes('__UNDEF__');
    const pdf = writeClearanceAnnex(new jsPDF(), annex, 'Night Drive · Andrei Pop · PFA').output();
    const ok =
      gross === 1000 && ok1 && !dup.ok && !labelOwn.ok && !second.ok && !artistOwn.ok && !after.ok && !reopen.ok && afterDecline && bad.every((r) => !r.ok) && Math.round(gap.gapEur) === 350 && total === 100 &&
      !hasUndefined && /ANEXA A/.test(pdf) && !/undefined|NaN/.test(pdf) && balanceSplits(0, 0, 0) === null && balanceSplits(Number.NaN, 1, 1) === null;
    return { actual: `agreed €${gross} · gap €${gap.gapEur} (${gap.gapPct.toFixed(1)}%) · splits ${splits.creator}/${splits.coProducer}/${splits.label} = ${total}%`, metrics: `net €${net.toFixed(2)} · pdf ${pdf.length} B`, pass: ok };
  });
}

await suite1();
await suite2();
await suite3();
await suite4();

const w = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
console.log(`\n${w('SUITE', 11)} ${w('CASE', 46)} ${w('EXPECTED', 30)} ${w('ACTUAL', 44)} ${'MS'.padStart(7)}  OK  METRICS`);
for (const r of rows) console.log(`${w(r.suite, 11)} ${w(r.name, 46)} ${w(r.expected, 30)} ${w(r.actual, 44)} ${r.ms.toFixed(1).padStart(7)}  ${r.pass ? '✔ ' : '✘ '}  ${r.metrics}`);
const scored = rows.filter((r) => r.positive !== undefined);
const c = { TP: 0, FP: 0, FN: 0, TN: 0 };
for (const r of scored) c[r.positive ? (r.predicted ? 'TP' : 'FN') : r.predicted ? 'FP' : 'TN']++;
const crashes = rows.filter((r) => r.actual.startsWith('CRASH')).length;
const failed = rows.filter((r) => !r.pass);
console.log(`\nDetection (lyrics + DSP, flag = positive): TP ${c.TP} · FP ${c.FP} · FN ${c.FN} · TN ${c.TN} · crashes ${crashes}`);
console.log(`Passed ${rows.length - failed.length}/${rows.length}${failed.length ? ` — FAILED: ${failed.map((f) => f.name).join('; ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
