import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Radar, Search } from 'lucide-react';
import type { PitchSubmission } from '../types';
import { useLang } from '../i18n';
import SampleForensicsPanel, { useForensicStrings, type AuditEntry, type ForensicRecord } from './SampleForensicsPanel';
import { bandStemFiles, stemFilesFor } from './AudioEngineAndTracer';
import { AI_DETECTOR, CLOUD_ADAPTERS, KNOWN_LICENSORS, LOCAL_REFERENCES } from '../services/externalRecognitionAdapter';
import { LYRICS_REFERENCES, NO_LYRICS, compareLyrics, loadWeights, saveWeights, sharedSpans, updateWeights, type LyricsResult } from '../utils/lyricsSimilarity';
import { osintLookup, type OsintReport } from '../services/lyricsOsint';
import { SHOWCASE_ID, SHOWCASE_LYRICS } from '../utils/showcaseCase';
import { analyzeVocalPresence, type VocalPresence } from '../utils/vocalPresence';
import { checkBackend, formatCatalogSummary, scanCatalog, type BackendHealth, type CatalogScanOutcome } from './ProofLab/catalogscan';
import type { StemKind } from '../utils/sampleForensicsEngine';

const KINDS: StemKind[] = ['Drums', 'Bass', 'Vocals', 'Synth'];
const CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E] p-5';
const BTN = 'rounded-lg border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white disabled:cursor-not-allowed disabled:opacity-40';
const COBALT = 'rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40';
const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs transition-colors ${on ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200' : 'border-white/10 text-zinc-400 hover:text-zinc-200'}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const search = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

type Kind = 'Audio Match' | 'Lyrics Match' | 'AI Clone' | 'OSINT';
type WebSource = { url: string | null; title: string; section: string; score: number | null; kind: Kind };

const L = {
  ro: {
    sub: 'Cele 3 instrumente de detecție, pe aceeași piesă: sample-uri audio, versuri și surse online.',
    track: 'Piesă activă',
    runAll: 'Run Full IP & Plagiarism Scan',
    t1: 'Tool 1 — Detectarea de sample-uri (Audio & Stem Forensics)',
    t2: 'Tool 2 — Detectarea de versuri (motorul matematic)',
    t3: 'Tool 3 — Verificare pe net & surse returnate',
    all: 'Toată piesa',
    noScan: 'Rulează scanarea forensică de mai jos pentru metricile per stem.',
    proof: 'Dovadă licență',
    proofNone: 'Fără certificat încărcat',
    proofOk: 'Certificat valid',
    proofBad: 'Certificat cu probleme',
    unknownLicensor: 'Licențiator necunoscut',
    lyrics: 'Versuri (strofe separate prin rând gol)',
    check: 'Verifică versurile',
    base: (n: number) => `Bază de referință offline: ${n} texte`,
    closest: 'Cea mai apropiată referință',
    noRef: (p: string) => `Referință internă apropiată: Niciuna (${p} suprapunere lexicală în catalogul intern — folosește Tool 3 pentru căutare globală)`,
    toGlobal: 'Caută aceste versuri în baza globală (Tool 3 / LRCLIB) →',
    partial: 'Suprapunere lexicală parțială · Review recomandat',
    shared: 'Doar cuvintele comune cu referința (evidențiate):',
    aligned: 'Pasaje aliniate (sursă vs. text verificat):',
    src: 'Sursă',
    checked: 'Verificat',
    verify: 'Verificare externă:',
    lrclibOn: (n: number) => `LRCLIB (API public): ${n} piese cu versuri care se suprapun`,
    lrclibOff: 'LRCLIB indisponibil',
    score: 'Similaritate',
    stanza: (n: number) => `strofa ${n}`,
    empty: 'Lipește un text pentru verificare.',
    apiOff: 'External API: Neconfigurat',
    apiOn: 'External API: Configurat',
    envHint: 'Setează VITE_AI_DETECTOR_URL (și/sau VITE_AUDD_API_TOKEN) în .env, apoi repornește serverul Vite. ACRCloud rulează prin clearvault-backend.',
    lookup: 'Caută surse online',
    simulate: 'Simulate Web Source Lookup',
    demo: 'MOD DEMO · rezultate simulate din scanările locale, nu de pe internet',
    busy: 'Se caută…',
    noSources: 'Nicio sursă găsită.',
    failed: 'Serviciul extern nu a răspuns.',
    cols: ['Sursă', 'Titlu', 'Secțiune', 'Potrivire', 'Tip'],
    verdict: { CLEARED: 'CURAT', ADVISORY: 'ADVISORY', FLAGGED: 'FLAG · plagiat probabil', INVALID: 'TEXT INVALID' } as Record<string, string>,
    aiReview: (b: string, n: number) => `Stilometrie AI: burstiness ${b} · ${n} clișee LLM · necesită review uman`,
    aiOk: (b: string, n: number) => `Stilometrie AI: burstiness ${b} · ${n} clișee LLM`,
    approve: 'Approve & Clear Flag (fals pozitiv)',
    confirmQ: 'Confirm Quarantine (plagiat confirmat)',
    learned: (w: string) => `Ponderi recalibrate din deciziile A&R: ${w}`,
    osintOn: (ms: number) => `lyrics.ovh (API public): online · ${ms} ms`,
    osintOff: 'lyrics.ovh indisponibil: fallback pe corpusul local + link-uri OSINT',
    phrase: 'frază exactă',
    vocalBusy: 'Analiză DSP a vocii…',
    vocalInfo: (src: string, db: string, p: string) => `DSP voce: ${src === 'vocals_stem' ? 'stem Vocals' : 'Master (300–3400 Hz)'} · RMS ${db} dBFS · ${p} ferestre cu voce`,
    vocalError: 'Analiza DSP a vocii a eșuat (audio nedecodabil).',
    manual: 'Dacă piesa are totuși versuri, introdu-le manual mai jos.',
    direct: 'Sau încarcă direct un fișier audio',
    sends: (n: number) => `Se trimit: Master + ${n} stems`,
    scanCat: 'Scanează în ACRCloud',
    backendCheck: 'Backend: se verifică…',
    backendOn: (mock: boolean) => `Backend online · ${mock ? 'Mock' : 'Live'}`,
    backendOff: 'Backend offline',
  },
  en: {
    sub: 'All 3 detection tools on one track: audio samples, lyrics and online sources.',
    track: 'Active track',
    runAll: 'Run Full IP & Plagiarism Scan',
    t1: 'Tool 1 — Sample Detection (Audio & Stem Forensics)',
    t2: 'Tool 2 — Lyrics Detection (math engine)',
    t3: 'Tool 3 — Web Verification & Returned Sources',
    all: 'Whole track',
    noScan: 'Run the forensic scan below for per-stem metrics.',
    proof: 'License proof',
    proofNone: 'No certificate uploaded',
    proofOk: 'Valid certificate',
    proofBad: 'Certificate has problems',
    unknownLicensor: 'Unknown licensor',
    lyrics: 'Lyrics (blank line between stanzas)',
    check: 'Check lyrics',
    base: (n: number) => `Offline reference base: ${n} texts`,
    closest: 'Closest reference',
    noRef: (p: string) => `Closest internal reference: None (${p} lexical overlap in internal catalog — use Tool 3 for global lookup)`,
    toGlobal: 'Search these lyrics in global DB (Tool 3 / LRCLIB) →',
    partial: 'Partial lexical overlap · Review recommended',
    shared: 'Only the words shared with the reference (highlighted):',
    aligned: 'Aligned passages (source vs. checked text):',
    src: 'Source',
    checked: 'Checked',
    verify: 'External check:',
    lrclibOn: (n: number) => `LRCLIB (public API): ${n} tracks with overlapping lyrics`,
    lrclibOff: 'LRCLIB unavailable',
    score: 'Similarity',
    stanza: (n: number) => `stanza ${n}`,
    empty: 'Paste a text to check.',
    apiOff: 'External API: Not configured',
    apiOn: 'External API: Configured',
    envHint: 'Set VITE_AI_DETECTOR_URL (and/or VITE_AUDD_API_TOKEN) in .env, then restart the Vite server. ACRCloud runs through clearvault-backend.',
    lookup: 'Search online sources',
    simulate: 'Simulate Web Source Lookup',
    demo: 'DEMO MODE · results simulated from the local scans, not from the internet',
    busy: 'Searching…',
    noSources: 'No sources found.',
    failed: 'The external service did not answer.',
    cols: ['Source', 'Title', 'Section', 'Match', 'Type'],
    verdict: { CLEARED: 'CLEARED', ADVISORY: 'ADVISORY', FLAGGED: 'FLAGGED · likely plagiarism', INVALID: 'INVALID TEXT' } as Record<string, string>,
    aiReview: (b: string, n: number) => `AI stylometry: burstiness ${b} · ${n} LLM clichés · human review required`,
    aiOk: (b: string, n: number) => `AI stylometry: burstiness ${b} · ${n} LLM clichés`,
    approve: 'Approve & Clear Flag (false positive)',
    confirmQ: 'Confirm Quarantine (plagiarism confirmed)',
    learned: (w: string) => `Weights recalibrated from A&R decisions: ${w}`,
    osintOn: (ms: number) => `lyrics.ovh (public API): online · ${ms} ms`,
    osintOff: 'lyrics.ovh unavailable: falling back to the local corpus + OSINT links',
    phrase: 'exact phrase',
    vocalBusy: 'DSP vocal analysis…',
    vocalInfo: (src: string, db: string, p: string) => `Vocal DSP: ${src === 'vocals_stem' ? 'Vocals stem' : 'Master (300–3400 Hz)'} · RMS ${db} dBFS · ${p} windows with voice`,
    vocalError: 'The vocal DSP analysis failed (audio could not be decoded).',
    manual: 'If the track does have lyrics, enter them manually below.',
    direct: 'Or upload an audio file directly',
    sends: (n: number) => `Sending: Master + ${n} stems`,
    scanCat: 'Scan in ACRCloud',
    backendCheck: 'Backend: checking…',
    backendOn: (mock: boolean) => `Backend online · ${mock ? 'Mock' : 'Live'}`,
    backendOff: 'Backend offline',
  },
};

const EXTERNAL = CLOUD_ADAPTERS.some((a) => a.configured) || AI_DETECTOR.configured;

// Demo rows come only from what the local tools found, so the simulation never shows a match the scans did not.
function demoSources(track: PitchSubmission, record: ForensicRecord | undefined, lyrics: LyricsResult | null, stanza: (n: number) => string): WebSource[] {
  const rows: WebSource[] = [];
  for (const st of record?.stems ?? []) {
    const ref = LOCAL_REFERENCES.find((r) => r.id === st.match.referenceId);
    if (st.match.verdict === 'clear' || !ref) continue;
    const section = st.match.startSec === null ? st.kind : `${mmss(st.match.startSec)} – ${mmss(st.match.endSec ?? st.match.startSec)} · ${st.kind}`;
    rows.push({ url: search(`${ref.title} ${ref.licensor}`), title: `${ref.title} (${ref.licensor})`, section, score: st.match.total, kind: 'Audio Match' });
  }
  if (lyrics?.reference && lyrics.score >= 0.2) {
    const stanzas = [...new Set(lyrics.lines.filter((l) => l.score >= 0.5).map((l) => l.stanza))];
    rows.push({ url: search(`"${lyrics.reference.title}" lyrics`), title: `${lyrics.reference.title} — ${lyrics.reference.author}`, section: stanzas.map(stanza).join(', ') || '—', score: lyrics.score, kind: 'Lyrics Match' });
  }
  // A quarantine that no flagged sample explains is the AI-voice one; a detector verdict counts on its own.
  const sampleFlag = record?.stems.some((st) => st.match.verdict === 'flag');
  if ((track.isAiQuarantined && !sampleFlag) || (record?.ai?.aiProbability ?? 0) >= 0.5)
    rows.push({ url: null, title: `${track.title} · vocal stem`, section: 'Vocals', score: record?.ai?.aiProbability ?? null, kind: 'AI Clone' });
  return rows;
}

async function liveSources(track: PitchSubmission): Promise<WebSource[]> {
  const rows: WebSource[] = [];
  if (!track.audioUrl) return rows;
  const master = await (await fetch(track.audioUrl)).blob();
  for (const a of CLOUD_ADAPTERS.filter((c) => c.configured))
    for (const m of await a.recognize(master))
      rows.push({ url: search(`${m.title} ${m.artist}`), title: `${m.title} — ${m.artist} (${m.provider})`, section: m.offsetSec === null ? '—' : mmss(m.offsetSec), score: m.score === null ? null : m.score / 100, kind: 'Audio Match' });
  const vocals = stemFilesFor(track.audioUrl)?.Vocals;
  if (AI_DETECTOR.configured && vocals) {
    const ai = await AI_DETECTOR.detect(await (await fetch(vocals)).blob());
    rows.push({ url: null, title: `${AI_DETECTOR.label}${ai.c2paVerified === null ? '' : ai.c2paVerified ? ' · C2PA valid' : ' · no C2PA'}`, section: 'Vocals', score: ai.aiProbability, kind: 'AI Clone' });
  }
  return rows;
}

export default function PlagiarismForensicsLab({
  tracks,
  track,
  onSelect,
  record,
  audit,
  onResult,
  onDecide,
  onSendToEscrow,
}: {
  tracks: PitchSubmission[];
  track: PitchSubmission | null;
  onSelect: (id: string) => void;
  record?: ForensicRecord;
  audit: AuditEntry[];
  onResult: (rec: ForensicRecord) => void;
  onDecide?: (action: 'approve' | 'hold', reason: string) => void;
  onSendToEscrow: () => void;
}) {
  const { lang, t: tt } = useLang();
  const t = L[lang];
  const fs = useForensicStrings();
  const [runSignal, setRunSignal] = useState(0);
  const [stem, setStem] = useState<StemKind | null>(null);
  // Lyrics come only from the user (or the showcase's real, published lyrics once a voice is detected): never from titles or fixtures.
  const [text, setText] = useState('');
  const audioUrl = track?.audioUrl;
  const stemUrls = stemFilesFor(audioUrl);
  const [vocals, setVocals] = useState<VocalPresence | 'busy' | 'error' | null>(audioUrl ? 'busy' : null);
  const [catalog, setCatalog] = useState<CatalogScanOutcome | 'busy' | null>(null);
  const [consent, setConsent] = useState(false);
  const [direct, setDirect] = useState<File | null>(null);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    void checkBackend(ctl.signal).then((h) => ctl.signal.aborted || setHealth(h));
    return () => ctl.abort();
  }, []);
  const showcase = track?.id === SHOWCASE_ID;
  useEffect(() => {
    if (!audioUrl) return;
    let live = true;
    analyzeVocalPresence(audioUrl, stemUrls?.Vocals).then(
      (v) => {
        if (!live) return;
        setVocals(v);
        if (v.verdict === 'VOCALS' && showcase) setText((cur) => cur || SHOWCASE_LYRICS);
      },
      () => live && setVocals('error'),
    );
    return () => {
      live = false;
    };
  }, [audioUrl, stemUrls?.Vocals, showcase]);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [weights, setWeights] = useState(loadWeights);
  const [osint, setOsint] = useState<OsintReport | 'busy' | null>(null);
  const tool3 = useRef<HTMLElement>(null);
  const [lookup, setLookup] = useState<{ mode: 'demo' | 'live'; state: 'busy' | 'done' | 'error'; rows: WebSource[] } | null>(null);
  const demoRows = useMemo(() => (track ? demoSources(track, record, lyrics, t.stanza) : []), [track, record, lyrics, t]);

  if (!track) return null;
  // An artist's selected track may be outside their own list (opened from a label's catalogue): keep it selectable.
  const options = tracks.some((s) => s.id === track.id) ? tracks : [track, ...tracks];
  // No voice in the audio and nothing typed by hand: there are no lyrics, so nothing is compared.
  const noLyrics = typeof vocals === 'object' && vocals?.verdict === 'NO_VOCALS' && !text.trim();
  const checkLyrics = (w = weights) => setLyrics(text.trim() ? compareLyrics(text, LYRICS_REFERENCES, w) : null);
  // A&R decision on the lyric verdict = one calibration step of the blend weights (see updateWeights).
  const decideLyrics = (confirmed: boolean) => {
    if (!lyrics || lyrics.verdict === 'INVALID') return;
    const next = updateWeights(weights, lyrics, confirmed);
    setWeights(next);
    saveWeights(next);
    checkLyrics(next);
  };
  // Lyric-site lookups need lyrics: an instrumental (or an empty box) must not come back with lyrics.ovh "matches".
  const runOsint = async () => {
    if (!text.trim()) return;
    setOsint('busy');
    setOsint(await osintLookup({ text, artist: track.creatorName, title: track.title }));
  };
  // Tool 2 found nothing internally: hand the same text to Tool 3's global lyric lookup (LRCLIB + lyrics.ovh).
  const searchGlobal = () => {
    tool3.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    void runOsint();
  };
  const runLookup = async () => {
    setLookup({ mode: 'live', state: 'busy', rows: [] });
    try {
      setLookup({ mode: 'live', state: 'done', rows: await liveSources(track) });
    } catch {
      setLookup({ mode: 'live', state: 'error', rows: [] });
    }
  };
  // The artist's own files go to the backend scan: the master plus its 4 stem files (or, for a mix without stem files,
  // the 4-band split the deck plays), or one file dropped here.
  const asFile = async (url: string, name: string) => new File([await (await fetch(url)).blob()], name);
  const runCatalog = async () => {
    setCatalog('busy');
    try {
      const master = direct ?? (track.audioUrl ? await asFile(track.audioUrl, track.audioUrl.split('/').pop() || 'master.wav') : null);
      if (!master) throw new Error(fs.none);
      const stems = direct ? [] : stemUrls ? await Promise.all(Object.entries(stemUrls).map(([kind, url]) => asFile(url, kind))) : await bandStemFiles(master);
      setCatalog(await scanCatalog({ master, stems, consent }));
    } catch (e) {
      setCatalog({ state: 'unavailable', code: 'error', message: e instanceof Error ? e.message : String(e), errors: [] });
    }
    void checkBackend().then(setHealth);
  };
  const runAll = () => {
    setRunSignal((n) => n + 1);
    if (text.trim()) {
      checkLyrics();
      void runOsint();
    }
    if (EXTERNAL) void runLookup();
    else setLookup({ mode: 'demo', state: 'done', rows: [] });
    if (consent) void runCatalog();
  };
  const catalogRows: WebSource[] =
    catalog && catalog !== 'busy' && 'result' in catalog
      ? catalog.result.matches.map((m) => {
          const name = [m.referenceTitle, m.referenceArtist].filter(Boolean).join(' — ') || m.referenceId;
          return {
            url: search(name),
            title: `${name} (ACRCloud${m.isSimulation ? ' · MOCK' : ''})`,
            section: m.segments.map((s) => `${mmss(s.uploadStartSec)} – ${mmss(s.uploadEndSec)}${s.stem ? ` · ${s.stem}` : ''}`).join(', ') || (m.matchedStem ?? '—'),
            score: m.confidence,
            kind: 'Audio Match' as const,
          };
        })
      : [];
  const osintRows: WebSource[] =
    osint && osint !== 'busy'
      ? [
          ...osint.candidates.map((c) => ({ url: c.url, title: `${c.title} — ${c.artist} (lyrics.ovh)`, section: '—', score: c.confidence, kind: 'OSINT' as const })),
          ...(osint.lrclib ?? []).map((m) => ({ url: m.url, title: `${m.title} — ${m.artist} (LRCLIB)`, section: m.stanza ? t.stanza(m.stanza) : '—', score: m.score, kind: 'Lyrics Match' as const })),
          ...osint.dorks.map((d) => ({ url: d.url, title: d.site === 'web' ? 'Web' : d.site, section: t.phrase, score: null, kind: 'OSINT' as const })),
        ]
      : [];
  const rows = [...catalogRows, ...(lookup?.mode === 'demo' ? demoRows : (lookup?.rows ?? [])), ...osintRows];
  const cert = record?.cert;
  const stems = (record?.stems ?? []).filter((s) => !stem || s.kind === stem);
  const tone = (v: number) => (v >= 0.5 ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : v >= 0.25 ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-transparent text-zinc-300');

  return (
    <div className="space-y-6 p-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#15171E] px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight text-white">
            <Radar className="size-5 text-blue-400" /> Plagiarism & IP Lab
          </h2>
          <p className="mt-0.5 text-sm text-zinc-400">{t.sub}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[11px] text-zinc-400">
            {t.track}
            <span className="relative mt-1 block">
            <AudioLines aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" />
            <select
              value={track.id}
              onChange={(e) => onSelect(e.target.value)}
              className="block w-full min-w-[17rem] appearance-none rounded-lg border border-white/[0.1] bg-[#0F1117] py-2 pr-9 pl-9 text-sm text-white focus:border-[#2563EB] focus:outline-none"
            >
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} · {s.creatorName}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-zinc-400" />
            </span>
          </label>
          <button type="button" onClick={runAll} className={COBALT}>
            {t.runAll}
          </button>
        </div>
      </section>

      <section aria-label={t.t1} className="space-y-4">
        <h3 className="text-base font-semibold text-white">{t.t1}</h3>
        <div>
          <div role="radiogroup" className="inline-flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-[#15171E] p-1">
            {[null, ...KINDS].map((k) => (
              <button key={k ?? 'all'} type="button" role="radio" aria-checked={stem === k} onClick={() => setStem(k)} className={pill(stem === k)}>
                {k ?? t.all}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-zinc-400">
            {t.proof}:{' '}
            {!cert ? (
              <span className="text-zinc-300">{t.proofNone}</span>
            ) : (
              <span className={cert.valid ? 'text-emerald-300' : 'text-rose-300'}>
                {cert.valid ? t.proofOk : t.proofBad} · {cert.licensor || '—'}
                {cert.licensor && !KNOWN_LICENSORS.some((l) => l.toLowerCase() === cert.licensor.trim().toLowerCase()) && ` · ${t.unknownLicensor}`}
              </span>
            )}{' '}
            <span className="text-zinc-500">({KNOWN_LICENSORS.join(', ')})</span>
          </p>
          {stems.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">{t.noScan}</p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {stems.map((st) => (
                <div key={st.kind} className="rounded-xl border border-white/[0.08] bg-[#121214] p-3 text-xs tabular-nums">
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white">{st.kind}</span>
                    <span className="rounded-full border border-white/10 px-2 py-0.5 text-zinc-300">{st.licensed ? fs.v.licensed : fs.v[st.match.verdict]}</span>
                  </p>
                  <p className="mt-1.5 text-zinc-200">{fs.harmonic(pct(st.match.chroma), st.match.semitones)}</p>
                  <p className="mt-1 text-zinc-400">
                    {fs.similarity} {pct(st.match.total)} · {st.match.referenceId && st.match.verdict !== 'clear' ? st.match.referenceId : fs.none}
                  </p>
                  {st.features && (
                    <p className="mt-1 text-zinc-400">
                      RMS {st.features.rmsDb.toFixed(1)} dBFS · Spectral Flux {st.features.flux.toFixed(3)} · ZCR {st.features.zcr.toFixed(3)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <SampleForensicsPanel key={`lab-${track.id}`} track={track} record={record} audit={audit} onResult={onResult} onDecide={onDecide} onSendToEscrow={onSendToEscrow} runSignal={runSignal} />
      </section>

      <section aria-label={t.t2} className={CARD}>
        <h3 className="text-sm font-semibold text-white">{t.t2}</h3>
        <p className="mt-0.5 text-[11px] text-zinc-500">{t.base(LYRICS_REFERENCES.length)} · Smith-Waterman · content-word TF cosine · phonetic cadence · AI stylometry (σ/μ)</p>
        <p role="status" className="mt-2 text-[11px] text-zinc-400 tabular-nums">
          {vocals === 'busy' ? t.vocalBusy : vocals === 'error' ? t.vocalError : vocals ? t.vocalInfo(vocals.source, vocals.rmsDb.toFixed(1), pct(vocals.vocalRatio)) : null}
        </p>
        {noLyrics && (
          <div role="status" className="mt-3 rounded-xl border border-white/[0.08] bg-[#121214] px-3 py-2">
            <p className="text-sm text-zinc-200">{NO_LYRICS[lang]}</p>
            <p className="mt-0.5 text-[11px] text-zinc-500">{t.manual}</p>
          </div>
        )}
        <label className="mt-3 block text-[11px] text-zinc-400">
          {t.lyrics}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            className="mt-1 block w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 font-mono text-xs text-white focus:border-[#2563EB] focus:outline-none"
          />
        </label>
        <button type="button" onClick={() => checkLyrics()} disabled={!text.trim()} className={`mt-3 ${COBALT}`}>
          {t.check}
        </button>
        {!text.trim() && !noLyrics && <p className="mt-2 text-xs text-zinc-500">{t.empty}</p>}
        {lyrics && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-2 text-xs tabular-nums">
              <span className={`rounded-full border px-3 py-1 font-semibold ${lyrics.verdict === 'FLAGGED' ? tone(1) : lyrics.verdict === 'ADVISORY' ? tone(0.3) : 'border-emerald-500/30 text-emerald-300'}`}>
                {t.verdict[lyrics.verdict]}
              </span>
              {lyrics.verdict !== 'INVALID' && (
                <>
                  <span className={`rounded-full border px-3 py-1 font-semibold ${tone(lyrics.score)}`}>
                    {t.score} {pct(lyrics.score)}
                  </span>
                  <span className="rounded-full border border-white/10 px-3 py-1 text-zinc-300">Smith-Waterman {pct(lyrics.sw)}</span>
                  <span className="rounded-full border border-white/10 px-3 py-1 text-zinc-300">Cosine TF {pct(lyrics.lex)}</span>
                  <span className="rounded-full border border-white/10 px-3 py-1 text-zinc-300">Cadence {pct(lyrics.cadence)}</span>
                  <span className="rounded-full border border-white/10 px-3 py-1 text-zinc-300">Jaccard {pct(lyrics.jaccard)}</span>
                </>
              )}
            </div>
            {lyrics.message && <p role="alert" className="text-xs text-amber-300">{lyrics.message}</p>}
            {lyrics.verdict !== 'INVALID' && (
              <p className={`text-xs tabular-nums ${lyrics.ai.humanReviewRequired ? 'text-amber-300' : 'text-zinc-400'}`}>
                {(lyrics.ai.humanReviewRequired ? t.aiReview : t.aiOk)(lyrics.ai.burstiness.toFixed(2), lyrics.ai.cliches.length)}
                {lyrics.ai.cliches.length > 0 && <span className="text-zinc-500"> ({lyrics.ai.cliches.join(', ')})</span>}
              </p>
            )}
            {onDecide && lyrics.verdict !== 'INVALID' && lyrics.verdict !== 'CLEARED' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => decideLyrics(false)} className={`${BTN} border-emerald-500/30 text-emerald-300`}>
                  {t.approve}
                </button>
                <button type="button" onClick={() => decideLyrics(true)} className={`${BTN} border-rose-500/30 text-rose-300`}>
                  {t.confirmQ}
                </button>
              </div>
            )}
            <p className="text-[11px] text-zinc-500 tabular-nums">{t.learned(`SW ${weights.sw.toFixed(2)} · TF ${weights.lex.toFixed(2)} · cadence ${weights.cadence.toFixed(2)} · θ ${weights.threshold.toFixed(2)}`)}</p>
            {lyrics.verdict !== 'INVALID' && !lyrics.reference && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-zinc-300 tabular-nums">{t.noRef(pct(lyrics.lexical))}</p>
                <button type="button" onClick={searchGlobal} className="rounded-full border border-white/[0.08] px-3 py-1 text-xs text-zinc-200 transition-colors hover:border-[#2563EB] hover:text-white">
                  {t.toGlobal}
                </button>
              </div>
            )}
            {lyrics.reference && (
              <>
                <p className="text-xs text-zinc-400">
                  {t.closest}: <span className="text-zinc-200">{`${lyrics.reference.title} — ${lyrics.reference.author} (${lyrics.reference.id})`}</span>
                  {lyrics.tier === 'partial' && <span className="ml-2 rounded-full border border-amber-500/30 px-2 py-0.5 text-[11px] text-amber-300">{t.partial}</span>}
                </p>
                {lyrics.tier === 'partial' ? (
                  <>
                    <p className="text-[11px] text-zinc-500">{t.shared}</p>
                    <ol className="space-y-1">
                      {lyrics.lines
                        .map((l) => ({ l, spans: sharedSpans(l.line, lyrics.reference?.text ?? '') }))
                        .filter(({ spans }) => spans.some((x) => x.hit))
                        .map(({ l, spans }, i) => (
                          <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-500">
                            <span className="break-words">
                              {spans.map((x, j) => (x.hit ? <mark key={j} className="rounded bg-[#2563EB]/25 px-0.5 text-blue-100">{x.text}</mark> : x.text))}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums">{t.stanza(l.stanza)}</span>
                          </li>
                        ))}
                    </ol>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] text-zinc-500">{t.aligned}</p>
                    <ol className="space-y-1.5">
                      {lyrics.lines
                        .filter((l) => l.refLine && l.score >= 0.5)
                        .map((l, i) => (
                          <li key={i} className={`rounded-lg border px-2.5 py-1.5 text-xs ${tone(l.score)}`}>
                            <p className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="break-words">
                                <span className="text-zinc-500">{t.src}: </span>
                                {l.refLine}
                              </span>
                              <span className="shrink-0 text-[11px] text-zinc-400 tabular-nums">
                                {t.stanza(l.stanza)} · {pct(l.score)}
                              </span>
                            </p>
                            <p className="mt-0.5 break-words">
                              <span className="text-zinc-500">{t.checked}: </span>
                              {sharedSpans(l.line, l.refLine ?? '').map((x, j) => (x.hit ? <mark key={j} className="rounded bg-rose-500/25 px-0.5 text-rose-100">{x.text}</mark> : x.text))}
                            </p>
                          </li>
                        ))}
                    </ol>
                    <p className="text-[11px] text-zinc-500">
                      {t.verify}{' '}
                      <a href={`https://genius.com/search?q=${encodeURIComponent(`${lyrics.reference.title} ${lyrics.reference.author}`)}`} target="_blank" rel="noreferrer noopener" className="text-blue-300 hover:text-blue-200">
                        Genius
                      </a>{' '}
                      ·{' '}
                      <a href={`https://lrclib.net/api/search?q=${encodeURIComponent(lyrics.reference.title)}`} target="_blank" rel="noreferrer noopener" className="text-blue-300 hover:text-blue-200">
                        LRCLIB
                      </a>
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </section>

      <section ref={tool3} aria-label={t.t3} className={`${CARD} scroll-mt-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">{t.t3}</h3>
          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] ${EXTERNAL ? 'border-emerald-500/25 text-emerald-300' : 'border-amber-500/25 text-amber-300'}`}>
            {EXTERNAL ? t.apiOn : t.apiOff}
          </span>
        </div>
        {!EXTERNAL && <p className="mt-1 text-[11px] text-zinc-500">{t.envHint}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {EXTERNAL ? (
            <button type="button" onClick={() => void (runLookup(), runOsint())} disabled={lookup?.state === 'busy'} className={`inline-flex items-center gap-1.5 ${COBALT}`}>
              <Search className="size-3.5" /> {lookup?.state === 'busy' ? t.busy : t.lookup}
            </button>
          ) : (
            <button type="button" onClick={() => (setLookup({ mode: 'demo', state: 'done', rows: [] }), void runOsint())} className={`inline-flex items-center gap-1.5 ${COBALT}`}>
              <Search className="size-3.5" /> {t.simulate}
            </button>
          )}
        </div>
        <div className="mt-3 space-y-2 rounded-xl border border-white/[0.08] bg-[#121214] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-white">{tt.plCatalogRow}</p>
            <span
              role="status"
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] tabular-nums ${
                !health ? 'border-white/[0.08] text-zinc-400' : health.online ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/25 bg-rose-500/10 text-rose-300'
              }`}
            >
              {!health ? t.backendCheck : health.online ? t.backendOn(health.mockMode) : t.backendOff}
            </span>
          </div>
          <label className="flex items-start gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 accent-[#2563EB]" />
            {tt.plCatalogConsent}
          </label>
          <label className="block text-[11px] text-zinc-400">
            {t.direct}
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => setDirect(e.target.files?.[0] ?? null)}
              className="mt-1 block w-full text-xs text-zinc-300 file:mr-3 file:rounded-full file:border file:border-white/15 file:bg-transparent file:px-3 file:py-1 file:text-xs file:text-zinc-200"
            />
          </label>
          <p className="text-[11px] text-zinc-500 tabular-nums">{direct ? direct.name : t.sends(stemUrls ? Object.keys(stemUrls).length : track.audioUrl ? 4 : 0)}</p>
          <button type="button" onClick={() => void runCatalog()} disabled={catalog === 'busy' || (!direct && !track.audioUrl)} className={`inline-flex items-center gap-1.5 ${BTN}`}>
            <Search className="size-3.5" /> {catalog === 'busy' ? t.busy : t.scanCat}
          </button>
          {catalog && catalog !== 'busy' && <p role="status" className="text-xs text-zinc-300 tabular-nums">{formatCatalogSummary(catalog, lang)}</p>}
        </div>
        {lookup?.mode === 'demo' && <p className="mt-3 rounded-full border border-amber-500/25 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-200">{t.demo}</p>}
        {lookup?.state === 'error' && <p className="mt-3 text-xs text-rose-300">{t.failed}</p>}
        {osint && <p className="mt-2 text-[11px] text-zinc-400 tabular-nums">{osint === 'busy' ? t.busy : osint.status === 'online' ? t.osintOn(osint.ms) : t.osintOff}</p>}
        {osint && osint !== 'busy' && <p role="status" className="mt-1 text-[11px] text-zinc-400 tabular-nums">{osint.lrclib ? t.lrclibOn(osint.lrclib.length) : t.lrclibOff}</p>}
        {(lookup?.state === 'done' || catalogRows.length > 0 || (osint && osint !== 'busy')) &&
          (rows.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">{t.noSources}</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-zinc-500">
                  <tr>
                    {t.cols.map((c) => (
                      <th key={c} className="px-2 py-1.5 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {rows.map((r, i) => (
                    <tr key={i} className="align-top">
                      <td className="px-2 py-2">
                        {r.url ? (
                          <a href={r.url} target="_blank" rel="noreferrer noopener" className="break-all text-blue-300 hover:text-blue-200">
                            {r.url}
                          </a>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2 break-words text-zinc-200">{r.title}</td>
                      <td className="px-2 py-2 text-zinc-300 tabular-nums">{r.section}</td>
                      <td className="px-2 py-2 font-semibold text-white tabular-nums">{r.score === null ? '—' : pct(r.score)}</td>
                      <td className="px-2 py-2">
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] whitespace-nowrap ${r.kind === 'AI Clone' ? 'border-rose-500/30 text-rose-300' : r.kind === 'Lyrics Match' ? 'border-amber-500/30 text-amber-300' : r.kind === 'OSINT' ? 'border-white/15 text-zinc-300' : 'border-blue-500/30 text-blue-300'}`}>
                          {r.kind}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </section>
    </div>
  );
}
