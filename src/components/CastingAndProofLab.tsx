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
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLang } from '../i18n';
import { NO_LYRICS, NO_LYRICS_REPORT } from '../utils/lyricsSimilarity';
import { analyzeVocalPresence, type VocalPresence } from '../utils/vocalPresence';
import type { PitchSubmission } from '../types';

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

const CARD = 'rounded-2xl border border-white/[0.08] bg-[#18181B] p-5';
const LABEL = 'text-xs font-medium text-zinc-400';
const INPUT =
    'mt-1.5 w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 text-sm text-zinc-100 [color-scheme:dark] placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none';
const FILE_INPUT = `${INPUT} file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-zinc-100`;
const BTN =
    'rounded-full bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60';
const GHOST =
    'rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white disabled:opacity-60';
const VERDICT_STYLE: Record<Verdict, string> = {
    verified: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    needs_review: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
    quarantined: 'border-red-400/30 bg-red-400/10 text-red-300',
};
const SEVERITY_DOT = { block: 'bg-red-400', review: 'bg-amber-400', info: 'bg-zinc-500' } as const;

const short = (hash: string) => (hash ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : '—');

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

type Props = {
    reviewer?: string;
    track?: PitchSubmission | null;
    defaultDaw?: string;
    onResult?: (result: AudioVerificationResult) => void;
    onSendToEscrow?: () => void;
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
export default function CastingAndProofLab({ reviewer, track, defaultDaw = '', onResult, onSendToEscrow }: Props) {
    const trackTitle = track?.title;
    const { t, lang } = useLang();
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
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<number | undefined>(undefined);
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
            setInputFiles(form, 'stems', stems);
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

    const reasons = result?.decision?.reasons ?? [];
    const canLift =
        !!reviewer &&
        result?.verdict === 'needs_review' &&
        reasons.filter((r) => r.severity === 'review').every((r) => r.overridable);
    const instrumental = vocals?.verdict === 'NO_VOCALS';
    const lyricsRow: [string, string][] = instrumental ? [[lang === 'ro' ? 'Versuri' : 'Lyrics', NO_LYRICS_REPORT[lang]]] : [];
    const verdictLabel = { verified: t.plVerified, needs_review: t.plReview, quarantined: t.plQuarantined };

    return (
        <div className="cv-fade grid gap-6 p-6 text-zinc-100 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <form ref={formRef} onSubmit={onSubmit} onChange={reset} className={`${CARD} space-y-4 self-start`}>
                <div>
                    <h2 className="text-base font-semibold">{t.plTitle}</h2>
                    <p className="mt-1 text-xs text-zinc-400">{t.plSub}</p>
                    {trackTitle && (
                        <p className="mt-2 text-xs text-zinc-400">
                            {t.plFor}: <span className="font-semibold text-blue-300">{trackTitle}</span>
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => void loadDemo('human')} className={GHOST}>
                        {t.plDemoHuman}
                    </button>
                    <button type="button" disabled={busy} onClick={() => void loadDemo('ai')} className={GHOST}>
                        {t.plDemoAi}
                    </button>
                </div>
                <label className="block">
                    <span className={LABEL}>{t.plOriginal}</span>
                    <input name="original" type="file" accept="audio/*" className={FILE_INPUT} />
                </label>
                <label className="block">
                    <span className={LABEL}>{t.plMaster}</span>
                    <input name="master" type="file" accept="audio/*" className={FILE_INPUT} />
                </label>
                <label className="block">
                    <span className={LABEL}>{t.plStems}</span>
                    <input name="stems" type="file" accept="audio/*" multiple className={FILE_INPUT} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                        <span className={LABEL}>{t.plDaw}</span>
                        <input name="dawName" defaultValue={defaultDaw} placeholder="Ableton Live 12" className={INPUT} />
                    </label>
                    <label className="block">
                        <span className={LABEL}>{t.plDawFile}</span>
                        <input name="daw" type="file" accept=".als,.flp,.rpp,.zip,.logicx,.ptx" className={FILE_INPUT} />
                    </label>
                </div>
                <label className="flex items-start gap-2 text-sm text-zinc-300">
                    <input
                        type="checkbox"
                        checked={kycAt !== null}
                        onChange={(e) => setKycAt(e.target.checked ? new Date().toISOString() : null)}
                        className="mt-0.5 accent-[#2563EB]"
                    />
                    {t.plKyc}
                </label>
                <label className="flex items-center gap-2 text-sm text-zinc-300">
                    <input name="simulateAi" type="checkbox" className="accent-[#2563EB]" />
                    {t.plSimAi}
                </label>
                <label className="flex items-start gap-2 text-sm text-zinc-300">
                    <input name="catalogConsent" type="checkbox" className="mt-0.5 accent-[#2563EB]" />
                    {t.plCatalogConsent}
                </label>
                {error && (
                    <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-300">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={busy} className={`${BTN} w-full`}>
                    {busy ? t.plRunning : t.plRun}
                </button>
            </form>

            <section aria-live="polite" className={`${CARD} min-h-64`}>
                {!result ? (
                    <div>
                        <h3 className="text-sm font-semibold text-white">{t.plWhatYouGet}</h3>
                        <ol className="mt-3 space-y-2">
                            {t.plSteps.map((label, i) => {
                                const shown = step < 0 ? -1 : DISPLAY_STEP[step];
                                const done = busy && i < shown;
                                const active = busy && i === shown;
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
                        {!busy && <p className="mt-5 text-sm text-zinc-400">{t.plEmpty}</p>}
                    </div>
                ) : (
                    <div className="cv-fade space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
                            <div className="min-w-0">
                                <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">{t.plCertTitle}</p>
                                <p className="mt-0.5 font-mono text-sm text-zinc-200 tabular-nums">{result.certificate.certificateId}</p>
                                {track && (
                                    <p className="mt-1 text-sm text-zinc-300">
                                        <span className="font-semibold text-white">{track.title}</span> · {track.creatorName} · {track.entityType === 'INDIVIDUAL' ? 'PF' : track.entityType}
                                    </p>
                                )}
                            </div>
                            <div className="text-right" title={t.plHumanScoreNote}>
                                <p className="text-[11px] text-zinc-500">{t.plHumanScore}</p>
                                <p className={`font-mono text-3xl font-bold tabular-nums ${humanScore(result) >= 80 ? 'text-emerald-300' : humanScore(result) >= 50 ? 'text-amber-300' : 'text-red-300'}`}>
                                    {humanScore(result)}<span className="text-base text-zinc-500">/100</span>
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${VERDICT_STYLE[result.verdict]}`}>
                                {verdictLabel[result.verdict]}
                            </span>
                            <span className="text-xs text-zinc-400 tabular-nums">
                                {result.c2paVerified ? t.plC2paYes : t.plC2paNo} · {t.plAiScore} {result.aiDetection?.trackScore ?? '—'}/100
                                {result.aiDetection?.isSimulation ? ` ${t.plSimulated}` : ''}
                            </span>
                        </div>

                        {instrumental && (
                            <p role="status" className="rounded-xl border border-white/[0.08] bg-[#121214] px-3 py-2 text-sm text-zinc-200">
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

                        <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.08] pt-4">
                            <button
                                type="button"
                                onClick={() => {
                                    void navigator.clipboard?.writeText(result.masteredSha256Hash).then(() => {
                                        setCopied(true);
                                        window.clearTimeout(copyTimer.current);
                                        copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
                                    });
                                }}
                                className={`${GHOST} ${copied ? 'border-emerald-400/40 text-emerald-300' : ''}`}
                            >
                                {copied ? t.plCopied : t.plCopyHash}
                            </button>
                            {certUrl && (
                                <a href={certUrl} download={`${result.certificate.certificateId}.json`} className={GHOST}>
                                    {t.plDownload}
                                </a>
                            )}
                            <button
                                type="button"
                                className={GHOST}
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
                                className={GHOST}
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
                                    className={`${BTN} ml-auto`}
                                >
                                    {t.plSendEscrow}
                                </button>
                            )}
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
                    </div>
                )}
            </section>
        </div>
    );
}
