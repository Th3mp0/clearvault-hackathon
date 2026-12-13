import { useEffect, useRef, useState } from 'react';
import { useLang } from '../../i18n';
import { NO_LYRICS, NO_LYRICS_REPORT } from '../../utils/lyricsSimilarity';
import type { VocalPresence } from '../../utils/vocalPresence';
import type { PitchSubmission } from '../../types';
import { formatCatalogSummary, type CatalogScanOutcome, type MatchKind } from './catalogscan';
import type { AudioVerificationResult, ReviewDecision, TimestampAttestation } from './interfaces';
import {
    buildC2paManifest,
    buildReceiptHtml,
    DISPLAY_STEP,
    downloadBlob,
    humanScore,
    shortHash,
    UI,
} from './proofHelpers';

type Props = {
    result: AudioVerificationResult | null;
    vocals: VocalPresence | null;
    certUrl: string | null;
    busy: boolean;
    step: number;
    reviewer?: string;
    track?: PitchSubmission | null;
    onSendToEscrow?: () => void;
    onApproveReview: (decision: ReviewDecision) => void;
};

interface TimelineHit {
    clipLabel: string;
    timeRange: string;
    startSec: number;
    score: number;
    trackLabel: string;
    refOffset: string | null;
    kind: MatchKind;
}

const fmtSec = (s: number): string => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

function extractCatalogTimeline(outcome: CatalogScanOutcome | null | undefined, ro: boolean): TimelineHit[] {
    if (!outcome || (outcome.state !== 'completed' && outcome.state !== 'partial')) return [];

    const hits: TimelineHit[] = [];
    for (const match of outcome.result.matches) {
        const trackLabel = [match.referenceTitle, match.referenceArtist].filter(Boolean).join(' – ') || match.referenceId;
        for (const seg of match.segments) {
            hits.push({
                clipLabel: seg.stem ? `Stem: ${seg.stem}` : ro ? 'Mix master' : 'Master mix',
                timeRange: `${fmtSec(seg.uploadStartSec)} – ${fmtSec(seg.uploadEndSec)}`,
                startSec: seg.uploadStartSec,
                score: Math.round(seg.score),
                trackLabel,
                refOffset: seg.refPlayOffsetSec !== null ? fmtSec(seg.refPlayOffsetSec) : null,
                kind: match.kind,
            });
        }
    }

    return hits.sort((a, b) => a.startSec - b.startSec || b.score - a.score);
}

function formatTsaHost(url?: string): string {
    if (!url) return 'TSA';
    try {
        return new URL(url).hostname;
    } catch {
        return url;
    }
}

function formatTimestampDisplay(ts: TimestampAttestation | null | undefined, noKycText: string, verbose = false): string {
    if (!ts) return noKycText;
    if (ts.trustLevel === 'rfc3161_tsa') {
        const host = verbose ? (ts.tsaAuthority ?? 'TSA') : formatTsaHost(ts.tsaAuthority);
        const time = ts.tsaCertifiedTime ?? ts.serverTime ?? ts.clientTime;
        const digest = verbose ? ts.entryDigest : shortHash(ts.entryDigest);
        return `RFC 3161 TSA · ${time} (${host}) · ${digest}`;
    }
    const digest = verbose ? ts.entryDigest : shortHash(ts.entryDigest);
    return `Local ECDSA · ${ts.clientTime} · ${digest}`;
}

export function ProofResultPanel({
    result,
    vocals,
    certUrl,
    busy,
    step,
    reviewer,
    track,
    onSendToEscrow,
    onApproveReview,
}: Props) {
    const { t, lang } = useLang();
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(copyTimer.current), []);

    if (!result) {
        return (
            <section aria-live="polite" className={`${UI.CARD} min-h-64`}>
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
            </section>
        );
    }

    const reasons = result.decision?.reasons ?? [];
    const canLift =
        !!reviewer &&
        result.verdict === 'needs_review' &&
        reasons.filter((r) => r.severity === 'review').every((r) => r.overridable);

    const instrumental = vocals?.verdict === 'NO_VOCALS';
    const lyricsRow: [string, string][] = instrumental
        ? [[lang === 'ro' ? 'Versuri' : 'Lyrics', NO_LYRICS_REPORT[lang]]]
        : [];
    const verdictLabel = { verified: t.plVerified, needs_review: t.plReview, quarantined: t.plQuarantined };
    const score = humanScore(result);
    const isTsaVerified = result.timestamp?.trustLevel === 'rfc3161_tsa';
    const catalogHits = extractCatalogTimeline(result.catalog, lang === 'ro');

    const handleCopyHash = () => {
        void navigator.clipboard?.writeText(result.masteredSha256Hash).then(() => {
            setCopied(true);
            window.clearTimeout(copyTimer.current);
            copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
        });
    };

    const handleDownloadReceipt = () => {
        const segmentRows: [string, string][] = catalogHits.map((hit, i) => [
            `${lang === 'ro' ? 'Segment ACRCloud' : 'ACRCloud Segment'} #${i + 1}`,
            `${hit.timeRange} (${hit.clipLabel}) → ${hit.score}% ${hit.trackLabel}${hit.refOffset ? ` @${hit.refOffset}` : ''}`,
        ]);
        const rows: [string, string][] = [
            ['Certificate ID', result.certificate.certificateId],
            ['Track', track ? `${track.title} — ${track.creatorName} (${track.entityType})` : '—'],
            ['Status', verdictLabel[result.verdict]],
            [t.plHumanScore, `${score}/100`],
            ['SHA-256 master', result.masteredSha256Hash],
            ['SHA-256 demo', result.originalSha256Hash],
            [t.plNullTest, result.nullTest?.verdict ?? '—'],
            [t.plDawProject, result.dawProject?.details ?? t.plMissingVal],
            [t.plTimestamp, formatTimestampDisplay(result.timestamp, t.plNoKyc, true)],
            [t.plCatalogRow, formatCatalogSummary(result.catalog, lang)],
            ...segmentRows,
            ...lyricsRow,
        ];
        const html = buildReceiptHtml(t.plCertTitle, result.certificate.certificateId, rows);
        downloadBlob(new Blob([html], { type: 'text/html' }), `${result.certificate.certificateId}-receipt.html`);
    };

    const handleDownloadManifest = () => {
        downloadBlob(
            new Blob([JSON.stringify(buildC2paManifest(result, track), null, 2)], { type: 'application/ld+json' }),
            `${result.certificate.certificateId}.c2pa.jsonld`,
        );
    };

    return (
        <section aria-live="polite" className={`${UI.CARD} min-h-64`}>
            <div className="cv-fade space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
                    <div className="min-w-0">
                        <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">{t.plCertTitle}</p>
                        <p className="mt-0.5 font-mono text-sm text-zinc-200 tabular-nums">{result.certificate.certificateId}</p>
                        {track && (
                            <p className="mt-1 text-sm text-zinc-300">
                                <span className="font-semibold text-white">{track.title}</span> · {track.creatorName} ·{' '}
                                {track.entityType === 'INDIVIDUAL' ? 'PF' : track.entityType}
                            </p>
                        )}
                    </div>
                    <div className="text-right" title={t.plHumanScoreNote}>
                        <p className="text-[11px] text-zinc-500">{t.plHumanScore}</p>
                        <p
                            className={`font-mono text-3xl font-bold tabular-nums ${
                                score >= 80 ? 'text-emerald-300' : score >= 50 ? 'text-amber-300' : 'text-red-300'
                            }`}
                        >
                            {score}
                            <span className="text-base text-zinc-500">/100</span>
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${UI.VERDICT_STYLE[result.verdict]}`}>
                        {verdictLabel[result.verdict]}
                    </span>
                    {isTsaVerified && (
                        <span className="rounded-full border border-blue-400/30 bg-blue-400/10 px-2.5 py-0.5 text-xs font-medium text-blue-300">
                            RFC 3161 TSA
                        </span>
                    )}
                    <span className="text-xs text-zinc-400 tabular-nums">
                        {result.c2paVerified ? t.plC2paYes : t.plC2paNo} · {t.plAiScore}{' '}
                        {result.aiDetection?.trackScore ?? '—'}/100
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
                        [
                            t.plNullTest,
                            `${result.nullTest?.verdict ?? '—'} ${(result.nullTest?.targets ?? [])
                                .map((x) => `${x.label} ${x.nullDepthDb} dB`)
                                .join(' · ')}`,
                        ],
                        [t.plDawProject, result.dawProject?.details ?? t.plMissingVal],
                        [t.plMetadata, result.metadata?.verdict ?? '—'],
                        [t.plTimestamp, formatTimestampDisplay(result.timestamp, t.plNoKyc, false)],
                        [t.plCatalogRow, formatCatalogSummary(result.catalog, lang)],
                        ...lyricsRow,
                    ].map(([k, v]) => (
                        <div key={k} className="min-w-0">
                            <dt className="text-xs text-zinc-500">{k}</dt>
                            <dd className="font-mono text-xs break-all text-zinc-200 tabular-nums">{v}</dd>
                        </div>
                    ))}
                </dl>

                {catalogHits.length > 0 && (
                    <div className="rounded-xl border border-white/[0.08] bg-[#121214] p-3.5">
                        <p className="text-xs font-medium text-zinc-400">
                            {lang === 'ro'
                                ? 'Potriviri detectate pe ferestre (ACRCloud)'
                                : 'Detected window matches (ACRCloud)'}
                        </p>
                        <ul className="mt-2.5 space-y-2 text-xs">
                            {catalogHits.map((hit, idx) => (
                                <li
                                    key={`${hit.startSec}-${hit.trackLabel}-${idx}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                                >
                                    <div className="min-w-0">
                                        <span className="font-mono text-zinc-300 tabular-nums">{hit.timeRange}</span>
                                        <span className="mx-2 text-zinc-600">·</span>
                                        <span className="text-zinc-400">{hit.clipLabel}</span>
                                        <p className="mt-0.5 truncate font-medium text-zinc-100">{hit.trackLabel}</p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                        {hit.refOffset && (
                                            <span
                                                title={lang === 'ro' ? 'Poziția în piesa de referință' : 'Position in reference track'}
                                                className="font-mono text-[11px] text-zinc-500 tabular-nums"
                                            >
                                                @{hit.refOffset}
                                            </span>
                                        )}
                                        <span
                                            className={`rounded-full border px-2 py-0.5 font-mono font-semibold tabular-nums ${
                                                hit.score >= 80
                                                    ? 'border-red-400/30 bg-red-400/10 text-red-300'
                                                    : hit.score >= 50
                                                      ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                                                      : 'border-white/15 bg-white/5 text-zinc-300'
                                            }`}
                                        >
                                            {hit.score}%
                                        </span>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                        <p className="text-xs text-zinc-500">{t.plChecklist}</p>
                        <ul className="mt-1.5 space-y-1 text-sm">
                            {[
                                [(result.nullTest?.stems.length ?? 0) >= 4, t.plCheckStems(result.nullTest?.stems.length ?? 0)],
                                [
                                    result.nullTest?.verdict === 'strong' || result.nullTest?.verdict === 'partial',
                                    t.plCheckNull,
                                ],
                                [!!result.dawProject?.structureValid, t.plCheckDaw],
                                [result.c2paVerified, t.plCheckC2pa],
                                [!!result.timestamp, t.plCheckKyc],
                            ].map(([ok, label]) => (
                                <li
                                    key={String(label)}
                                    className={`flex items-center gap-2 tabular-nums ${ok ? 'text-emerald-300' : 'text-zinc-500'}`}
                                >
                                    <span aria-hidden className="w-4 text-center">
                                        {ok ? '✓' : '–'}
                                    </span>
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
                            <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${UI.SEVERITY_DOT[r.severity]}`} />
                            <span>
                                <span className="font-mono text-xs text-zinc-500">{r.code}</span> {r.message}
                            </span>
                        </li>
                    ))}
                </ul>

                <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.08] pt-4">
                    <button
                        type="button"
                        onClick={handleCopyHash}
                        className={`${UI.GHOST} ${copied ? 'border-emerald-400/40 text-emerald-300' : ''}`}
                    >
                        {copied ? t.plCopied : t.plCopyHash}
                    </button>
                    {certUrl && (
                        <a href={certUrl} download={`${result.certificate.certificateId}.json`} className={UI.GHOST}>
                            {t.plDownload}
                        </a>
                    )}
                    <button type="button" className={UI.GHOST} onClick={handleDownloadReceipt}>
                        {t.plReceipt}
                    </button>
                    <button type="button" className={UI.GHOST} onClick={handleDownloadManifest}>
                        {t.plManifest}
                    </button>
                    {onSendToEscrow && track && (
                        <button
                            type="button"
                            disabled={result.verdict === 'quarantined'}
                            title={result.verdict === 'quarantined' ? t.plSendBlocked : undefined}
                            onClick={onSendToEscrow}
                            className={`${UI.BTN} ml-auto`}
                        >
                            {t.plSendEscrow}
                        </button>
                    )}
                    {canLift && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                                onApproveReview({
                                    reviewer: reviewer!,
                                    approvedAt: new Date().toISOString(),
                                    note: 'Aprobat din Proof Lab',
                                })
                            }
                            className={UI.BTN}
                        >
                            {t.plApprove(reviewer!)}
                        </button>
                    )}
                </div>
            </div>
        </section>
    );
}