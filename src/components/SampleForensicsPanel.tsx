import { useEffect, useRef, useState } from 'react';
import { Download, Eye, Pause, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { LicenseReceipt, PitchSubmission } from '../types';
import { useLang } from '../i18n';
import { stemFilesFor, transport } from './AudioEngineAndTracer';
import {
  ANALYSIS_SR,
  NULL_PASS_DB,
  analyzeStem,
  clearanceScore,
  frameFeatures,
  monoSum,
  nullResidualDb,
  peaks,
  prepareReference,
  type FrameFeatures,
  type StemKind,
  type StemMatch,
} from '../utils/sampleForensicsEngine';
import {
  AI_DETECTOR,
  CLOUD_ADAPTERS,
  LOCAL_REFERENCES,
  certificateCovers,
  checkCertificate,
  type AiDetection,
  type CertificateCheck,
  type CloudMatch,
  type LicenseCertificate,
} from '../services/externalRecognitionAdapter';

// features / ai are optional: records saved before they existed still load.
export type ForensicStem = { kind: StemKind; sha256: string; match: StemMatch; licensed: boolean; wave: number[]; duration: number; features?: FrameFeatures };
export type ForensicRecord = {
  at: number;
  declaration: 'original' | 'licensed';
  cert?: LicenseCertificate & CertificateCheck;
  masterSha: string;
  nullDb: number | null;
  stems: ForensicStem[];
  score: number;
  unlicensed: number;
  advisories: number;
  cloud: CloudMatch[];
  ai?: AiDetection;
};
export type AuditEntry = { reviewer: string; role: string; at: number; action: 'approve' | 'hold'; reason: string };

const KINDS: StemKind[] = ['Drums', 'Bass', 'Vocals', 'Synth'];
const WAVE_COLS = 120;
const CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E] p-5';
const BTN = 'rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-40';
const COBALT = 'rounded-full bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40';
const fmtT = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
// Drawn relative to the stem's own peak: stems sit well under full scale once the master is normalised.
const normalizedPeaks = (x: Float32Array) => {
  const p = peaks(x, WAVE_COLS);
  const top = Math.max(...p) || 1;
  return p.map((v) => Math.round((v / top) * 1000) / 1000);
};
const refOf = (id: string | null) => LOCAL_REFERENCES.find((r) => r.id === id);

const S = {
  ro: {
    title: 'Sample Forensics & Clearance Drepturi',
    sub: 'Amprentare tip Shazam, chroma invariant la pitch și null test pe stem-urile reale, înainte de deal.',
    providers: 'Surse de recunoaștere',
    local: 'Bibliotecă locală (offline)',
    notConfigured: 'neconfigurat',
    declaration: 'Declarație Sample & Copyright',
    original: '100% compoziție și înregistrare originală (zero sample-uri terțe)',
    licensed: 'Conține sample-uri / loop-uri licențiate',
    certTitle: 'Copia chitanței / certificatului atașat de Artist',
    declTitle: 'Declarația Artistului (primită odată cu piesa)',
    declReadOnly: 'Doar citire: declarația și chitanța le poate modifica doar Artistul, la trimiterea piesei.',
    badge: { original: '100% Original · Fără sample-uri declarate', licensed: 'Conține sample-uri declarate' },
    originalNote: 'Artistul a declarat această piesă 100% originală. Rulează scanarea forensică pentru a verifica dacă există sample-uri nedeclarate.',
    licensedNote: 'Artistul a declarat sample-uri licențiate și a atașat dovada de mai jos. Scanarea verifică dacă sample-ul detectat corespunde chitanței.',
    missingProof: 'Lipsă dovadă licență — Artistul a declarat sample-uri, dar nu a atașat copia certificatului/chitanței.',
    fileName: 'Nume fișier',
    issuer: 'Emitent',
    uploaded: 'Dată încărcare',
    viewReceipt: 'Vezi copia chitanței',
    downloadReceipt: 'Descarcă copia (.pdf / .json)',
    close: 'Închide',
    verdict: {
      original: 'CLEARED — Confirmat 100% Original (nicio discrepanță)',
      licensed: (id: string) => `CLEARED WITH LICENSE — Sample declarat & chitanță verificată (#${id})`,
      undeclared: 'FLAGGED — SAMPLE NEDECLARAT DETECTAT (Discrepanță față de declarația Artistului)',
      invalid: 'FLAGGED — Licență lipsă sau nevalidă pentru sample-ul detectat',
      noSample: 'CLEARED — Niciun sample detectat (declarația menționa sample-uri licențiate)',
    },
    pack: 'Pack / Sample',
    licenseId: 'ID licență',
    licensee: 'Licențiat',
    expires: 'Expiră',
    certOk: 'Certificat valid pentru acest cont',
    problem: {
      unreadable: 'PDF / imagine: câmpurile nu pot fi citite offline — necesită verificare manuală A&R',
      fields: 'Lipsesc licențiatorul sau ID-ul licenței',
      licensee: 'Licențiatul nu corespunde contului care trimite piesa',
      entity: 'Entitatea (SRL/PFA/PF) nu corespunde contului',
      expired: 'Licența a expirat',
      licensor: 'Licențiator necunoscut (acceptăm Splice Sounds, Tracklib, Loopcloud, Global Records)',
    } as Record<string, string>,
    run: 'Rulează scanarea forensică',
    running: 'Se analizează stem-urile…',
    ready: 'Pregătit pentru scanare · Baza locală încărcată',
    lastScan: (n: number) => `Ultima scanare: scor ${n}/100`,
    noStems: 'Piesa nu are cele 4 stem-uri ca fișiere separate; încarcă pachetul complet din „Încarcă demo”.',
    error: 'Fișierele audio nu au putut fi decodate.',
    score: 'Scor autorat uman & clearance',
    hashes: 'Amprente SHA-256',
    nullTest: 'Null test stem-uri vs master',
    nullPass: 'stem-urile reconstruiesc master-ul (export DAW real)',
    nullFail: 'stem-urile NU reconstruiesc master-ul',
    threshold: 'prag',
    breakdown: 'Analiză forensică per stem',
    similarity: 'Similaritate',
    shift: 'Pitch shift',
    window: 'Fereastră',
    source: 'Sursă potrivită',
    none: 'Nicio potrivire',
    v: { flag: 'FLAG · carantină', advisory: 'ADVISORY — suprapunere loop percuție (neblocant)', clear: 'Curat', licensed: 'Licențiat (certificat valid)' },
    undeclared: 'Sample nedeclarat',
    semis: (n: number) => (n === 0 ? 'fără transpunere' : `${n > 0 ? '+' : ''}${n} semitonuri`),
    harmonic: (p: string, n: number) => `${p} potrivire armonică · ${n === 0 ? 'fără transpunere' : `pitch shift detectat: ${n > 0 ? '+' : ''}${n} semitonuri`}`,
    features: 'Descriptori',
    ai: (p: number, c: boolean | null) => `Detector voce AI: ${p}% probabilitate clonă${c === null ? '' : c ? ' · C2PA valid' : ' · fără C2PA'}`,
    playA: 'A · Stem marcat',
    playB: 'B · Referință',
    ab: 'Ascultă stem marcat vs. referință',
    cloud: 'Potriviri cloud',
    status: { clean: '0 potriviri nelicențiate · Verificat', quarantine: 'În carantină — așteaptă review Producer/A&R', override: 'Clear prin override A&R (audit)' },
    decision: 'Decizie forensică Producer / A&R',
    approve: 'Aprobă & elimină flag-ul',
    hold: 'Păstrează în carantină / Cere certificat de licență',
    reasons: ['Înregistrare originală de studio verificată de producer', 'Licență Splice/Tracklib validă verificată', 'Aprobat pentru campania de sync'],
    note: 'Notă de audit (opțional)',
    confirm: 'Confirmă aprobarea',
    audit: 'Jurnal de audit (imutabil)',
    send: 'Trimite în Deal Escrow →',
    locked: 'Escrow blocat până la decizia A&R',
  },
  en: {
    title: 'Sample Forensics & Copyright Clearance',
    sub: 'Shazam-style fingerprinting, pitch-invariant chroma and a stem null test on the real stems, before the deal.',
    providers: 'Recognition sources',
    local: 'Local reference library (offline)',
    notConfigured: 'not configured',
    declaration: 'Sample & Copyright Declaration',
    original: '100% Original Composition & Recording (Zero 3rd-Party Samples)',
    licensed: 'Contains Licensed Samples / Loops',
    certTitle: 'Artist License Receipt / Certificate Copy',
    declTitle: 'Artist Declaration (Submitted with Track)',
    declReadOnly: 'Read-only: only the Artist can change the declaration and receipt, when submitting the track.',
    badge: { original: '100% Original · No 3rd-party samples declared', licensed: 'Contains Declared Licensed Samples' },
    originalNote: 'The artist declared this track 100% original. Run the forensic scan to verify there are no undeclared samples.',
    licensedNote: 'The artist declared licensed samples and attached the proof below. The scan checks that the detected sample matches the receipt.',
    missingProof: 'Missing license proof — Artist declared samples, but attached no certificate/receipt copy.',
    fileName: 'File name',
    issuer: 'Issuer',
    uploaded: 'Uploaded',
    viewReceipt: 'View Receipt Copy',
    downloadReceipt: 'Download Copy (.pdf / .json)',
    close: 'Close',
    verdict: {
      original: "CLEARED — Verified Clean · Matches Artist's 100% Original Declaration",
      licensed: (id: string) => `CLEARED WITH LICENSE — Sample Declared & Receipt Verified (#${id})`,
      undeclared: "FLAGGED — UNDECLARED SAMPLE DETECTED · Contradicts Artist's 100% Original Declaration",
      invalid: 'FLAGGED — Missing or invalid license for the detected sample',
      noSample: 'CLEARED — No sample detected (the declaration listed licensed samples)',
    },
    pack: 'Pack / Sample',
    licenseId: 'License ID',
    licensee: 'Licensee',
    expires: 'Expires',
    certOk: 'Certificate valid for this account',
    problem: {
      unreadable: 'PDF / image: fields cannot be read offline — needs manual A&R review',
      fields: 'Licensor or license ID missing',
      licensee: 'Licensee does not match the submitting account',
      entity: 'Entity (SRL/PFA/PF) does not match the account',
      expired: 'License expired',
      licensor: 'Unknown licensor (accepted: Splice Sounds, Tracklib, Loopcloud, Global Records)',
    } as Record<string, string>,
    run: 'Run forensic scan',
    running: 'Analysing stems…',
    ready: 'Ready for scanning · Local reference DB loaded',
    lastScan: (n: number) => `Last scan: score ${n}/100`,
    noStems: 'This track has no 4 separate stem files; upload the full package from “Upload Demo”.',
    error: 'The audio files could not be decoded.',
    score: 'Human Authorship & Clearance Score',
    hashes: 'SHA-256 fingerprints',
    nullTest: 'Stem null test vs master',
    nullPass: 'stems rebuild the master (real DAW export)',
    nullFail: 'stems do NOT rebuild the master',
    threshold: 'threshold',
    breakdown: 'Per-stem sample forensics',
    similarity: 'Similarity',
    shift: 'Pitch shift',
    window: 'Window',
    source: 'Matched source',
    none: 'No match',
    v: { flag: 'FLAG · quarantine', advisory: 'ADVISORY — Percussive Loop Overlap (Non-Blocking)', clear: 'Clear', licensed: 'Licensed (valid certificate)' },
    undeclared: 'Undeclared sample',
    semis: (n: number) => (n === 0 ? 'no transposition' : `${n > 0 ? '+' : ''}${n} semitones`),
    harmonic: (p: string, n: number) => `${p} Harmonic Match · ${n === 0 ? 'no transposition' : `${n > 0 ? '+' : ''}${n} semitones pitch shift detected`}`,
    features: 'Descriptors',
    ai: (p: number, c: boolean | null) => `AI vocal detector: ${p}% clone probability${c === null ? '' : c ? ' · C2PA valid' : ' · no C2PA'}`,
    playA: 'A · Flagged stem',
    playB: 'B · Reference',
    ab: 'Play flagged stem vs. reference',
    cloud: 'Cloud matches',
    status: { clean: '0 Unlicensed Matches · Verified', quarantine: 'Quarantined — Awaiting Producer/A&R Review', override: 'Cleared via A&R Audit Override' },
    decision: 'Producer / A&R Forensic Decision',
    approve: 'Approve & Clear Flag',
    hold: 'Keep in Quarantine / Request License Certificate',
    reasons: ['Verified original studio recording by producer', 'Valid Splice/Tracklib license verified', 'Cleared for sync campaign'],
    note: 'Audit note (optional)',
    confirm: 'Confirm approval',
    audit: 'Audit trail (immutable)',
    send: 'Send to Deal Escrow →',
    locked: 'Escrow locked until the A&R decision',
  },
};
export const useForensicStrings = () => S[useLang().lang];

/** Clearance status of a pitch from its last scan and audit trail. */
export function clearanceStatus(s: PitchSubmission, rec?: ForensicRecord, audit: AuditEntry[] = []): 'none' | 'clean' | 'quarantine' | 'override' {
  if (!rec) return 'none';
  if (s.isAiQuarantined && rec.unlicensed > 0) return 'quarantine';
  if (rec.unlicensed > 0) return audit.some((a) => a.action === 'approve' && a.at >= rec.at) ? 'override' : 'quarantine';
  return 'clean';
}

async function fetchMono(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  // Decoding resamples to the analysis rate, so uploads at any rate share one frame grid.
  const buf = await new OfflineAudioContext(1, 1, ANALYSIS_SR).decodeAudioData(bytes.slice(0));
  return { bytes, sha, samples: monoSum(Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))) };
}

// The label's downloadable copy of a receipt whose original file is gone (seeded, or uploaded in an earlier session).
const receiptJson = (track: PitchSubmission, r: LicenseReceipt) =>
  JSON.stringify({ type: 'ClearVault License Receipt Copy', track: track.title, submittedBy: `${track.creatorName} · ${track.entityType}`, ...r, url: undefined }, null, 2);

export function DecisionControls({ onDecide }: { onDecide: (action: 'approve' | 'hold', reason: string) => void }) {
  const s = useForensicStrings();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(s.reasons[0]);
  const [note, setNote] = useState('');
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`${BTN} border-emerald-500/30 text-emerald-300 hover:border-emerald-400/60`}>
          {s.approve}
        </button>
        <button type="button" onClick={() => onDecide('hold', s.hold)} className={`${BTN} border-rose-500/30 text-rose-300 hover:border-rose-400/60`}>
          {s.hold}
        </button>
      </div>
      {open && (
        <div className="cv-fade space-y-2 rounded-xl border border-white/[0.08] bg-[#121214] p-3">
          <div role="radiogroup" className="flex flex-wrap gap-1.5">
            {s.reasons.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${reason === r ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200' : 'border-white/10 text-zinc-400 hover:text-zinc-200'}`}
              >
                {r}
              </button>
            ))}
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={s.note}
            aria-label={s.note}
            className="w-full rounded-lg border border-white/15 bg-[#18181B] px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-[#2563EB] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              onDecide('approve', note.trim() ? `${reason} — ${note.trim()}` : reason);
              setOpen(false);
            }}
            className={COBALT}
          >
            {s.confirm}
          </button>
        </div>
      )}
    </div>
  );
}

export default function SampleForensicsPanel({
  track,
  record,
  audit,
  onResult,
  onDecide,
  onSendToEscrow,
  runSignal = 0,
}: {
  track: PitchSubmission;
  record?: ForensicRecord;
  audit: AuditEntry[];
  onResult: (rec: ForensicRecord) => void;
  onDecide?: (action: 'approve' | 'hold', reason: string) => void;
  onSendToEscrow: () => void;
  /** Bumped by a parent "run everything" button to start the scan (needs a declaration, like the button). */
  runSignal?: number;
}) {
  const s = useForensicStrings();
  // Declaration and receipt come from the artist's submission: the label only audits them.
  const declaration = track.sampleDeclaration ?? 'original';
  const receipt = declaration === 'licensed' ? track.licenseReceipt : undefined;
  const cert: (LicenseCertificate & CertificateCheck) | undefined = receipt && { ...receipt, ...checkCertificate(receipt, { name: track.creatorName, entity: track.entityType }) };
  const [viewing, setViewing] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [playing, setPlaying] = useState<{ kind: StemKind; side: 'A' | 'B' } | null>(null);
  const audio = useRef(new Map<string, Float32Array>());
  const ctxRef = useRef<AudioContext | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  // Bumped per play request and on unmount: a slower earlier fetch must not start a second source.
  const playToken = useRef(0);
  const files = stemFilesFor(track.audioUrl);
  const status = clearanceStatus(track, record, audit);

  // Every A/B node and the context die with the panel.
  useEffect(
    () => () => {
      playToken.current++;
      srcRef.current?.stop();
      srcRef.current = null;
      void ctxRef.current?.close();
      ctxRef.current = null;
    },
    [],
  );
  // One audible source at a time: the footer deck starting stops the A/B preview.
  useEffect(
    () => {
      const off = transport.subscribe(() => {
        if (!transport.getSnapshot().playing || !srcRef.current) return;
        playToken.current++;
        srcRef.current.stop();
        srcRef.current = null;
        setPlaying(null);
      });
      return () => void off();
    },
    [],
  );

  useEffect(() => {
    if (!viewing) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setViewing(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewing]);

  // The original upload while its object URL lives, else a JSON copy of the receipt fields and hash.
  const downloadReceipt = async () => {
    if (!receipt) return;
    const original = receipt.url ? await fetch(receipt.url).then((r) => r.blob(), () => null) : null;
    const url = URL.createObjectURL(original ?? new Blob([receiptJson(track, receipt)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = original ? receipt.fileName : `${receipt.fileName.replace(/\.[^.]+$/, '')}.copy.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const scan = async () => {
    if (!files || !track.audioUrl) return;
    setState('busy');
    try {
      const [master, refs, ...stems] = await Promise.all([
        fetchMono(track.audioUrl),
        Promise.all(LOCAL_REFERENCES.map(async (r) => ({ r, audio: await fetchMono(r.url) }))),
        ...KINDS.map((k) => fetchMono(files[k])),
      ]);
      refs.forEach(({ r, audio: a }) => audio.current.set(r.id, a.samples));
      const prepared = refs.map(({ r, audio: a }) => prepareReference(r.id, a.samples));
      const validCert = declaration === 'licensed' && cert?.valid ? cert : undefined;
      const results: ForensicStem[] = stems.map((st, i) => {
        audio.current.set(KINDS[i], st.samples);
        const match = analyzeStem(KINDS[i], st.samples, prepared);
        const ref = refOf(match.referenceId);
        return {
          kind: KINDS[i],
          sha256: st.sha,
          match,
          licensed: match.verdict === 'flag' && !!validCert && !!ref && certificateCovers(validCert, ref),
          wave: normalizedPeaks(st.samples),
          duration: st.samples.length / ANALYSIS_SR,
          features: frameFeatures(st.samples),
        };
      });
      const nullDb = nullResidualDb(master.samples, stems.map((st) => st.samples));
      const cloud: CloudMatch[] = [];
      // shortcut: cloud providers get the whole master when ≤ 10 MB; trim to a 15 s snippet before production.
      for (const a of CLOUD_ADAPTERS.filter((c) => c.configured)) {
        if (master.bytes.byteLength <= 10_000_000) cloud.push(...(await a.recognize(new Blob([master.bytes])).catch(() => [])));
      }
      const vocals = stems[KINDS.indexOf('Vocals')];
      const ai = AI_DETECTOR.configured ? await AI_DETECTOR.detect(new Blob([vocals.bytes], { type: 'audio/wav' })).catch(() => undefined) : undefined;
      onResult({
        at: Date.now(),
        ai,
        declaration,
        cert,
        masterSha: master.sha,
        nullDb,
        stems: results,
        score: clearanceScore(nullDb, results.map((r) => ({ verdict: r.match.verdict, licensed: r.licensed }))),
        unlicensed: results.filter((r) => r.match.verdict === 'flag' && !r.licensed).length,
        advisories: results.filter((r) => r.match.verdict === 'advisory').length,
        cloud,
      });
      setState('idle');
    } catch {
      setState('error');
    }
  };

  const play = async (kind: StemKind, side: 'A' | 'B', from?: number) => {
    const token = ++playToken.current;
    srcRef.current?.stop();
    srcRef.current = null;
    const stem = record?.stems.find((x) => x.kind === kind);
    if (!stem || !files || (playing?.kind === kind && playing.side === side && from === undefined)) return setPlaying(null);
    const ref = refOf(stem.match.referenceId);
    const key = side === 'A' ? kind : (ref?.id ?? '');
    try {
      // After a reload the scan result is saved but the decoded audio is not: fetch it again on first play.
      if (!audio.current.has(key)) audio.current.set(key, (await fetchMono(side === 'A' ? files[kind] : (ref?.url ?? ''))).samples);
    } catch {
      return token === playToken.current ? setPlaying(null) : undefined;
    }
    if (token !== playToken.current) return;
    const data = audio.current.get(key)!;
    const start = from ?? (side === 'A' ? (stem.match.startSec ?? 0) : 0);
    const len = side === 'A' && from === undefined && stem.match.endSec !== null ? stem.match.endSec - start : 6;
    const a = Math.floor(start * ANALYSIS_SR);
    const slice = data.subarray(a, Math.min(data.length, a + Math.floor(len * ANALYSIS_SR)));
    if (slice.length === 0) return setPlaying(null);
    const deck = transport.getSnapshot();
    if (deck.playing && deck.trackId) transport.request(deck.trackId, { toggle: true });
    const ctx = ctxRef.current ?? (ctxRef.current = new AudioContext());
    await ctx.resume();
    if (token !== playToken.current) return;
    const buf = ctx.createBuffer(1, slice.length, ANALYSIS_SR);
    buf.copyToChannel(new Float32Array(slice), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (srcRef.current === src) {
        srcRef.current = null;
        setPlaying(null);
      }
    };
    src.start();
    srcRef.current = src;
    setPlaying({ kind, side });
  };

  useEffect(() => {
    if (runSignal) void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new signal triggers a scan
  }, [runSignal]);

  // What the scan found, read against what the artist declared when the scan ran.
  const verdict = !record
    ? null
    : record.unlicensed > 0
      ? record.declaration === 'original'
        ? 'undeclared'
        : 'invalid'
      : record.stems.some((st) => st.licensed)
        ? 'licensed'
        : record.declaration === 'original'
          ? 'original'
          : 'noSample';
  const verdictLabel = (st: ForensicStem) => (st.licensed ? s.v.licensed : s.v[st.match.verdict]);
  const verdictTone = (st: ForensicStem) =>
    st.licensed || st.match.verdict === 'clear'
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
      : st.match.verdict === 'advisory'
        ? 'border-amber-500/25 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/25 bg-rose-500/10 text-rose-300';

  return (
    <section aria-labelledby="forensics-title" className={CARD}>
      <div className="space-y-3">
        <div className="min-w-0">
          <h2 id="forensics-title" className="text-lg font-bold tracking-tight text-white">
            {s.title}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">{s.sub}</p>
        </div>
        <div className="text-[11px] text-zinc-400">
          <p className="font-medium text-zinc-300">{s.providers}</p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            <span className="rounded-full border border-emerald-500/25 px-2 py-0.5 text-emerald-300">● {s.local}</span>
            {CLOUD_ADAPTERS.map((a) => (
              <span key={a.id} className={`rounded-full border px-2 py-0.5 ${a.configured ? 'border-emerald-500/25 text-emerald-300' : 'border-white/10 text-zinc-500'}`}>
                {a.label}
                {a.configured ? '' : ` · ${s.notConfigured}`}
              </span>
            ))}
            <span className={`rounded-full border px-2 py-0.5 ${AI_DETECTOR.configured ? 'border-emerald-500/25 text-emerald-300' : 'border-white/10 text-zinc-500'}`}>
              {AI_DETECTOR.label}
              {AI_DETECTOR.configured ? '' : ` · ${s.notConfigured}`}
            </span>
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div className="min-w-0 space-y-4 lg:max-w-xl lg:flex-1">
          <section aria-label={s.declTitle} className="space-y-2 rounded-xl border border-white/[0.08] bg-[#121214] p-3">
            <p className="text-xs font-semibold text-zinc-200">{s.declTitle}</p>
            <span
              className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${declaration === 'original' ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300' : 'border-[#2563EB]/40 bg-[#2563EB]/15 text-blue-200'}`}
            >
              {s.badge[declaration]}
            </span>
            <p className="text-[11px] text-zinc-500">{s[declaration]}</p>
            {declaration === 'original' && <p className="text-xs text-zinc-300">{s.originalNote}</p>}
            {declaration === 'licensed' && receipt && <p className="text-xs text-zinc-300">{s.licensedNote}</p>}
            {declaration === 'licensed' && !receipt && (
              <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {s.missingProof}
              </p>
            )}
            <p className="text-[11px] text-zinc-500">{s.declReadOnly}</p>
          </section>

          {receipt && cert && (
            <section aria-label={s.certTitle} className="cv-fade space-y-2 rounded-xl border border-white/[0.08] bg-[#121214] p-3 text-xs">
              <p className="font-semibold text-zinc-200">{s.certTitle}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {(
                  [
                    [s.fileName, receipt.fileName],
                    [s.licenseId, receipt.licenseId && `#${receipt.licenseId}`],
                    [s.issuer, receipt.licensor],
                    [s.pack, receipt.pack],
                    [s.licensee, `${receipt.licensee}${receipt.entity ? ` · ${receipt.entity}` : ''}`],
                    [s.expires, receipt.expires ?? ''],
                    ['SHA-256', receipt.sha256],
                    [s.uploaded, new Date(receipt.uploadedAt).toLocaleString()],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-zinc-500">{k}</dt>
                    <dd className={`text-zinc-200 tabular-nums ${k === 'SHA-256' ? 'font-mono text-[10px] break-all' : '[overflow-wrap:anywhere]'}`}>{v || '—'}</dd>
                  </div>
                ))}
              </dl>
              {cert.valid ? (
                <p className="text-emerald-300">✓ {s.certOk}</p>
              ) : (
                <ul role="alert" className="space-y-0.5 text-amber-300">
                  {cert.problems.map((p) => (
                    <li key={p}>⚠ {s.problem[p]}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button type="button" onClick={() => setViewing(true)} className={`${BTN} inline-flex items-center gap-1`}>
                  <Eye className="size-3" />
                  {s.viewReceipt}
                </button>
                <button type="button" onClick={() => void downloadReceipt()} className={`${BTN} inline-flex items-center gap-1`}>
                  <Download className="size-3" />
                  {s.downloadReceipt}
                </button>
              </div>
            </section>
          )}

          {viewing && receipt && (
            <div role="dialog" aria-modal="true" aria-label={s.certTitle} className="fixed inset-0 z-50 flex items-center justify-center p-6">
              <button type="button" aria-label={s.close} tabIndex={-1} onClick={() => setViewing(false)} className="absolute inset-0 cursor-default bg-black/70" />
              <div className={`${CARD} relative max-h-[85vh] w-full max-w-2xl space-y-3 overflow-auto`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{s.certTitle}</p>
                    <p className="font-mono text-[11px] break-all text-zinc-400">{receipt.fileName}</p>
                  </div>
                  <button ref={closeRef} type="button" onClick={() => setViewing(false)} className={BTN}>
                    {s.close}
                  </button>
                </div>
                {receipt.url && /\.(png|jpe?g|webp)$/i.test(receipt.fileName) ? (
                  <img src={receipt.url} alt={receipt.fileName} className="max-h-[60vh] rounded-lg" />
                ) : receipt.url && /\.pdf$/i.test(receipt.fileName) ? (
                  <iframe src={receipt.url} title={receipt.fileName} className="h-[60vh] w-full rounded-lg bg-white" />
                ) : (
                  <pre className="rounded-lg border border-white/[0.08] bg-[#121214] p-3 font-mono text-[11px] break-all whitespace-pre-wrap text-zinc-300">{receiptJson(track, receipt)}</pre>
                )}
              </div>
            </div>
          )}

        </div>
        <div className="flex shrink-0 flex-col items-start gap-1.5 lg:items-end lg:text-right">
          <button type="button" onClick={() => void scan()} disabled={!files || state === 'busy'} className="rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40">
            {state === 'busy' ? s.running : s.run}
          </button>
          <p role="status" className="text-xs text-zinc-500 tabular-nums">{state === 'busy' ? s.running : record ? s.lastScan(record.score) : s.ready}</p>
          {!files && <p className="max-w-xs text-xs text-amber-300">{s.noStems}</p>}
          {state === 'error' && <p className="text-xs text-rose-400">{s.error}</p>}
        </div>
        </div>

        {record && (
          <div className="cv-fade min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="text-[11px] text-zinc-400">{s.score}</p>
                <p className={`text-4xl font-bold tabular-nums ${record.score >= 80 ? 'text-emerald-400' : record.score >= 50 ? 'text-amber-300' : 'text-rose-400'}`}>
                  {record.score}
                  <span className="text-base text-zinc-500">/100</span>
                </p>
              </div>
              {status !== 'none' && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                    status === 'quarantine' ? 'border-rose-500/25 bg-rose-500/10 text-rose-300' : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {status === 'quarantine' ? <ShieldAlert className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
                  {s.status[status]}
                </span>
              )}
            </div>
            {verdict && (
              <p
                role="status"
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${verdict === 'undeclared' || verdict === 'invalid' ? 'border-rose-500/30 bg-rose-500/10 text-rose-200' : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'}`}
              >
                {verdict === 'licensed' ? s.verdict.licensed(record.cert?.licenseId ?? '') : s.verdict[verdict]}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.08] bg-[#121214] p-3">
                <p className="text-[11px] text-zinc-400">{s.nullTest}</p>
                <p className={`mt-0.5 text-lg font-semibold tabular-nums ${record.nullDb !== null && record.nullDb < NULL_PASS_DB ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {record.nullDb === null ? '—' : `${record.nullDb.toFixed(1)} dB`}
                </p>
                <p className="text-[11px] text-zinc-500">
                  {record.nullDb !== null && record.nullDb < NULL_PASS_DB ? s.nullPass : s.nullFail} · {s.threshold} {NULL_PASS_DB} dB
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#121214] p-3">
                <p className="text-[11px] text-zinc-400">{s.hashes}</p>
                <dl className="mt-1 space-y-0.5 font-mono text-[10px] text-zinc-300">
                  {[['Master', record.masterSha], ...record.stems.map((st) => [st.kind, st.sha256])].map(([k, h]) => (
                    <div key={k} className="flex gap-2">
                      <dt className="w-12 shrink-0 text-zinc-500">{k}</dt>
                      <dd className="min-w-0 break-all">{h}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-zinc-200">{s.breakdown}</p>
              <ul className="mt-2 space-y-2">
                {record.stems.map((st) => {
                  const ref = refOf(st.match.referenceId);
                  const matched = st.match.verdict !== 'clear';
                  return (
                    <li key={st.kind} className="rounded-xl border border-white/[0.08] bg-[#121214] p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-14 text-sm font-semibold text-white">{st.kind}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${verdictTone(st)}`}>{verdictLabel(st)}</span>
                        {matched && !st.licensed && st.match.verdict === 'flag' && record.declaration === 'original' && (
                          <span className="rounded-full border border-rose-500/25 px-2 py-0.5 text-[11px] text-rose-300">{s.undeclared}</span>
                        )}
                      </div>
                      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] sm:grid-cols-4">
                        <div>
                          <dt className="text-zinc-500">{s.similarity}</dt>
                          <dd className="text-zinc-200 tabular-nums">
                            {pct(st.match.total)} <span className="text-zinc-500">(const {pct(st.match.constellation)} · chroma {pct(st.match.chroma)})</span>
                          </dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">{s.shift}</dt>
                          <dd className="text-zinc-200 tabular-nums">{matched ? s.semis(st.match.semitones) : '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">{s.window}</dt>
                          <dd className="text-zinc-200 tabular-nums">{matched && st.match.startSec !== null && st.match.endSec !== null ? `${fmtT(st.match.startSec)} – ${fmtT(st.match.endSec)}` : '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-zinc-500">{s.source}</dt>
                          <dd className="text-zinc-200">{matched && ref ? `${ref.bucket} — ${ref.title}` : s.none}</dd>
                        </div>
                      </dl>
                      {matched && <p className="mt-1.5 text-[11px] font-medium text-zinc-200 tabular-nums">{s.harmonic(pct(st.match.chroma), st.match.semitones)}</p>}
                      {st.features && (
                        <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">
                          {s.features}: RMS {st.features.rmsDb.toFixed(1)} dBFS · Spectral Flux {st.features.flux.toFixed(3)} · ZCR {st.features.zcr.toFixed(3)}
                        </p>
                      )}
                      <button
                        type="button"
                        aria-label={`${st.kind}: waveform`}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          void play(st.kind, 'A', ((e.clientX - r.left) / r.width) * st.duration);
                        }}
                        className="mt-2 block w-full cursor-pointer"
                      >
                        <svg viewBox={`0 0 ${WAVE_COLS} 24`} preserveAspectRatio="none" className="h-8 w-full" aria-hidden="true">
                          {matched && st.match.startSec !== null && st.match.endSec !== null && (
                            <rect
                              x={(st.match.startSec / st.duration) * WAVE_COLS}
                              width={((st.match.endSec - st.match.startSec) / st.duration) * WAVE_COLS}
                              y={0}
                              height={24}
                              className={st.match.verdict === 'flag' && !st.licensed ? 'fill-rose-500/25' : 'fill-amber-400/20'}
                            />
                          )}
                          {st.wave.map((p, i) => (
                            <rect key={i} x={i + 0.15} width={0.7} y={12 - Math.max(0.5, p * 12)} height={Math.max(1, p * 24)} className="fill-zinc-500" />
                          ))}
                        </svg>
                      </button>
                      {matched && ref && (
                        <div role="group" aria-label={s.ab} className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-zinc-500">{s.ab}:</span>
                          {(['A', 'B'] as const).map((side) => {
                            const on = playing?.kind === st.kind && playing.side === side;
                            return (
                              <button
                                key={side}
                                type="button"
                                aria-pressed={on}
                                onClick={() => void play(st.kind, side)}
                                className={`${BTN} inline-flex items-center gap-1 ${on ? 'border-[#2563EB] text-white' : ''}`}
                              >
                                {on ? <Pause className="size-3" /> : <Play className="size-3" />}
                                {side === 'A' ? s.playA : s.playB}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {record.ai && (
              <p className={`text-xs tabular-nums ${record.ai.aiProbability >= 0.5 ? 'text-rose-300' : 'text-emerald-300'}`}>
                {s.ai(Math.round(record.ai.aiProbability * 100), record.ai.c2paVerified)}
              </p>
            )}

            {record.cloud.length > 0 && (
              <div className="text-xs">
                <p className="font-semibold text-zinc-200">{s.cloud}</p>
                <ul className="mt-1 space-y-0.5 text-zinc-300">
                  {record.cloud.map((m, i) => (
                    <li key={i} className="tabular-nums">
                      {m.provider}: {m.artist} — {m.title}
                      {m.offsetSec !== null ? ` @ ${fmtT(m.offsetSec)}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {status === 'quarantine' && onDecide && (
              <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.04] p-3">
                <p className="mb-2 text-xs font-semibold text-zinc-200">{s.decision}</p>
                <DecisionControls onDecide={onDecide} />
              </div>
            )}

            {audit.length > 0 && (
              <div className="text-xs">
                <p className="font-semibold text-zinc-200">{s.audit}</p>
                <ol className="mt-1 space-y-1">
                  {audit.map((a) => (
                    <li key={a.at} className="rounded-lg border border-white/[0.06] px-3 py-1.5 text-zinc-300">
                      <span className="text-zinc-500 tabular-nums">{new Date(a.at).toLocaleString()}</span> · {a.reviewer} ({a.role}) ·{' '}
                      <span className={a.action === 'approve' ? 'text-emerald-300' : 'text-rose-300'}>{a.action === 'approve' ? s.approve : s.hold}</span> — {a.reason}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={onSendToEscrow} disabled={status === 'quarantine'} className={COBALT}>
                {s.send}
              </button>
              {status === 'quarantine' && <span className="text-xs text-rose-300">{s.locked}</span>}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
