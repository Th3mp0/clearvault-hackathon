import type { AudioVerificationResult, Verdict } from './interfaces';
import type { PitchSubmission } from '../../types';

export const UI = {
    CARD: 'rounded-2xl border border-white/[0.08] bg-[#18181B] p-5',
    LABEL: 'text-xs font-medium text-zinc-400',
    INPUT: 'mt-1.5 w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 text-sm text-zinc-100 [color-scheme:dark] placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none',
    FILE_INPUT:
        'mt-1.5 w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 text-sm text-zinc-100 [color-scheme:dark] placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-zinc-100',
    BTN: 'rounded-full bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60',
    GHOST: 'rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white disabled:opacity-60',
    VERDICT_STYLE: {
        verified: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
        needs_review: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
        quarantined: 'border-red-400/30 bg-red-400/10 text-red-300',
    } satisfies Record<Verdict, string>,
    SEVERITY_DOT: { block: 'bg-red-400', review: 'bg-amber-400', info: 'bg-zinc-500' } as const,
};

export const DISPLAY_STEP = [0, 1, 1, 2, 2, 3];

export const shortHash = (hash: string) => (hash ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : '—');

export const humanScore = (r: AudioVerificationResult) =>
    Math.max(0, Math.min(100, 100 - (r.aiDetection?.trackScore ?? 0) - 5 * r.evidenceGaps.length));

const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`;

export const DEMOS = {
    human: {
        original: 'demos/night-drive_demo.wav',
        master: 'demos/night-drive_master.wav',
        stems: ['drums', 'bass', 'lead', 'pad'].map((s) => `stems/night-drive_${s}.wav`),
        daw: 'demos/night-drive.rpp',
        dawName: 'REAPER 7',
    },
    ai: {
        original: 'demos/glass-hearts_ai_voice.wav',
        master: 'demos/glass-hearts_ai_voice.wav',
        stems: [],
        daw: null,
        dawName: '',
    },
} as const;

export async function fetchDemoFile(path: string): Promise<File> {
    const res = await fetch(AUDIO_BASE + path);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return new File([await res.blob()], path.split('/').pop()!, { type: res.headers.get('content-type') ?? '' });
}

export function setInputFiles(form: HTMLFormElement, name: string, files: File[]) {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
}

export function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function buildC2paManifest(r: AudioVerificationResult, track?: PitchSubmission | null) {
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
                data: {
                    actions: [
                        {
                            action: 'c2pa.created',
                            digitalSourceType:
                                r.verdict === 'verified'
                                    ? 'http://cv.iptc.org/newscodes/digitalsourcetype/humanEdits'
                                    : 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
                        },
                    ],
                },
            },
            { label: 'c2pa.hash.data', data: { alg: 'sha256', hash: r.masteredSha256Hash, name: 'jumbf manifest' } },
            {
                label: 'clearvault.proof',
                data: {
                    verdict: r.verdict,
                    humanAuthorshipScore: humanScore(r),
                    evidenceGaps: r.evidenceGaps,
                    nullTest: r.nullTest?.verdict,
                    daw: r.dawProject?.detectedDaw ?? null,
                },
            },
        ],
    };
}

const escapeHtml = (v: string) =>
    v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function buildReceiptHtml(title: string, certId: string, rows: [string, string][]): string {
    const tableRows = rows
        .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><code>${escapeHtml(v)}</code></td></tr>`)
        .join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(certId)}</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:720px;margin:40px auto;color:#18181b}h1{font-size:20px;margin:0 0 4px}td{padding:6px 8px;border-bottom:1px solid #e4e4e7;vertical-align:top}td:first-child{color:#71717a;width:180px}code{font:12px ui-monospace,monospace;word-break:break-all}</style></head><body><h1>${escapeHtml(title)}</h1><p>Issued ${new Date().toLocaleString()}</p><table>${tableRows}</table><script>window.print()</script></body></html>`;
}