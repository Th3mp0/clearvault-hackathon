import type { FormEvent, RefObject } from 'react';
import { useLang } from '../../i18n';
import { DEMOS, UI } from './proofHelpers';

type Props = {
    formRef: RefObject<HTMLFormElement | null>;
    trackTitle?: string;
    defaultDaw: string;
    kycAt: string | null;
    busy: boolean;
    error: string | null;
    onKycChange: (iso: string | null) => void;
    onLoadDemo: (kind: keyof typeof DEMOS) => void;
    onSubmit: (e: FormEvent) => void;
    onFormChange: () => void;
};

export function ProofEvidenceForm({
    formRef,
    trackTitle,
    defaultDaw,
    kycAt,
    busy,
    error,
    onKycChange,
    onLoadDemo,
    onSubmit,
    onFormChange,
}: Props) {
    const { t } = useLang();

    return (
        <form ref={formRef} onSubmit={onSubmit} onChange={onFormChange} className={`${UI.CARD} space-y-4 self-start`}>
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
                <button type="button" disabled={busy} onClick={() => onLoadDemo('human')} className={UI.GHOST}>
                    {t.plDemoHuman}
                </button>
                <button type="button" disabled={busy} onClick={() => onLoadDemo('ai')} className={UI.GHOST}>
                    {t.plDemoAi}
                </button>
            </div>

            <label className="block">
                <span className={UI.LABEL}>{t.plOriginal}</span>
                <input name="original" type="file" accept="audio/*" className={UI.FILE_INPUT} />
            </label>

            <label className="block">
                <span className={UI.LABEL}>{t.plMaster}</span>
                <input name="master" type="file" accept="audio/*" className={UI.FILE_INPUT} />
            </label>

            <label className="block">
                <span className={UI.LABEL}>{t.plStems}</span>
                <input name="stems" type="file" accept="audio/*" multiple className={UI.FILE_INPUT} />
            </label>

            <div className="grid grid-cols-2 gap-3">
                <label className="block">
                    <span className={UI.LABEL}>{t.plDaw}</span>
                    <input name="dawName" defaultValue={defaultDaw} placeholder="Ableton Live 12" className={UI.INPUT} />
                </label>
                <label className="block">
                    <span className={UI.LABEL}>{t.plDawFile}</span>
                    <input name="daw" type="file" accept=".als,.flp,.rpp,.zip,.logicx,.ptx" className={UI.FILE_INPUT} />
                </label>
            </div>

            <label className="flex items-start gap-2 text-sm text-zinc-300">
                <input
                    type="checkbox"
                    checked={kycAt !== null}
                    onChange={(e) => onKycChange(e.target.checked ? new Date().toISOString() : null)}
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

            <button type="submit" disabled={busy} className={`${UI.BTN} w-full`}>
                {busy ? t.plRunning : t.plRun}
            </button>
        </form>
    );
}