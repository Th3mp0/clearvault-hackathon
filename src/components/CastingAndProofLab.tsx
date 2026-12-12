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
import { simulateAiDetection } from './ProofLab/aisimulation';
import { decide } from './ProofLab/decision';
import { certificateToJson, issueCertificate } from './ProofLab/certificate';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLang } from '../i18n';
import { scanCatalog } from './ProofLab/catalogscan';

export async function verifyAudioAndComputeProof(
    input: AudioVerificationInput,
    onStep: (step: number) => void = () => {},
): Promise<AudioVerificationResult> {
    const {
        originalMp3File, masteredFile, stemFiles, dawName, dawProjectFile,
        kycAccepted, kycAcceptedAt, simulateAiClone = false, reviewDecision = null,catalogScanConsent,
  simulateCatalogMatch = false,
  onCatalogProgress,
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
    const [nullTest, dawProject, metadata,catalog] = await Promise.all([
        runStemNullTest(stemFiles, [
            { label: 'original', file: originalMp3File },
            { label: 'master', file: masteredFile },
        ]),
        dawProjectFile ? analyzeDawProject(dawProjectFile) : Promise.resolve(null),
        scanMetadata([originalMp3File, masteredFile, ...stemFiles]),
        scanCatalog({
    master: masteredFile, stems: stemFiles,
    consent: catalogScanConsent, simulateMatch: simulateCatalogMatch,
    onProgress: onCatalogProgress,
  }),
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
        isAiQuarantined: decision.verdict === 'quarantined',
        catalog,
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
function formatCatalogSummary(catalog: AudioVerificationResult['catalog']): string {
    if (!catalog) return '—';
    if (catalog.state === 'skipped') return `Skipped (${catalog.reason})`;
    if (catalog.state === 'unavailable') {
        const err = catalog.errors?.[0];
        return `Unavailable: ${catalog.reason}${err ? ` — ${err}` : ''}`;
    }
    const matches = catalog.result.matches ?? [];
    if (matches.length === 0) {
        return `${catalog.state.toUpperCase()} · 0 matches (${catalog.result.clipsScanned} clips scanned)`;
    }
    return `${catalog.state.toUpperCase()} · ${matches.length} match(es): ${matches
        .map((m) => `${m.title} – ${m.artist} (${Math.round(m.score * 100)}%)`)
        .join(', ')}`;
}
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
    trackTitle?: string;
    defaultDaw?: string;
    onResult?: (result: AudioVerificationResult) => void;
};

// Ecranul Proof Lab: colectează dovezile și le trece prin verifyAudioAndComputeProof. `reviewer` doar pentru conturile Label.
export default function CastingAndProofLab({ reviewer, trackTitle, defaultDaw = '', onResult }: Props) {
    const { t } = useLang();
    const formRef = useRef<HTMLFormElement>(null);
    const runId = useRef(0);
    const [kycAt, setKycAt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [step, setStep] = useState(-1);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<AudioVerificationResult | null>(null);
    const [certUrl, setCertUrl] = useState<string | null>(null);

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
            const res = await verifyAudioAndComputeProof(
                {
                    originalMp3File,
                    masteredFile,
                    stems: [],
                    stemFiles: fd.getAll('stems').filter((f): f is File => f instanceof File && f.size > 0),
                    dawName: String(fd.get('dawName') ?? ''),
                    dawProjectFile: file('daw'),
                    kycAccepted: kyc !== null,
                    kycAcceptedAt: kyc,
                    simulateAiClone: fd.get('simulateAi') === 'on',
                    reviewDecision,
                    simulateCatalogMatch: false,
                    catalogScanConsent: true,
                    
                },
                (i) => id === runId.current && setStep(i),
            );
            if (id !== runId.current) return;
            setResult(res);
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
                                const done = busy && i < step;
                                const active = busy && i === step;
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
                        <div className="flex flex-wrap items-center gap-3">
                            <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${VERDICT_STYLE[result.verdict]}`}>
                                {verdictLabel[result.verdict]}
                            </span>
                            <span className="text-xs text-zinc-400 tabular-nums">
                                {result.c2paVerified ? t.plC2paYes : t.plC2paNo} · {t.plAiScore} {result.aiDetection?.trackScore ?? '—'}/100
                                {result.aiDetection?.isSimulation ? ` ${t.plSimulated}` : ''}
                            </span>
                        </div>

                        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                            {[
                                ['SHA-256 demo', result.originalSha256Hash],
                                ['SHA-256 master', result.masteredSha256Hash],
                                [t.plStemCount, String(result.nullTest?.stems.length ?? 0)],
                                [t.plNullTest, `${result.nullTest?.verdict ?? '—'} ${(result.nullTest?.targets ?? []).map((x) => `${x.label} ${x.nullDepthDb} dB`).join(' · ')}`],
                                [t.plDawProject, result.dawProject?.details ?? t.plMissingVal],
                                [t.plMetadata, result.metadata?.verdict ?? '—'],
                                [t.plTimestamp, result.timestamp ? short(result.timestamp.entryDigest) : t.plNoKyc],
                                ['Catalog Scan (ACRCloud)', formatCatalogSummary(result.catalog)],
                            ].map(([k, v]) => (
                                <div key={k} className="min-w-0">
                                    <dt className="text-xs text-zinc-500">{k}</dt>
                                    <dd className="font-mono text-xs break-all text-zinc-200 tabular-nums">{v}</dd>
                                </div>
                            ))}
                        </dl>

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
                            <span className="font-mono text-xs text-zinc-400">{result.certificate?.certificateId}</span>
                            {certUrl && (
                                <a href={certUrl} download={`${result.certificate.certificateId}.json`} className={GHOST}>
                                    {t.plDownload}
                                </a>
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
