import { useState } from 'react';
import { Briefcase, FlaskConical, Music2 } from 'lucide-react';
import CastingAndProofLab from './components/CastingAndProofLab';
import DealEscrowAndLegal from './components/DealEscrowAndLegal';
import AudioEngineAndTracer from './components/AudioEngineAndTracer';
import type { PitchSubmission, StemTrack, UserRole } from './types';

type View = 'casting' | 'deals';

const NAV = [
  { id: 'casting', label: 'Casting & Proof Lab', icon: FlaskConical },
  { id: 'deals', label: 'Deal Escrow & Legal', icon: Briefcase },
] as const;

const ROLES: Record<UserRole, string> = { LABEL_AR: 'Label A&R', CREATOR_B2B: 'Creator B2B' };

const stems = (seed: string): StemTrack[] =>
  (['Drums', 'Bass', 'Vocals', 'Synth'] as const).map((name, i) => ({
    id: `${seed}-${name.toLowerCase()}`,
    name,
    muted: false,
    solo: false,
    frequencyHz: [80, 55, 440, 220][i],
  }));

// shortcut: in-memory demo queue, replace with API data once submissions are persisted
const SEED: PitchSubmission[] = [
  {
    id: 'sub-001',
    briefId: 'brief-001',
    title: 'Night Drive (Demo)',
    creatorName: 'Andrei Pop',
    entityType: 'PFA',
    taxId: 'RO41234567',
    bpm: 124,
    sha256Hash: '9f2c1a7e4b0d3c8e5f6a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f6a',
    c2paVerified: true,
    isAiQuarantined: false,
    watermarkHexId: '0x7A3F19',
    priceEur: 1500,
    splitPercent: 50,
    status: 'AUDITION',
    stems: stems('sub-001'),
  },
  {
    id: 'sub-002',
    briefId: 'brief-001',
    title: 'Glass Hearts',
    creatorName: 'Studio Nord SRL',
    entityType: 'SRL',
    taxId: 'RO38765432',
    bpm: 98,
    sha256Hash: '1b4e7d0a3c6f9e2b5d8a1c4f7e0b3d6a9c2f5e8b1d4a7c0f3e6b9d2a5c8f1e4b',
    c2paVerified: false,
    isAiQuarantined: true,
    watermarkHexId: '0x2C8E04',
    priceEur: 900,
    splitPercent: 30,
    status: 'AUDITION',
    stems: stems('sub-002'),
  },
];

export default function App() {
  const [view, setView] = useState<View>('casting');
  const [role, setRole] = useState<UserRole>('LABEL_AR');
  const [submissions, setSubmissions] = useState(SEED);
  const [activeId, setActiveId] = useState<string | null>(SEED[0].id);
  const [isUnlockedMaster, setIsUnlockedMaster] = useState(false);

  const activeTrack = submissions.find((s) => s.id === activeId) ?? null;
  const updateStems = (trackId: string, updated: StemTrack[]) =>
    setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, stems: updated } : s)));
  const selectTrack = (id: string) => {
    setActiveId(id);
    setIsUnlockedMaster(false);
  };

  return (
    <div className="flex h-screen flex-col bg-[#121214] text-zinc-100 antialiased">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-white/[0.08] bg-zinc-900">
          <div className="flex h-16 items-center gap-2.5 px-5">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
            <span className="text-base font-bold tracking-tight text-white">ClearVault</span>
          </div>

          <nav className="space-y-1 px-3" aria-label="Modules">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-current={view === id ? 'page' : undefined}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                  view === id ? 'bg-[#222226] text-white' : 'text-zinc-400 hover:bg-[#222226]/60 hover:text-white'
                }`}
              >
                <Icon className={`size-4 ${view === id ? 'text-blue-400' : 'text-zinc-500'}`} />
                {label}
              </button>
            ))}
          </nav>

          <div className="mt-6 px-5 text-[11px] font-semibold tracking-widest text-zinc-500 uppercase">Queue</div>
          <ul className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto px-3">
            {submissions.map((s) => {
              const active = s.id === activeId;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => selectTrack(s.id)}
                    aria-current={active ? 'true' : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition-colors ${
                      active ? 'border-white/[0.08] bg-[#222226]' : 'border-transparent hover:bg-[#222226]/60'
                    }`}
                  >
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-lg ${active ? 'bg-[#2563EB] text-white' : 'bg-white/[0.06] text-zinc-400'}`}
                    >
                      <Music2 className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-white">{s.title}</span>
                      <span className="block truncate text-xs text-blue-400">{s.creatorName}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-zinc-300 tabular-nums">
                        {s.bpm} BPM
                      </span>
                      <span
                        title={s.isAiQuarantined ? 'AI quarantined' : s.c2paVerified ? 'C2PA verified' : 'Unverified'}
                        className={`size-2 rounded-full ${s.isAiQuarantined ? 'bg-rose-400' : s.c2paVerified ? 'bg-emerald-400' : 'bg-amber-300'}`}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-white/[0.08] p-4">
            <p className="mb-2 text-[11px] font-semibold tracking-widest text-zinc-500 uppercase">Workspace role</p>
            <div role="radiogroup" aria-label="Workspace role" className="flex gap-1.5">
              {(Object.entries(ROLES) as [UserRole, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={role === value}
                  onClick={() => setRole(value)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    role === value
                      ? 'border-[#2563EB] bg-[#2563EB] text-white'
                      : 'border-white/15 text-zinc-300 hover:border-white/30 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#121214] bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:24px_100%,96px_100%] px-8">
            <h1 className="text-lg font-bold tracking-tight text-white">{NAV.find((n) => n.id === view)?.label}</h1>
            <div className="flex items-center gap-2">
              {activeTrack && (
                <span
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                    activeTrack.isAiQuarantined
                      ? 'border-rose-500/20 bg-rose-500/10 text-rose-400'
                      : activeTrack.c2paVerified
                        ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                        : 'border-amber-500/20 bg-amber-500/10 text-amber-300'
                  }`}
                >
                  {activeTrack.isAiQuarantined ? 'AI Quarantined' : activeTrack.c2paVerified ? 'C2PA Verified' : 'Unverified'}
                </span>
              )}
              <span className="rounded-full border border-white/15 px-2.5 py-1 text-xs text-zinc-300">{ROLES[role]}</span>
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto">
            {view === 'casting' ? (
              <CastingAndProofLab />
            ) : (
              <DealEscrowAndLegal
                activeTrack={activeTrack}
                availableTracks={submissions}
                onSelectTrack={(t) => selectTrack(t.id)}
                onClearTrack={(trackId) => setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, status: 'CLEARED' } : s)))}
              />
            )}
          </main>
        </div>
      </div>

      <footer className="shrink-0 border-t border-white/[0.08] bg-zinc-900">
        <AudioEngineAndTracer
          activeTrack={activeTrack}
          isUnlockedMaster={isUnlockedMaster}
          onToggleUnlock={() => setIsUnlockedMaster((v) => !v)}
          onUpdateStems={updateStems}
        />
      </footer>
    </div>
  );
}
