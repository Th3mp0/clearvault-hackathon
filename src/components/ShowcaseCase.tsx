import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { PitchSubmission } from '../types';
import { useLang } from '../i18n';
import { transport } from './AudioEngineAndTracer';
import { ANALYSIS_SR, FLAG_AT, analyzeStem, monoSum, prepareReference } from '../utils/sampleForensicsEngine';
import { segmentMatches, type SegmentReport } from '../utils/melodicSegments';
import { compareLyrics, type LyricsResult } from '../utils/lyricsSimilarity';
import {
  SHOWCASE_AUDIO,
  SHOWCASE_ID,
  SHOWCASE_LYRICS,
  SHOWCASE_PAYLOAD,
  SHOWCASE_REF,
  SHOWCASE_REF_AUDIO,
  SHOWCASE_YOUTUBE,
  glossToEnglish,
} from '../utils/showcaseCase';

const CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E] px-5 py-4';
const BTN = 'inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-40';
const COBALT = 'rounded-full bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40';
const INPUT = 'mt-1.5 w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none';
const PILL = 'rounded-full border border-white/15 px-2.5 py-0.5 text-[11px] text-zinc-300 tabular-nums';
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// Calibrated on the demo set: unrelated song pairs top out near 55% contour similarity, so ≥ 70% is a real resemblance.
const CONTOUR_AT = 0.7;

type Segment = SegmentReport['top'][number] & { fingerprint: number };
type Analysis = { report: SegmentReport; segments: Segment[] };

const S = {
  ro: {
    title: 'Case Study: „Piele Albă vs. Ninao”',
    kicker: 'Studiu de caz',
    name: '„Piele Albă vs. Ninao”',
    sub: 'Piesa trimisă (Jador, RO) contra unui hit existent (Gims, FR): contur melodic pe segmente, amprentă de sample, versuri cross-lingual.',
    load: 'Load Case Study: „Piele Albă vs. Ninao”',
    loaded: 'Cazul e încărcat în catalog și în playerul de jos.',
    missing: 'Lipsesc MP3-urile din public/audio/showcase/ (vezi README.txt): playerul folosește un demo de rezervă, analiza e oprită.',
    payload: 'Payload trimis',
    artist: 'Artist / Entitate',
    ref: 'Referință (metadate)',
    daw: 'Proiect DAW declarat',
    decl: 'Declarație sample',
    stems: 'Stem-uri declarate',
    config: 'Custom Test Scenario Configurator',
    win: 'Lungime segment (s)',
    roLyrics: 'Versuri trimise (RO)',
    frLyrics: `Versuri referință (${SHOWCASE_REF.lang}): lipește-le aici, nu sunt incluse în aplicație (drepturi de autor)`,
    run: 'Rulează analiza cazului',
    running: 'Se compară cele două piese…',
    audio: 'Audio — segmente cu contur melodic asemănător',
    floor: (m: string, p: string, n: number) => `Zgomot de fond: mediana ${m}, p95 ${p} pe ${n} perechi de segmente`,
    contour: 'contur',
    shift: (n: number) => (n === 0 ? 'aceeași tonalitate' : `${n > 0 ? '+' : ''}${n} semitonuri`),
    fp: 'amprentă sample',
    partial: (n: number, fp: string) => `Asemănare melodică parțială în ${n} segment(e) · nicio porțiune audio copiată (amprentă max ${fp}) → review uman A&R, nu blocare automată.`,
    none: (fp: string) => `Niciun segment peste pragul de contur · amprentă max ${fp} → fără potrivire audio.`,
    lyrics: 'Versuri — comparație cross-lingual (RO → EN ← FR)',
    noRef: 'Lipește versurile referinței ca să rulezi comparația. Fără ele, singurul fapt sigur e că limbile diferă (RO vs FR).',
    gloss: 'Glosă EN a versurilor trimise',
    error: 'Fișierele audio nu au putut fi decodate.',
  },
  en: {
    title: 'Case Study: "Piele Albă vs. Ninao"',
    kicker: 'Case study',
    name: '"Piele Albă vs. Ninao"',
    sub: 'Submission (Jador, RO) against existing hit (Gims, FR): per-segment melodic contour, sample fingerprint, cross-lingual lyrics.',
    load: 'Load Case Study: "Piele Albă vs. Ninao"',
    loaded: 'The case is loaded into the catalog and the bottom player.',
    missing: 'The MP3s are missing from public/audio/showcase/ (see README.txt): the player uses a fallback demo and analysis is off.',
    payload: 'Submitted payload',
    artist: 'Artist / Entity',
    ref: 'Reference (metadata)',
    daw: 'Declared DAW project',
    decl: 'Sample declaration',
    stems: 'Declared stems',
    config: 'Custom Test Scenario Configurator',
    win: 'Segment length (s)',
    roLyrics: 'Submitted lyrics (RO)',
    frLyrics: `Reference lyrics (${SHOWCASE_REF.lang}): paste them here, they are not bundled (copyright)`,
    run: 'Run case analysis',
    running: 'Comparing the two tracks…',
    audio: 'Audio — segments with a similar melodic contour',
    floor: (m: string, p: string, n: number) => `Noise floor: median ${m}, p95 ${p} over ${n} segment pairs`,
    contour: 'contour',
    shift: (n: number) => (n === 0 ? 'same key' : `${n > 0 ? '+' : ''}${n} semitones`),
    fp: 'sample fingerprint',
    partial: (n: number, fp: string) => `Partial melodic resemblance in ${n} segment(s) · no audio copied (max fingerprint ${fp}) → human A&R review, no automatic block.`,
    none: (fp: string) => `No segment above the contour threshold · max fingerprint ${fp} → no audio match.`,
    lyrics: 'Lyrics — cross-lingual comparison (RO → EN ← FR)',
    noRef: 'Paste the reference lyrics to run the comparison. Without them the only sure fact is that the languages differ (RO vs FR).',
    gloss: 'EN gloss of the submitted lyrics',
    error: 'The audio files could not be decoded.',
  },
};

async function decodeMono(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await new OfflineAudioContext(1, 1, ANALYSIS_SR).decodeAudioData(await res.arrayBuffer());
  return monoSum(Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)));
}

export default function ShowcaseCase({ track, onLoad }: { track: PitchSubmission | null; onLoad: () => void }) {
  const { lang } = useLang();
  const s = S[lang];
  const loaded = track?.id === SHOWCASE_ID;
  const real = loaded && track.audioUrl === SHOWCASE_AUDIO;
  const [win, setWin] = useState(8);
  const [roText, setRoText] = useState(SHOWCASE_LYRICS);
  const [frText, setFrText] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [result, setResult] = useState<Analysis | null>(null);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const players = useRef<{ A?: HTMLAudioElement; B?: HTMLAudioElement; timer?: number }>({});

  const stop = () => {
    const p = players.current;
    window.clearTimeout(p.timer);
    p.A?.pause();
    p.B?.pause();
    setPlaying(null);
  };
  // A/B players die with the panel; the footer deck starting stops them (one audible source at a time).
  useEffect(() => {
    const p = players.current;
    const off = transport.subscribe(() => {
      if (transport.getSnapshot().playing) stop();
    });
    return () => {
      off();
      window.clearTimeout(p.timer);
      for (const a of [p.A, p.B]) {
        a?.pause();
        a?.removeAttribute('src');
        a?.load();
      }
    };
  }, []);

  // Plays `side` from `at` for one segment; `then` chains the other side right after (A → B).
  const play = (key: string, side: 'A' | 'B', at: number, then?: () => void) => {
    const p = players.current;
    if (playing === key && !then) return stop();
    stop();
    const deck = transport.getSnapshot();
    if (deck.playing && deck.trackId) transport.request(deck.trackId, { toggle: true });
    const el = (p[side] ??= new Audio(side === 'A' ? SHOWCASE_AUDIO : SHOWCASE_REF_AUDIO));
    el.currentTime = at;
    setPlaying(key);
    el.play().catch(() => setPlaying(null));
    p.timer = window.setTimeout(() => {
      el.pause();
      if (then) then();
      else setPlaying(null);
    }, win * 1000);
  };

  const run = async () => {
    setState('busy');
    setResult(null);
    await new Promise((r) => setTimeout(r, 30)); // let the busy state paint before the synchronous DSP
    try {
      const [a, b] = await Promise.all([decodeMono(SHOWCASE_AUDIO), decodeMono(SHOWCASE_REF_AUDIO)]);
      const report = segmentMatches(a, b, { winSec: win });
      const cut = (x: Float32Array, from: number, sec: number) => x.subarray(Math.max(0, Math.floor(from * ANALYSIS_SR)), Math.floor((from + sec) * ANALYSIS_SR));
      // Sample fingerprint of each segment: the reference window against the submission window ±2 s.
      const segments = report.top.map((m) => ({
        ...m,
        fingerprint: analyzeStem('Vocals', cut(a, m.aStart - 2, win + 4), [prepareReference('ref', cut(b, m.bStart, win))]).constellation,
      }));
      setResult({ report, segments });
      setState('idle');
    } catch {
      setState('error');
    }
    const ref = frText.trim();
    setLyrics(ref ? compareLyrics(glossToEnglish(roText, 'RO'), [{ id: 'REF', title: SHOWCASE_REF.title, author: SHOWCASE_REF.artist, text: glossToEnglish(ref, 'FR') }]) : null);
  };

  const hits = result?.segments.filter((m) => m.score >= CONTOUR_AT) ?? [];
  const maxFp = pct(Math.max(0, ...(result?.segments.map((m) => m.fingerprint) ?? [0])));

  return (
    <section aria-label={s.title} className={`${CARD} mx-6 mt-6 space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-medium tracking-wider text-zinc-400 uppercase">{s.kicker}</p>
          <h2 className="mt-0.5 text-lg font-semibold text-white">{s.name}</h2>
          <p className="mt-0.5 max-w-3xl text-sm text-zinc-400">{s.sub}</p>
        </div>
        <button type="button" className="shrink-0 rounded-lg border border-white/[0.12] bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:bg-white/[0.1]" onClick={onLoad}>
          {s.load}
        </button>
      </div>

      {loaded && (
        <>
          <p role="status" className={`text-sm ${real ? 'text-emerald-300' : 'text-amber-300'}`}>
            {real ? s.loaded : s.missing}
          </p>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-zinc-500">{s.artist}</dt>
              <dd className="text-zinc-200">Jador · PFA / Artist Independent</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">{s.ref}</dt>
              <dd>
                <a className="text-blue-300 underline-offset-2 hover:underline" href={SHOWCASE_YOUTUBE} target="_blank" rel="noreferrer">
                  {SHOWCASE_REF.artist} — {SHOWCASE_REF.title} · YouTube
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">{s.daw}</dt>
              <dd className="text-zinc-200">{SHOWCASE_PAYLOAD.daw}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">{s.decl}</dt>
              <dd className="text-zinc-200">{SHOWCASE_PAYLOAD.declaration}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-zinc-500">{s.stems} (4/4)</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {SHOWCASE_PAYLOAD.stems.map((f) => (
                  <span key={f} className={PILL}>
                    {f}
                  </span>
                ))}
              </dd>
            </div>
          </dl>

          <details className="rounded-xl border border-white/[0.08] bg-[#121214] p-4">
            <summary className="cursor-pointer text-sm font-medium text-zinc-200">{s.config}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-zinc-400 sm:col-span-2">
                {s.win}
                <input type="number" min={4} max={16} step={1} value={win} onChange={(e) => setWin(Math.min(16, Math.max(4, Number(e.target.value) || 8)))} className={`${INPUT} max-w-[8rem] tabular-nums`} />
              </label>
              <label className="text-xs text-zinc-400">
                {s.roLyrics}
                <textarea rows={6} value={roText} onChange={(e) => setRoText(e.target.value)} className={INPUT} />
              </label>
              <label className="text-xs text-zinc-400">
                {s.frLyrics}
                <textarea rows={6} value={frText} onChange={(e) => setFrText(e.target.value)} className={INPUT} />
              </label>
            </div>
          </details>

          <button type="button" className={COBALT} disabled={!real || state === 'busy'} onClick={() => void run()}>
            {state === 'busy' ? s.running : s.run}
          </button>
          {state === 'error' && (
            <p role="alert" className="text-sm text-red-300">
              {s.error}
            </p>
          )}

          {result && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">{s.audio}</h3>
              <p className="text-xs text-zinc-500 tabular-nums">{s.floor(pct(result.report.median), pct(result.report.p95), result.report.pairs)}</p>
              <ol className="space-y-2">
                {result.segments.map((m, i) => (
                  <li key={`${m.aStart}-${m.bStart}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#121214] px-3 py-2 text-sm">
                    <span className="font-medium text-zinc-200 tabular-nums">
                      #{i + 1} Jador {mmss(m.aStart)}–{mmss(m.aStart + m.seconds)} ↔ {SHOWCASE_REF.artist} {mmss(m.bStart)}–{mmss(m.bStart + m.seconds)}
                    </span>
                    <span className={`${PILL} ${m.score >= CONTOUR_AT ? 'border-amber-400/40 text-amber-200' : ''}`}>
                      {s.contour} {pct(m.score)}
                    </span>
                    <span className={PILL}>{s.shift(m.semitones)}</span>
                    <span className={`${PILL} ${m.fingerprint >= FLAG_AT ? 'border-red-400/40 text-red-200' : ''}`}>
                      {s.fp} {pct(m.fingerprint)}
                    </span>
                    <span className="ml-auto flex gap-1.5">
                      {(['A', 'B'] as const).map((side) => (
                        <button key={side} type="button" className={BTN} aria-pressed={playing === `${i}${side}`} onClick={() => play(`${i}${side}`, side, side === 'A' ? m.aStart : m.bStart)}>
                          {playing === `${i}${side}` ? <Pause className="size-3" aria-hidden="true" /> : <Play className="size-3" aria-hidden="true" />}
                          {side === 'A' ? `A · Jador ${mmss(m.aStart)}` : `B · ${SHOWCASE_REF.artist} ${mmss(m.bStart)}`}
                        </button>
                      ))}
                      <button type="button" className={BTN} aria-pressed={playing === `${i}AB`} onClick={() => play(`${i}AB`, 'A', m.aStart, () => play(`${i}AB`, 'B', m.bStart, () => setPlaying(null)))}>
                        <Play className="size-3" aria-hidden="true" />
                        A → B
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
              <p className={`text-sm ${hits.length ? 'text-amber-200' : 'text-emerald-300'}`}>{hits.length ? s.partial(hits.length, maxFp) : s.none(maxFp)}</p>
            </div>
          )}

          {result && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-white">{s.lyrics}</h3>
              {lyrics ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`${PILL} ${lyrics.verdict === 'FLAGGED' ? 'border-red-400/40 text-red-200' : lyrics.verdict === 'CLEARED' ? 'border-emerald-400/40 text-emerald-200' : ''}`}>{lyrics.verdict}</span>
                  <span className={PILL}>Smith-Waterman {pct(lyrics.sw)}</span>
                  <span className={PILL}>Cosine {pct(lyrics.lex)}</span>
                  <span className={PILL}>Cadence {pct(lyrics.cadence)}</span>
                  {lyrics.message && <span className="text-zinc-400">{lyrics.message}</span>}
                </div>
              ) : (
                <p className="text-sm text-zinc-400">{s.noRef}</p>
              )}
              <p className="text-xs text-zinc-500">{s.gloss}:</p>
              <pre className="whitespace-pre-wrap rounded-xl border border-white/[0.08] bg-[#121214] p-3 text-xs text-zinc-300">{glossToEnglish(roText, 'RO')}</pre>
            </div>
          )}
        </>
      )}
    </section>
  );
}
