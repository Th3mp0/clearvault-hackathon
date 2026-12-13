import { compareFingerprints, computeAudioFingerprint, createTimestampAttestation } from './ProofLab/audiofingerprint';
import { analyzeDawProject, declaredDawMatches } from './ProofLab/dawproject';
import { computeFileSha256 } from './ProofLab/hashcalculation';
import { runStemNullTest } from './ProofLab/nulltest';
import type {
    AudioFingerprint,
    AudioVerificationInput,
    AudioVerificationResult,
    EvidenceGap,
    ReviewDecision,
    TimestampAttestation,
    Verdict,
} from './ProofLab/interfaces';
import { scanMetadata } from './ProofLab/metadatescan';
import { formatCatalogSummary, scanCatalog, type CatalogScanOutcome } from './ProofLab/catalogscan';
import { simulateAiDetection } from './ProofLab/aisimulation';
import { decide } from './ProofLab/decision';
import { certificateToJson, issueCertificate } from './ProofLab/certificate';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Download, FileCheck2, ShieldCheck } from 'lucide-react';
import { useLang } from '../i18n';
import { NO_LYRICS, NO_LYRICS_REPORT } from '../utils/lyricsSimilarity';
import { analyzeVocalPresence, type VocalPresence } from '../utils/vocalPresence';
import type { PitchSubmission, StemTrack } from '../types';
import { demoSpliceReceipt } from '../services/externalRecognitionAdapter';
import { transport, waveform } from './AudioEngineAndTracer';

export async function verifyAudioAndComputeProof(
    input: AudioVerificationInput,
    onStep: (step: number) => void = () => {},
): Promise<AudioVerificationResult> {
    const {
        originalMp3File, masteredFile, stemFiles, dawName, dawProjectFile,
        kycAccepted, kycAcceptedAt, simulateAiClone = false, reviewDecision = null,
        catalogScanConsent, simulateCatalogMatch = false, onCatalogProgress,
    } = input;
    const evidenceGaps: EvidenceGap[] = [];
    // Hash-urile, timestamp-ul și certificatul cer Web Crypto, disponibil doar pe HTTPS sau localhost.
    if (!window.isSecureContext || !window.crypto?.subtle) {
        throw new Error('Proof Lab necesită HTTPS sau localhost (Web Crypto indisponibil).');
    }

    // 1. Hash-uri SHA-256
    onStep(0);
    const [originalSha256Hash, masteredSha256Hash] = await Promise.all([
        computeFileSha256(originalMp3File),
        computeFileSha256(masteredFile),
    ]);

    // 2. Fingerprint-uri și legătura demo ↔ master
    onStep(1);
    // Un fișier nedecodabil devine amprentă goală → gap MASTER_NOT_MATCHING_ORIGINAL, ca la null test.
    const fingerprintOrEmpty = (file: File): Promise<AudioFingerprint> =>
        computeAudioFingerprint(file).catch(() => ({
            algorithm: 'clearvault-fp-v1', sampleRate: 11025, durationSec: 0, frames: new Uint32Array(0), digest: '',
        }));
    const [fpOriginal, fpMastered]: AudioFingerprint[] = await Promise.all([
        fingerprintOrEmpty(originalMp3File),
        fingerprintOrEmpty(masteredFile),
    ]);
    const fingerprintResult = compareFingerprints(fpOriginal, fpMastered);
    if (!fingerprintResult.isSameRecording) evidenceGaps.push('MASTER_NOT_MATCHING_ORIGINAL');

    // 3. Null test, proiect DAW și scan de metadate, în paralel
    onStep(2);
    const [nullTest, dawProject, metadata, catalog] = await Promise.all([
        runStemNullTest(stemFiles, [
            { label: 'original', file: originalMp3File },
            { label: 'master', file: masteredFile },
        ]),
        dawProjectFile ? analyzeDawProject(dawProjectFile) : Promise.resolve(null),
        scanMetadata([originalMp3File, masteredFile, ...stemFiles]),
        // Scanul extern e opțional: orice eșec devine 'unavailable' și nu oprește restul verificării.
        scanCatalog({
            master: masteredFile, stems: stemFiles,
            consent: catalogScanConsent, simulateMatch: simulateCatalogMatch, onProgress: onCatalogProgress,
        }).catch((e): CatalogScanOutcome => ({ state: 'unavailable', code: 'error', message: e instanceof Error ? e.message : String(e), errors: [] })),
    ]);

    if (nullTest.verdict === 'fail') evidenceGaps.push('NULL_TEST_FAILED');
    else if (nullTest.verdict === 'inconclusive') evidenceGaps.push('NULL_TEST_INCONCLUSIVE');
    if (stemFiles.length < 4) evidenceGaps.push('STEMS_INCOMPLETE');

    if (!dawProject) {
        evidenceGaps.push('DAW_PROJECT_MISSING');
    } else if (!dawProject.structureValid) {
        evidenceGaps.push(dawProject.format === 'unverifiable' ? 'DAW_PROJECT_UNVERIFIED' : 'DAW_PROJECT_INVALID');
    } else if (!declaredDawMatches(dawName, dawProject.format)) {
        evidenceGaps.push('DAW_MISMATCH');
    }

    // 4. Timestamp semnat (include hash-ul proiectului DAW)
    onStep(3);
    let timestamp: TimestampAttestation | null = null;
    if (kycAccepted && kycAcceptedAt) {
        timestamp = await createTimestampAttestation({
            originalSha256: originalSha256Hash,
            masteredSha256: masteredSha256Hash,
            originalFingerprintDigest: fpOriginal.digest,
            masteredFingerprintDigest: fpMastered.digest,
            kycDeclarationAccepted: true,
            kycAcceptedAt,
        });
    } else {
        evidenceGaps.push('KYC_NOT_ACCEPTED');
    }

    // 5. Detecție AI (simulată) și decizia în 3 stări
    onStep(4);
    const filenames = `${originalMp3File.name} ${masteredFile.name}`.toLowerCase();
    const aiDetection = simulateAiDetection(masteredSha256Hash, filenames, fpMastered.durationSec, simulateAiClone);
    const decision = decide({ ai: aiDetection, metadata, nullTest, dawProject, evidenceGaps, review: reviewDecision, catalog });

    // 6. Certificat semnat, ultimul pas
    onStep(5);
    const certificate = await issueCertificate({
        originalSha256: originalSha256Hash,
        masteredSha256: masteredSha256Hash,
        originalFingerprintDigest: fpOriginal.digest,
        masteredFingerprintDigest: fpMastered.digest,
        masterMatch: {
            bitErrorRate: fingerprintResult.bitErrorRate,
            offsetFrames: fingerprintResult.offsetFrames,
            isSameRecording: fingerprintResult.isSameRecording,
        },
        nullTest,
        dawProject,
        metadata,
        ai: aiDetection,
        kycAccepted,
        kycAcceptedAt,
        timestamp,
        decision,
        evidenceGaps,
        catalog,
    });

    return {
        originalSha256Hash,
        masteredSha256Hash,
        evidenceGaps,
        verdict: decision.verdict,
        timestamp,
        nullTest,
        dawProject,
        metadata,
        aiDetection,
        decision,
        certificate,
        catalog,
        isAiQuarantined: decision.verdict === 'quarantined',
        // „C2PA” doar dacă există un manifest; semnătura lui tot nu e validată criptografic (vezi metadatescan).
        c2paVerified: decision.verdict === 'verified' && metadata.files.some((f) => f.c2paManifestPresent),
    };
}

const CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E]';
const LABEL = 'text-xs font-medium text-zinc-400';
const INPUT =
    'mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#0F1117] px-3 py-2 text-sm text-zinc-100 [color-scheme:dark] placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none';
const FILE_INPUT = `${INPUT} file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-zinc-100`;
const BTN =
    'rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-medium whitespace-nowrap text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY =
    'rounded-lg border border-white/[0.1] bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-50';
const GHOST =
    'rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-60';
const LINK = 'text-xs font-medium text-zinc-400 underline-offset-2 transition hover:text-white hover:underline disabled:opacity-50';
const VERDICT_STYLE: Record<Verdict, string> = {
    verified: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    needs_review: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
    quarantined: 'border-red-400/30 bg-red-400/10 text-red-300',
};
const SEVERITY_DOT = { block: 'bg-red-400', review: 'bg-amber-400', info: 'bg-zinc-500' } as const;
const STEM_NAMES = ['Drums', 'Bass', 'Vocals', 'Synth'] as const;
const PROOF_ACCEPT = '.pdf,.json,.png,.jpeg,.jpg';

const short = (hash: string) => (hash ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : '—');
const hex4 = (hash: string) => `0x${hash.slice(0, 4).toUpperCase()}…${hash.slice(-4).toUpperCase()}`;
const fileSize = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Fișiere audio reale generate de scripts/generate-demo-audio.mjs și servite din public/audio.
const AUDIO = `${import.meta.env.BASE_URL}audio/`;
const DEMOS = {
    human: {
        original: 'demos/night-drive_demo.wav',
        master: 'demos/night-drive_master.wav',
        stems: ['drums', 'bass', 'lead', 'pad'].map((s) => `stems/night-drive_${s}.wav`),
        daw: 'demos/night-drive.rpp',
        dawName: 'REAPER 7',
    },
    ai: { original: 'demos/glass-hearts_ai_voice.wav', master: 'demos/glass-hearts_ai_voice.wav', stems: [], daw: null, dawName: '' },
} as const;

async function fetchDemoFile(path: string) {
    const res = await fetch(AUDIO + path);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return new File([await res.blob()], path.split('/').pop()!, { type: res.headers.get('content-type') ?? '' });
}

function setInputFiles(form: HTMLFormElement, name: string, files: File[]) {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
}

type Declaration = NonNullable<PitchSubmission['sampleDeclaration']>;
type Props = {
    reviewer?: string;
    track?: PitchSubmission | null;
    defaultDaw?: string;
    onResult?: (result: AudioVerificationResult) => void;
    onSendToEscrow?: () => void;
    /** The artist's own tracks, for the header's track picker. */
    tracks?: PitchSubmission[];
    onSelectTrack?: (id: string) => void;
    /** Saves the sample declaration (and a new receipt copy) on the track, where pitches and the label's audit read it. */
    onDeclare?: (trackId: string, declaration: Declaration, receipt: File | null) => Promise<void>;
    onPitch?: () => void;
    onUpdateStems?: (trackId: string, stems: StemTrack[]) => void;
};

// The verifier reports 6 internal stages; the UI groups them into the 4 steps people care about.
const DISPLAY_STEP = [0, 1, 1, 2, 2, 3];

// Estimate shown on the certificate: the AI score is simulated, so the formula is stated next to it.
const humanScore = (r: AudioVerificationResult) =>
    Math.max(0, Math.min(100, 100 - (r.aiDetection?.trackScore ?? 0) - 5 * r.evidenceGaps.length));

function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    // The download has started synchronously; the URL is no longer needed.
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

// C2PA-shaped JSON-LD content credentials (unsigned: a signing service would wrap this in a COSE claim).
function c2paManifest(r: AudioVerificationResult, track?: PitchSubmission | null) {
    return {
        '@context': { c2pa: 'https://c2pa.org/specifications/', schema: 'https://schema.org/' },
        claim_generator: 'ClearVault Proof Lab/1.0',
        title: track?.title ?? 'Untitled',
        format: 'audio/wav',
        instance_id: `xmp:iid:${r.certificate.certificateId}`,
        assertions: [
            {
                label: 'stds.schema-org.CreativeWork',
                data: {
                    '@context': 'https://schema.org',
                    '@type': 'MusicRecording',
                    name: track?.title,
                    author: [{ '@type': 'Person', name: track?.creatorName }],
                    identifier: r.certificate.certificateId,
                },
            },
            {
                label: 'c2pa.actions',
                data: { actions: [{ action: 'c2pa.created', digitalSourceType: r.verdict === 'verified' ? 'http://cv.iptc.org/newscodes/digitalsourcetype/humanEdits' : 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia' }] },
            },
            { label: 'c2pa.hash.data', data: { alg: 'sha256', hash: r.masteredSha256Hash, name: 'jumbf manifest' } },
            { label: 'clearvault.proof', data: { verdict: r.verdict, humanAuthorshipScore: humanScore(r), evidenceGaps: r.evidenceGaps, nullTest: r.nullTest?.verdict, daw: r.dawProject?.detectedDaw ?? null } },
        ],
    };
}

const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// Ecranul Proof Lab: colectează dovezile și le trece prin verifyAudioAndComputeProof. `reviewer` doar pentru conturile Label.
export default function CastingAndProofLab({ reviewer, track, defaultDaw = '', onResult, onSendToEscrow, tracks, onSelectTrack, onDeclare, onPitch, onUpdateStems }: Props) {
    const { t, lang } = useLang();
    const a = t.ar;
    const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
    // DSP vocal-presence verdict on the uploaded master (or its Vocals stem): decides the "no lyrics" report row.
    const [vocals, setVocals] = useState<VocalPresence | null>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const runId = useRef(0);
    const [kycAt, setKycAt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [step, setStep] = useState(-1);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<AudioVerificationResult | null>(null);
    const [certUrl, setCertUrl] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const copyTimer = useRef<number | undefined>(undefined);
    // One slot per stem card: the file in its input and that file's SHA-256.
    const [slots, setSlots] = useState<{ file: File; sha: string }[]>([]);
    const [decl, setDecl] = useState<Declaration>(track?.sampleDeclaration ?? 'original');
    const [declBusy, setDeclBusy] = useState(false);
    const [wrongReceipt, setWrongReceipt] = useState(false);
    useEffect(() => () => window.clearTimeout(copyTimer.current), []);

    // Revocă URL-ul vechi al certificatului la înlocuire și la unmount.
    useEffect(() => () => {
        if (certUrl) URL.revokeObjectURL(certUrl);
    }, [certUrl]);

    // Orice schimbare în formular invalidează rezultatul afișat (și orice rulare în curs).
    const reset = () => {
        runId.current++;
        setBusy(false);
        setStep(-1);
        setResult(null);
        setCertUrl(null);
        setVocals(null);
    };

    const copy = (key: string, value: string) => {
        void navigator.clipboard?.writeText(value).then(() => {
            setCopied(key);
            window.clearTimeout(copyTimer.current);
            copyTimer.current = window.setTimeout(() => setCopied(null), 1800);
        });
    };

    const fillSlot = (i: number, file: File | null) => {
        if (!file) return;
        void computeFileSha256(file).then((sha) => setSlots((prev) => Object.assign([...prev], { [i]: { file, sha } })));
    };

    async function run(reviewDecision: ReviewDecision | null = null, kyc = kycAt) {
        const form = formRef.current;
        if (!form) return;
        const fd = new FormData(form);
        const file = (name: string) => {
            const f = fd.get(name);
            return f instanceof File && f.size > 0 ? f : null;
        };
        const originalMp3File = file('original');
        const masteredFile = file('master');
        if (!originalMp3File || !masteredFile) {
            setError(t.plMissing);
            return;
        }
        const id = ++runId.current;
        setBusy(true);
        setStep(0);
        setError(null);
        try {
            const stemFiles = fd.getAll('stems').filter((f): f is File => f instanceof File && f.size > 0);
            const vocalsPromise = analyzeVocalPresence(masteredFile, stemFiles.find((f) => /voc|vox|sing/i.test(f.name))).catch(() => null);
            const res = await verifyAudioAndComputeProof(
                {
                    originalMp3File,
                    masteredFile,
                    stems: [],
                    stemFiles,
                    dawName: String(fd.get('dawName') ?? ''),
                    dawProjectFile: file('daw'),
                    kycAccepted: kyc !== null,
                    kycAcceptedAt: kyc,
                    simulateAiClone: fd.get('simulateAi') === 'on',
                    catalogScanConsent: fd.get('catalogConsent') === 'on',
                    reviewDecision,
                },
                (i) => id === runId.current && setStep(i),
            );
            const vox = await vocalsPromise;
            if (id !== runId.current) return;
            setResult(res);
            setVocals(vox);
            setCertUrl(URL.createObjectURL(new Blob([certificateToJson(res.certificate)], { type: 'application/json' })));
            onResult?.(res);
        } catch (e) {
            if (id !== runId.current) return;
            setResult(null);
            setCertUrl(null);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (id === runId.current) setBusy(false);
        }
    }

    async function loadDemo(kind: keyof typeof DEMOS) {
        const form = formRef.current;
        if (!form) return;
        const d = DEMOS[kind];
        reset();
        setBusy(true);
        try {
            const [original, master, daw, ...stems] = await Promise.all([
                fetchDemoFile(d.original),
                fetchDemoFile(d.master),
                d.daw ? fetchDemoFile(d.daw) : null,
                ...d.stems.map(fetchDemoFile),
            ]);
            setInputFiles(form, 'original', [original]);
            setInputFiles(form, 'master', [master]);
            // One stem per card, in deck order (Drums, Bass, Vocals, Synth); the AI sample has none.
            form.querySelectorAll<HTMLInputElement>('input[name="stems"]').forEach((input, i) => {
                const dt = new DataTransfer();
                if (stems[i]) dt.items.add(stems[i]);
                input.files = dt.files;
            });
            setSlots(await Promise.all(stems.map(async (file) => ({ file, sha: await computeFileSha256(file) }))));
            setInputFiles(form, 'daw', daw ? [daw] : []);
            (form.elements.namedItem('dawName') as HTMLInputElement).value = d.dawName;
            const kyc = new Date().toISOString();
            setKycAt(kyc);
            await run(null, kyc);
        } catch (e) {
            setBusy(false);
            setError(e instanceof Error ? e.message : String(e));
        }
    }

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        void run();
    };

    // Click a stem's waveform: solo that stem in the studio player and play; click the playing stem again to pause.
    const audition = (name: StemTrack['name']) => {
        if (!track) return;
        const live = player.trackId === track.id && player.playing;
        if (live && track.stems.find((s) => s.name === name)?.solo) {
            transport.request(track.id, { toggle: true });
            return;
        }
        onUpdateStems?.(track.id, track.stems.map((s) => ({ ...s, solo: s.name === name })));
        if (!live) transport.request(track.id, { toggle: true });
    };

    const declare = async (next: Declaration, receipt: File | null) => {
        setDecl(next);
        if (!track || !onDeclare || (next === 'licensed' && !receipt && !track.licenseReceipt)) return;
        setDeclBusy(true);
        try {
            await onDeclare(track.id, next, receipt);
        } finally {
            setDeclBusy(false);
        }
    };
    const attachReceipt = (f: File | undefined) => {
        if (!f) return;
        const ok = PROOF_ACCEPT.split(',').some((ext) => f.name.toLowerCase().endsWith(ext));
        setWrongReceipt(!ok);
        if (ok) void declare('licensed', f);
    };

    const reasons = result?.decision?.reasons ?? [];
    const canLift =
        !!reviewer &&
        result?.verdict === 'needs_review' &&
        reasons.filter((r) => r.severity === 'review').every((r) => r.overridable);
    const instrumental = vocals?.verdict === 'NO_VOCALS';
    const lyricsRow: [string, string][] = instrumental ? [[lang === 'ro' ? 'Versuri' : 'Lyrics', NO_LYRICS_REPORT[lang]]] : [];
    const verdictLabel = { verified: t.plVerified, needs_review: t.plReview, quarantined: t.plQuarantined };
    const verified = result?.verdict === 'verified';
    const receipt = track?.licenseReceipt;
    const declSaved = !!track && track.sampleDeclaration === decl && (decl === 'original' || !!receipt);
    const stemCount = result?.nullTest?.stems.length ?? 0;
    const aiScore = result?.aiDetection?.trackScore ?? 0;
    const metrics: [string, string, string, boolean][] = [
        [a.mTiming, result ? a.mTimingVal(humanScore(result)) : a.notRun, a.mTimingSub, !!result && humanScore(result) >= 80],
        [a.mClone, result ? a.mCloneVal(aiScore, result.verdict !== 'quarantined') : a.notRun, a.mCloneSub, !!result && result.verdict !== 'quarantined'],
        [a.mNull, result ? a.mNullVal(result.nullTest?.verdict ?? '—', Math.min(stemCount, 4)) : a.notRun, a.mNullSub, !!result && stemCount >= 4],
    ];
    const certRows: [string, string, boolean?][] = [
        [a.fId, result?.certificate.certificateId ?? '—'],
        [a.fCreator, track ? `${track.creatorName} · ${track.entityType === 'INDIVIDUAL' ? 'PF' : track.entityType}` : '—'],
        [a.fSha, result?.masteredSha256Hash ?? track?.sha256Hash ?? '—', true],
        [a.fDecl, track?.sampleDeclaration === 'licensed' ? a.declLic(receipt?.licenseId ?? '') : a.declOrig],
        [a.fTime, result ? new Date(result.certificate.payload.issuedAt).toLocaleString(lang === 'ro' ? 'ro-RO' : 'en-GB') : '—'],
    ];

    return (
        <div className="cv-fade space-y-5 p-6 text-zinc-100">
            <form ref={formRef} onSubmit={onSubmit} onChange={reset} className="space-y-5">
                <section className={`${CARD} flex flex-col justify-between gap-4 px-5 py-4 lg:flex-row lg:items-center`}>
                    <div className="min-w-0">
                        <p className="text-[11px] font-medium tracking-wider text-blue-400 uppercase">{a.pfKicker}</p>
                        <h2 className="mt-1 text-lg font-semibold text-white">{t.plTitle}</h2>
                        <p className="mt-0.5 text-sm text-zinc-400">{a.pfSub}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                        {tracks && tracks.length > 0 && (
                            <select
                                aria-label={a.pfTrack}
                                value={track?.id ?? ''}
                                onChange={(e) => onSelectTrack?.(e.target.value)}
                                className="rounded-lg border border-white/[0.1] bg-[#0F1117] px-3.5 py-2 text-sm text-white [color-scheme:dark] focus:border-[#2563EB] focus:outline-none"
                            >
                                {(!track || !tracks.some((s) => s.id === track.id)) && <option value={track?.id ?? ''}>{track?.title ?? '—'}</option>}
                                {tracks.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.title}
                                    </option>
                                ))}
                            </select>
                        )}
                        <button type="submit" disabled={busy} className={`inline-flex items-center gap-2 ${BTN}`}>
                            <ShieldCheck aria-hidden="true" className="size-4" />
                            {busy ? a.verifying : a.verify}
                        </button>
                    </div>
                </section>

                <section aria-label={a.stemDeck} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {STEM_NAMES.map((name, i) => {
                        const slot = slots[i];
                        const label = t.ar.playStem(name);
                        const soloed = !!track?.stems.find((s) => s.name === name)?.solo;
                        const live = !!track && player.trackId === track.id && player.playing && (soloed || !track.stems.some((s) => s.solo));
                        const seed = slot?.sha ?? `${track?.id ?? 'stem'}-${name}`;
                        return (
                            <article key={name} aria-label={name} className={`${CARD} flex flex-col justify-between gap-3.5 p-4`}>
                                <div className="flex items-center justify-between gap-2">
                                    <h3 className="text-sm font-semibold text-white">
                                        {i + 1}. {name}
                                    </h3>
                                    <span
                                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                                            verified && slot ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400' : 'border-white/[0.1] bg-white/[0.04] text-zinc-400'
                                        }`}
                                    >
                                        {verified && slot ? a.human : a.pending}
                                    </span>
                                </div>
                                <div>
                                    <button
                                        type="button"
                                        disabled={!track}
                                        aria-label={label}
                                        aria-pressed={live}
                                        onClick={() => audition(name)}
                                        className="flex h-12 w-full cursor-pointer items-center gap-[2px] disabled:cursor-not-allowed"
                                    >
                                        {waveform(seed, 36).map((h, j) => (
                                            <span key={j} style={{ height: `${h}%` }} className={`flex-1 rounded-[1px] ${live ? 'bg-[#3B82F6]' : 'bg-white/20'}`} />
                                        ))}
                                    </button>
                                    <p className="mt-1.5 text-[11px] break-words text-zinc-400 tabular-nums">
                                        {slot ? a.realStem(slot.file.name.split('.').pop()!.toUpperCase(), fileSize(slot.file.size)) : a.noStem}
                                    </p>
                                </div>
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <span title={slot?.sha} className="font-mono text-[11px] text-zinc-400 tabular-nums">
                                            {slot ? hex4(slot.sha) : '0x————'}
                                        </span>
                                        <button
                                            type="button"
                                            disabled={!slot}
                                            aria-label={a.copyAria(name)}
                                            onClick={() => slot && copy(name, slot.sha)}
                                            className={`text-[11px] font-medium transition disabled:opacity-40 ${copied === name ? 'text-emerald-400' : 'text-zinc-400 hover:text-white'}`}
                                        >
                                            {copied === name ? a.copied : a.copy}
                                        </button>
                                    </div>
                                    <label className={`block w-full cursor-pointer text-center focus-within:ring-2 focus-within:ring-[#2563EB] ${GHOST}`}>
                                        {slot ? a.replaceStem : a.upload}
                                        <input
                                            name="stems"
                                            type="file"
                                            accept="audio/*"
                                            aria-label={`${name} · ${a.replaceStem}`}
                                            className="sr-only"
                                            onChange={(e) => fillSlot(i, e.target.files?.[0] ?? null)}
                                        />
                                    </label>
                                </div>
                            </article>
                        );
                    })}
                </section>

                <section className={`${CARD} p-5`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h3 className="text-sm font-semibold text-white">{a.evidence}</h3>
                            <p className="mt-0.5 text-xs text-zinc-400">{a.evidenceSub}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy} onClick={() => void loadDemo('human')} className={GHOST}>
                                {t.plDemoHuman}
                            </button>
                            <button type="button" disabled={busy} onClick={() => void loadDemo('ai')} className={GHOST}>
                                {t.plDemoAi}
                            </button>
                        </div>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <label className="block">
                            <span className={LABEL}>{t.plOriginal}</span>
                            <input name="original" type="file" accept="audio/*" className={FILE_INPUT} />
                        </label>
                        <label className="block">
                            <span className={LABEL}>{t.plMaster}</span>
                            <input name="master" type="file" accept="audio/*" className={FILE_INPUT} />
                        </label>
                        <label className="block">
                            <span className={LABEL}>{t.plDaw}</span>
                            <input name="dawName" defaultValue={defaultDaw} placeholder="Ableton Live 12" className={INPUT} />
                        </label>
                        <label className="block">
                            <span className={LABEL}>{t.plDawFile}</span>
                            <input name="daw" type="file" accept=".als,.flp,.rpp,.zip,.logicx,.ptx" className={FILE_INPUT} />
                        </label>
                    </div>
                    <div className="mt-4 grid gap-3 text-sm text-zinc-300 lg:grid-cols-3">
                        <label className="flex items-start gap-2">
                            <input
                                type="checkbox"
                                checked={kycAt !== null}
                                onChange={(e) => setKycAt(e.target.checked ? new Date().toISOString() : null)}
                                className="mt-0.5 accent-[#2563EB]"
                            />
                            {t.plKyc}
                        </label>
                        <label className="flex items-start gap-2">
                            <input name="simulateAi" type="checkbox" className="mt-0.5 accent-[#2563EB]" />
                            {t.plSimAi}
                        </label>
                        <label className="flex items-start gap-2">
                            <input name="catalogConsent" type="checkbox" className="mt-0.5 accent-[#2563EB]" />
                            {t.plCatalogConsent}
                        </label>
                    </div>
                    {error && (
                        <p role="alert" className="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-300">
                            {error}
                        </p>
                    )}
                </section>
            </form>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section aria-live="polite" className={`${CARD} space-y-5 p-5 lg:col-span-7`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-white">{a.metrics}</h3>
                        {result && (
                            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${VERDICT_STYLE[result.verdict]}`}>{verdictLabel[result.verdict]}</span>
                        )}
                    </div>
                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {metrics.map(([k, v, sub, ok]) => (
                            <div key={k} className="rounded-lg border border-white/[0.06] bg-[#0F1117] p-3">
                                <dt className="text-[11px] text-zinc-500">{k}</dt>
                                <dd className={`mt-1 text-base font-semibold tabular-nums ${!result ? 'text-zinc-500' : ok ? 'text-emerald-400' : 'text-amber-400'}`}>{v}</dd>
                                <dd className="mt-0.5 text-[11px] text-zinc-400">{sub}</dd>
                            </div>
                        ))}
                    </dl>

                    {busy && (
                        <ol className="space-y-2">
                            {t.plSteps.map((label, i) => {
                                const shown = step < 0 ? -1 : DISPLAY_STEP[step];
                                const done = i < shown;
                                const active = i === shown;
                                return (
                                    <li key={label} className="flex items-center gap-3 text-sm">
                                        <span
                                            className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ring-1 ${
                                                done
                                                    ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30'
                                                    : active
                                                      ? 'cv-pulse bg-[#2563EB]/20 text-blue-200 ring-[#2563EB]/50'
                                                      : 'bg-white/[0.04] text-zinc-500 ring-white/10'
                                            }`}
                                        >
                                            {done ? '✓' : i + 1}
                                        </span>
                                        <span className={done || active ? 'text-zinc-100' : 'text-zinc-400'}>{label}</span>
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    {!busy && !result && <p className="text-sm text-zinc-400">{t.plEmpty}</p>}

                    <fieldset className="space-y-3 border-t border-white/[0.06] pt-5" disabled={!track || !onDeclare || declBusy}>
                        <legend className="sr-only">{a.decl}</legend>
                        <p aria-hidden="true" className="text-sm font-semibold text-white">
                            {a.decl}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {(
                                [
                                    ['original', a.origTitle, a.origSub],
                                    ['licensed', a.licTitle, a.licSub],
                                ] as const
                            ).map(([d, title, sub]) => (
                                <label
                                    key={d}
                                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${decl === d ? 'border-[#2563EB]/50 bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#0F1117] hover:border-white/20'}`}
                                >
                                    <input type="radio" name="proofDeclaration" checked={decl === d} onChange={() => void declare(d, null)} className="mt-0.5 accent-[#2563EB]" />
                                    <span className="min-w-0">
                                        <span className="block text-sm font-medium text-white">{title}</span>
                                        <span className="mt-0.5 block text-xs text-zinc-400">{sub}</span>
                                    </span>
                                </label>
                            ))}
                        </div>
                        {decl === 'licensed' && (
                            <div
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    attachReceipt(e.dataTransfer.files[0]);
                                }}
                                className="cv-fade flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-white/[0.15] bg-[#0F1117] p-3.5 text-xs"
                            >
                                {receipt ? (
                                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                        <FileCheck2 aria-hidden="true" className="size-4 text-emerald-400" />
                                        <span className="break-all text-zinc-100">{receipt.fileName}</span>
                                        {receipt.licenseId && <span className="text-emerald-300 tabular-nums">#{receipt.licenseId}</span>}
                                    </span>
                                ) : (
                                    <span className="text-zinc-400">{a.dropHint}</span>
                                )}
                                <span className="ml-auto flex flex-wrap gap-2">
                                    <label className={`cursor-pointer focus-within:ring-2 focus-within:ring-[#2563EB] ${GHOST}`}>
                                        {receipt ? a.replace : a.chooseFile}
                                        <input
                                            type="file"
                                            accept={PROOF_ACCEPT}
                                            aria-label={a.licTitle}
                                            className="sr-only"
                                            onChange={(e) => {
                                                attachReceipt(e.target.files?.[0]);
                                                e.target.value = '';
                                            }}
                                        />
                                    </label>
                                    {!receipt && track && (
                                        <button type="button" onClick={() => attachReceipt(demoSpliceReceipt(track.creatorName, track.entityType))} className={GHOST}>
                                            {a.demoReceipt}
                                        </button>
                                    )}
                                </span>
                            </div>
                        )}
                        {wrongReceipt && <p className="text-[11px] text-rose-400">{a.wrongType}</p>}
                        {track && onDeclare && (
                            <p role="status" className={`text-xs ${declSaved ? 'text-emerald-400' : 'text-amber-400'}`}>
                                {declSaved ? a.declSaved : a.declNeedsReceipt}
                            </p>
                        )}
                    </fieldset>

                    {result && (
                        <details className="border-t border-white/[0.06] pt-4">
                            <summary className="cursor-pointer text-sm font-medium text-zinc-300 hover:text-white">{a.report}</summary>
                            <div className="mt-4 space-y-4">
                                <p className="text-xs text-zinc-400 tabular-nums" title={t.plHumanScoreNote}>
                                    {t.plHumanScore}: {humanScore(result)}/100 · {result.c2paVerified ? t.plC2paYes : t.plC2paNo} · {t.plAiScore} {result.aiDetection?.trackScore ?? '—'}/100
                                    {result.aiDetection?.isSimulation ? ` ${t.plSimulated}` : ''}
                                </p>
                                {instrumental && (
                                    <p role="status" className="rounded-lg border border-white/[0.08] bg-[#0F1117] px-3 py-2 text-sm text-zinc-200">
                                        {NO_LYRICS[lang]}
                                    </p>
                                )}
                                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                                    {[
                                        ['SHA-256 demo', result.originalSha256Hash],
                                        ['SHA-256 master', result.masteredSha256Hash],
                                        [t.plStemCount, String(result.nullTest?.stems.length ?? 0)],
                                        [t.plNullTest, `${result.nullTest?.verdict ?? '—'} ${(result.nullTest?.targets ?? []).map((x) => `${x.label} ${x.nullDepthDb} dB`).join(' · ')}`],
                                        [t.plDawProject, result.dawProject?.details ?? t.plMissingVal],
                                        [t.plMetadata, result.metadata?.verdict ?? '—'],
                                        [t.plTimestamp, result.timestamp ? short(result.timestamp.entryDigest) : t.plNoKyc],
                                        [t.plCatalogRow, formatCatalogSummary(result.catalog, lang)],
                                        ...lyricsRow,
                                    ].map(([k, v]) => (
                                        <div key={k} className="min-w-0">
                                            <dt className="text-xs text-zinc-500">{k}</dt>
                                            <dd className="font-mono text-xs break-all text-zinc-200 tabular-nums">{v}</dd>
                                        </div>
                                    ))}
                                </dl>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div>
                                        <p className="text-xs text-zinc-500">{t.plChecklist}</p>
                                        <ul className="mt-1.5 space-y-1 text-sm">
                                            {[
                                                [(result.nullTest?.stems.length ?? 0) >= 4, t.plCheckStems(result.nullTest?.stems.length ?? 0)],
                                                [result.nullTest?.verdict === 'strong' || result.nullTest?.verdict === 'partial', t.plCheckNull],
                                                [!!result.dawProject?.structureValid, t.plCheckDaw],
                                                [result.c2paVerified, t.plCheckC2pa],
                                                [!!result.timestamp, t.plCheckKyc],
                                            ].map(([ok, label]) => (
                                                <li key={String(label)} className={`flex items-center gap-2 tabular-nums ${ok ? 'text-emerald-300' : 'text-zinc-500'}`}>
                                                    <span aria-hidden className="w-4 text-center">{ok ? '✓' : '–'}</span>
                                                    {label}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                    {track && (
                                        <div>
                                            <p className="text-xs text-zinc-500">{t.plSplits}</p>
                                            <p className="mt-1.5 text-sm text-zinc-300 tabular-nums">{t.plSplitsValue(track.splitPercent)}</p>
                                        </div>
                                    )}
                                </div>
                                <ul className="space-y-1.5">
                                    {reasons.map((r, i) => (
                                        <li key={`${r.code}-${i}`} className="flex items-start gap-2 text-sm text-zinc-300">
                                            <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${SEVERITY_DOT[r.severity]}`} />
                                            <span>
                                                <span className="font-mono text-xs text-zinc-500">{r.code}</span> {r.message}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {canLift && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void run({ reviewer: reviewer!, approvedAt: new Date().toISOString(), note: 'Aprobat din Proof Lab' })}
                                        className={BTN}
                                    >
                                        {t.plApprove(reviewer!)}
                                    </button>
                                )}
                            </div>
                        </details>
                    )}
                </section>

                <section aria-label={a.certTitle} className="flex flex-col justify-between space-y-4 rounded-xl border border-white/[0.1] bg-[#0F1117] p-5 lg:col-span-5">
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-white">{a.certTitle}</h3>
                            <span
                                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap uppercase ${
                                    verified ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400' : 'border-white/[0.1] bg-white/[0.04] text-zinc-400'
                                }`}
                            >
                                {verified ? a.sealed : a.unsealed}
                            </span>
                        </div>
                        <dl className="space-y-2.5 text-xs tabular-nums">
                            {certRows.map(([k, v, mono]) => (
                                <div key={k} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 border-b border-white/[0.06] pb-2.5 last:border-0">
                                    <dt className="text-zinc-500">{k}</dt>
                                    <dd className={`break-all text-zinc-100 ${mono ? 'font-mono text-[11px]' : ''}`}>{v}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                    <div className="space-y-2.5">
                        {certUrl && result ? (
                            <a href={certUrl} download={`${result.certificate.certificateId}.json`} className={`flex w-full items-center justify-center gap-2 ${SECONDARY}`}>
                                <Download aria-hidden="true" className="size-4" /> {a.downloadCert}
                            </a>
                        ) : (
                            <button type="button" disabled className={`flex w-full items-center justify-center gap-2 ${SECONDARY}`}>
                                <Download aria-hidden="true" className="size-4" /> {a.downloadCert}
                            </button>
                        )}
                        {onPitch && (
                            <button type="button" disabled={!track || !(verified || track.c2paVerified)} onClick={onPitch} className={`w-full ${BTN}`}>
                                {a.pitchVerified}
                            </button>
                        )}
                        {result && (
                            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-1">
                                <button type="button" onClick={() => copy('master', result.masteredSha256Hash)} className={LINK}>
                                    {copied === 'master' ? t.plCopied : t.plCopyHash}
                                </button>
                                <button
                                    type="button"
                                    className={LINK}
                                    onClick={() => {
                                        const rows: [string, string][] = [
                                            ['Certificate ID', result.certificate.certificateId],
                                            ['Track', track ? `${track.title} — ${track.creatorName} (${track.entityType})` : '—'],
                                            ['Status', verdictLabel[result.verdict]],
                                            [t.plHumanScore, `${humanScore(result)}/100`],
                                            ['SHA-256 master', result.masteredSha256Hash],
                                            ['SHA-256 demo', result.originalSha256Hash],
                                            [t.plNullTest, result.nullTest?.verdict ?? '—'],
                                            [t.plDawProject, result.dawProject?.details ?? t.plMissingVal],
                                            [t.plTimestamp, result.timestamp?.entryDigest ?? t.plNoKyc],
                                            ...lyricsRow,
                                        ];
                                        const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(result.certificate.certificateId)}</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:720px;margin:40px auto;color:#18181b}h1{font-size:20px;margin:0 0 4px}td{padding:6px 8px;border-bottom:1px solid #e4e4e7;vertical-align:top}td:first-child{color:#71717a;width:180px}code{font:12px ui-monospace,monospace;word-break:break-all}</style></head><body><h1>${escapeHtml(t.plCertTitle)}</h1><p>Issued ${new Date().toLocaleString()}</p><table>${rows.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><code>${escapeHtml(v)}</code></td></tr>`).join('')}</table><script>window.print()</script></body></html>`;
                                        downloadBlob(new Blob([html], { type: 'text/html' }), `${result.certificate.certificateId}-receipt.html`);
                                    }}
                                >
                                    {t.plReceipt}
                                </button>
                                <button
                                    type="button"
                                    className={LINK}
                                    onClick={() =>
                                        downloadBlob(
                                            new Blob([JSON.stringify(c2paManifest(result, track), null, 2)], { type: 'application/ld+json' }),
                                            `${result.certificate.certificateId}.c2pa.jsonld`,
                                        )
                                    }
                                >
                                    {t.plManifest}
                                </button>
                                {onSendToEscrow && track && (
                                    <button
                                        type="button"
                                        disabled={result.verdict === 'quarantined'}
                                        title={result.verdict === 'quarantined' ? t.plSendBlocked : undefined}
                                        onClick={onSendToEscrow}
                                        className={LINK}
                                    >
                                        {t.plSendEscrow}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
