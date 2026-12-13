import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLang } from '../i18n';
import { analyzeVocalPresence, type VocalPresence } from '../utils/vocalPresence';
import type { PitchSubmission } from '../types';
import { certificateToJson } from './ProofLab/certificate';
import type { AudioVerificationResult, ReviewDecision } from './ProofLab/interfaces';
import { DEMOS, fetchDemoFile, setInputFiles } from './ProofLab/proofHelpers';
import { ProofEvidenceForm } from './ProofLab/ProofEvidenceForm';
import { ProofResultPanel } from './ProofLab/ProofResultPanel';
import { verifyAudioAndComputeProof } from './ProofLab/verifyPipeline';

export { verifyAudioAndComputeProof };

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

export default function CastingAndProofLab({ reviewer, track, defaultDaw = '', onResult, onSendToEscrow }: Props) {
    const { t } = useLang();
    const formRef = useRef<HTMLFormElement>(null);
    const runId = useRef(0);

    const [kycAt, setKycAt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [step, setStep] = useState(-1);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<AudioVerificationResult | null>(null);
    const [vocals, setVocals] = useState<VocalPresence | null>(null);
    const [certUrl, setCertUrl] = useState<string | null>(null);

    useEffect(() => () => {
        if (certUrl) URL.revokeObjectURL(certUrl);
    }, [certUrl]);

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
            const vocalsPromise = analyzeVocalPresence(
                masteredFile,
                stemFiles.find((f) => /voc|vox|sing/i.test(f.name)),
            ).catch(() => null);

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

    return (
        <div className="cv-fade grid gap-6 p-6 text-zinc-100 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <ProofEvidenceForm
                formRef={formRef}
                trackTitle={track?.title}
                defaultDaw={defaultDaw}
                kycAt={kycAt}
                busy={busy}
                error={error}
                onKycChange={setKycAt}
                onLoadDemo={(kind) => void loadDemo(kind)}
                onSubmit={onSubmit}
                onFormChange={reset}
            />
            <ProofResultPanel
                result={result}
                vocals={vocals}
                certUrl={certUrl}
                busy={busy}
                step={step}
                reviewer={reviewer}
                track={track}
                onSendToEscrow={onSendToEscrow}
                onApproveReview={(decision) => void run(decision)}
            />
        </div>
    );
}