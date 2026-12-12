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
    <div className="flex h-screen flex-col bg-zinc-50 text-zinc-900 antialiased">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-60 shrink-0 flex-col border-r border-zinc-200 bg-white">
          <div className="flex h-14 items-center gap-2 border-b border-zinc-200 px-4">
            <span className="grid size-6 place-items-center rounded-md bg-indigo-600 text-xs font-semibold text-white">CV</span>
            <span className="text-sm font-semibold tracking-tight">ClearVault</span>
          </div>

          <nav className="space-y-0.5 p-2" aria-label="Modules">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-current={view === id ? 'page' : undefined}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm ${
                  view === id ? 'bg-zinc-100 font-medium text-zinc-900' : 'text-zinc-600 hover:bg-zinc-100/70 hover:text-zinc-900'
                }`}
              >
                <Icon className={`size-4 ${view === id ? 'text-indigo-600' : 'text-zinc-400'}`} />
                {label}
              </button>
            ))}
          </nav>

          <div className="mt-4 px-4 text-xs font-medium uppercase tracking-wide text-zinc-400">Queue</div>
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
            {submissions.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => selectTrack(s.id)}
                  aria-current={s.id === activeId ? 'true' : undefined}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm ${
                    s.id === activeId ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-600 hover:bg-zinc-100/70'
                  }`}
                >
                  <Music2 className="size-4 shrink-0 text-zinc-400" />
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  <span
                    title={s.isAiQuarantined ? 'AI quarantined' : s.c2paVerified ? 'C2PA verified' : 'Unverified'}
                    className={`size-1.5 shrink-0 rounded-full ${
                      s.isAiQuarantined ? 'bg-red-500' : s.c2paVerified ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                </button>
              </li>
            ))}
          </ul>

          <label className="border-t border-zinc-200 p-3 text-xs text-zinc-500">
            Workspace role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900"
            >
              {Object.entries(ROLES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-6">
            <h1 className="text-sm font-medium">{NAV.find((n) => n.id === view)?.label}</h1>
            <span className="rounded-full border border-zinc-200 px-2.5 py-0.5 text-xs text-zinc-600">{ROLES[role]}</span>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto">
            {view === 'casting' ? <CastingAndProofLab /> : <DealEscrowAndLegal />}
          </main>
        </div>
      </div>

      <footer className="shrink-0 border-t border-zinc-200 bg-white">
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
