import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Briefcase, Building2, Disc3, FlaskConical, Mic, Pause, Play, Plus, X } from 'lucide-react';
import DealEscrowAndLegal from './components/DealEscrowAndLegal';
import AudioEngineAndTracer, { transport } from './components/AudioEngineAndTracer';
import type { CastingBrief, PitchSubmission, StemTrack, UserRole } from './types';

type View = 'catalog' | 'casting' | 'deals';
type Entity = PitchSubmission['entityType'];
type Account = { name: string; role: UserRole; entity: Entity };
type RowAction = { label: string; view: View };

const ROLE_BADGE: Record<UserRole, string> = { LABEL_AR: 'LABEL', CREATOR_B2B: 'ARTIST' };
const ENTITY_LABEL: Record<Entity, string> = { INDIVIDUAL: 'Persoană Fizică', PFA: 'PFA', SRL: 'SRL' };

const ROLE_CARDS = [
  {
    role: 'LABEL_AR',
    title: 'Label / Sync Agency',
    blurb: 'Creează castinguri, audiază demo-uri protejate și închide contracte Escrow',
    icon: Building2,
    demo: { name: 'Northbeam Records', entity: 'SRL' },
  },
  {
    role: 'CREATOR_B2B',
    title: 'Artist / Producer',
    blurb: 'Aplică la castinguri, protejează-ți stem-urile cu C2PA și încasează split-uri',
    icon: Mic,
    demo: { name: 'Andrei Pop', entity: 'PFA' },
  },
] as const;

const NAV = [
  { id: 'catalog', icon: Disc3, label: { LABEL_AR: 'Castings & Catalog', CREATOR_B2B: 'Open Castings' } },
  { id: 'casting', icon: FlaskConical, label: { LABEL_AR: 'Casting & Proof Lab', CREATOR_B2B: 'Proof Lab & Stems' } },
  { id: 'deals', icon: Briefcase, label: { LABEL_AR: 'Deal Escrow & Legal', CREATOR_B2B: 'Deals & Payouts' } },
] as const;

type Filter = { id: string; label: string; test: (s: PitchSubmission, unlocked: boolean) => boolean };

const FILTERS: Filter[] = [
  { id: 'all', label: 'All Pitches', test: () => true },
  { id: 'c2pa', label: 'C2PA Verified', test: (s) => s.c2paVerified },
  { id: 'ai', label: 'AI Quarantined', test: (s) => s.isAiQuarantined },
  { id: 'protected', label: 'Protected', test: (s, unlocked) => s.status !== 'CLEARED' && !unlocked },
  { id: 'unlocked', label: 'Master Unlocked', test: (s, unlocked) => s.status === 'CLEARED' || unlocked },
];

const ARTWORK = [
  'from-[#1E3A8A] via-[#172554] to-[#0B0B0F] text-blue-200',
  'from-[#78350F] via-[#451A03] to-[#0B0B0F] text-amber-200',
  'from-[#3F3F46] via-[#1C1C21] to-[#0B0B0F] text-zinc-100',
  'from-[#2563EB] via-[#1E1B4B] to-[#0B0B0F] text-white',
];

const PILL = 'shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-zinc-300 tabular-nums';
const GHOST_BTN =
  'rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white';
const INPUT =
  'mt-1.5 w-full rounded-xl border border-white/15 bg-[#121214] px-3 py-2 text-sm text-white [color-scheme:dark] placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none';
const COBALT_BTN =
  'rounded-full bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60';

const EUR = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

const WAVE_BARS = 90;

const hashCode = (str: string) => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

// Stable per-track bar heights (seeded from the track hash), so rows don't reshuffle between renders.
const waveform = (seed: string) => {
  let x = hashCode(seed) >>> 0 || 1;
  return Array.from({ length: WAVE_BARS }, (_, i) => {
    x = (x * 1103515245 + 12345) >>> 0;
    const swell = 0.55 + 0.45 * Math.sin((i / WAVE_BARS) * Math.PI * 3);
    return Math.round(20 + 80 * swell * (0.45 + ((x >>> 16) % 1000) / 1800));
  });
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

const stems = (seed: string): StemTrack[] =>
  (['Drums', 'Bass', 'Vocals', 'Synth'] as const).map((name, i) => ({
    id: `${seed}-${name.toLowerCase()}`,
    name,
    muted: false,
    solo: false,
    frequencyHz: [80, 55, 440, 220][i],
  }));

// The hash fingerprints the real file; without one it fingerprints the submission itself.
async function pitchFor(brief: CastingBrief, account: Account, title: string, bpm: number, file: File | null, audioUrl?: string) {
  const bytes = file ? await file.arrayBuffer() : new TextEncoder().encode(`${account.name}:${title}:${Date.now()}`);
  const sha = hex(await crypto.subtle.digest('SHA-256', bytes));
  const id = `pitch-${sha.slice(0, 10)}-${Date.now()}`;
  const pitch: PitchSubmission = {
    id,
    briefId: brief.id,
    title,
    creatorName: account.name,
    entityType: account.entity,
    taxId: '',
    bpm,
    audioUrl,
    sha256Hash: sha,
    c2paVerified: false,
    isAiQuarantined: false,
    watermarkHexId: `0x${sha.slice(0, 6).toUpperCase()}`,
    priceEur: brief.budgetEur,
    splitPercent: brief.splitPercent,
    status: 'AUDITION',
    stems: stems(id),
  };
  return pitch;
}

// shortcut: in-memory demo data, replace with API data once castings and submissions are persisted
const SEED_CASTINGS: CastingBrief[] = [
  {
    id: 'brief-001',
    labelName: 'Northbeam Records',
    title: 'Night-time car commercial',
    genre: 'Synthwave, Electronic',
    targetBpm: 120,
    budgetEur: 1500,
    dealType: 'ROYALTY_SPLIT',
    splitPercent: 50,
    deadline: '2027-01-15',
  },
  {
    id: 'brief-002',
    labelName: 'Halcyon Sync Agency',
    title: 'Indie film trailer — emotional build',
    genre: 'Cinematic, Ambient',
    targetBpm: 95,
    budgetEur: 900,
    dealType: 'ROYALTY_SPLIT',
    splitPercent: 30,
    deadline: '2027-02-01',
  },
];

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
    briefId: 'brief-002',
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
  const [account, setAccount] = useState<Account | null>(null);
  const [view, setView] = useState<View>('catalog');
  const [castings, setCastings] = useState(SEED_CASTINGS);
  const [submissions, setSubmissions] = useState(SEED);
  const [activeId, setActiveId] = useState<string | null>(SEED[0].id);
  const [isUnlockedMaster, setIsUnlockedMaster] = useState(false);

  const activeTrack = submissions.find((s) => s.id === activeId) ?? null;
  const updateStems = (trackId: string, updated: StemTrack[]) =>
    setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, stems: updated } : s)));
  const selectTrack = (id: string) => {
    if (id === activeId) return;
    setActiveId(id);
    setIsUnlockedMaster(false);
  };
  const openModule = (id: string, next: View) => {
    selectTrack(id);
    setView(next);
  };
  // Submitted demos stay playable across views and accounts, so their object URLs live as long as the app.
  const uploadUrls = useRef<string[]>([]);
  useEffect(() => {
    const urls = uploadUrls.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const submitPitch = async (brief: CastingBrief, title: string, bpm: number, file: File | null) => {
    if (!account) return;
    const url = file ? URL.createObjectURL(file) : undefined;
    try {
      const pitch = await pitchFor(brief, account, title, bpm, file, url);
      if (url) uploadUrls.current.push(url);
      setSubmissions((prev) => [pitch, ...prev]);
    } catch (e) {
      if (url) URL.revokeObjectURL(url);
      throw e;
    }
  };

  if (!account) {
    return (
      <Onboarding
        onCreate={(a) => {
          setAccount(a);
          setView('catalog');
        }}
      />
    );
  }

  const isLabel = account.role === 'LABEL_AR';
  const listProps = { activeId, onSelect: selectTrack, onOpen: openModule };

  return (
    <div className="flex h-screen flex-col bg-[#121214] text-zinc-100 antialiased">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-white/[0.08] bg-zinc-900">
          <div className="flex h-16 items-center gap-2.5 px-5">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
            <span className="text-base font-bold tracking-tight text-white">ClearVault</span>
          </div>

          <nav className="space-y-1 px-3" aria-label="Modules">
            {NAV.map(({ id, label, icon: Icon }, i) => (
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
                <span className="flex-1 text-left">
                  {i + 1}. {label[account.role]}
                </span>
                {id === 'catalog' && (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 tabular-nums">
                    {isLabel ? submissions.length : castings.length}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="mt-auto border-t border-white/[0.08] p-4">
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[#222226] text-xs font-bold text-white ring-1 ring-white/10"
              >
                {initials(account.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">{account.name}</p>
                <p className="text-[11px] text-zinc-400">{ENTITY_LABEL[account.entity]}</p>
              </div>
              <RoleBadge role={account.role} />
            </div>
            <button type="button" onClick={() => setAccount(null)} className={`mt-3 w-full ${GHOST_BTN}`}>
              Switch Account
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#121214] bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:24px_100%,96px_100%] px-8">
            <h1 className="text-lg font-bold tracking-tight text-white">{NAV.find((n) => n.id === view)?.label[account.role]}</h1>
            <div className="flex items-center gap-2">
              {activeTrack && <StatusPill s={activeTrack} className="px-2.5 py-1 text-xs" />}
              <RoleBadge role={account.role} />
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto">
            {view === 'catalog' ? (
              isLabel ? (
                <LabelCatalog
                  labelName={account.name}
                  castings={castings}
                  tracks={submissions}
                  isUnlockedMaster={isUnlockedMaster}
                  onCreateCasting={(c) => setCastings((prev) => [c, ...prev])}
                  {...listProps}
                />
              ) : (
                <ArtistCastings account={account} castings={castings} tracks={submissions} onSubmitPitch={submitPitch} {...listProps} />
              )
            ) : view === 'casting' ? (
              // shortcut: CastingAndProofLab now exports only verifyAudioAndComputeProof (no UI yet); mount its UI here once the colleague ships one
              <div className="p-6 text-zinc-600">Modul Casting &amp; C2PA Proof Lab (Persoana 2)</div>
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

function RoleBadge({ role }: { role: UserRole }) {
  return (
    <span
      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-widest ${
        role === 'LABEL_AR' ? 'border-blue-500/30 bg-[#2563EB]/15 text-blue-300' : 'border-white/15 bg-white/[0.06] text-zinc-200'
      }`}
    >
      {ROLE_BADGE[role]}
    </span>
  );
}

function StatusPill({ s, className = 'px-2 py-0.5 text-[11px]' }: { s: PitchSubmission; className?: string }) {
  return (
    <span
      className={`shrink-0 rounded-full border font-medium ${className} ${
        s.isAiQuarantined
          ? 'border-rose-500/20 bg-rose-500/10 text-rose-400'
          : s.c2paVerified
            ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
            : 'border-amber-500/20 bg-amber-500/10 text-amber-300'
      }`}
    >
      {s.isAiQuarantined ? 'AI Quarantined' : s.c2paVerified ? 'C2PA Verified' : 'Unverified'}
    </span>
  );
}

// ---- Onboarding --------------------------------------------------------------

function Onboarding({ onCreate }: { onCreate: (account: Account) => void }) {
  const [role, setRole] = useState<UserRole>('LABEL_AR');
  const [name, setName] = useState('');
  const [entity, setEntity] = useState<Entity>('SRL');

  const quickDemo = () => {
    const { demo } = ROLE_CARDS.find((c) => c.role === role) ?? ROLE_CARDS[0];
    setName(demo.name);
    setEntity(demo.entity);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onCreate({ name: name.trim(), role, entity });
  };

  return (
    <div className="grid min-h-screen place-items-center bg-[#121214] px-6 py-12 text-zinc-100 antialiased">
      <form onSubmit={submit} className="w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#18181B] p-8">
        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
          <span className="text-base font-bold tracking-tight text-white">ClearVault</span>
        </div>
        <h1 className="mt-6 text-2xl font-bold tracking-tight text-white">Create your account</h1>
        <p className="mt-1 text-sm text-zinc-400">Pick how you work in the vault. You can switch accounts any time.</p>

        <div role="radiogroup" aria-label="Account role" className="mt-6 grid gap-3 sm:grid-cols-2">
          {ROLE_CARDS.map(({ role: value, title, blurb, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={role === value}
              onClick={() => setRole(value)}
              className={`rounded-2xl border p-5 text-left transition-colors ${
                role === value ? 'border-[#2563EB] bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#121214] hover:border-white/20'
              }`}
            >
              <Icon className={`size-5 ${role === value ? 'text-blue-400' : 'text-zinc-400'}`} />
              <p className="mt-3 text-[15px] font-semibold text-white">{title}</p>
              <p className="mt-1 text-sm text-zinc-400">{blurb}</p>
            </button>
          ))}
        </div>

        <label className="mt-6 block">
          <span className="text-xs font-medium text-zinc-400">Nume / Nume Studio</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="organization" className={INPUT} />
        </label>

        <div className="mt-5">
          <p id="entity-label" className="text-xs font-medium text-zinc-400">
            Entitate Juridică
          </p>
          <div role="radiogroup" aria-labelledby="entity-label" className="mt-1.5 flex gap-2">
            {(Object.entries(ENTITY_LABEL) as [Entity, string][]).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={entity === value}
                onClick={() => setEntity(value)}
                className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                  entity === value
                    ? 'bg-[#D8E6FF] font-semibold text-zinc-950'
                    : 'border border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-6">
          <button type="button" onClick={quickDemo} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            Quick Demo Account
          </button>
          <button type="submit" className={COBALT_BTN}>
            Create Account
          </button>
        </div>
      </form>
    </div>
  );
}

// ---- Shared pieces -----------------------------------------------------------

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="m-auto w-full max-w-lg rounded-2xl border border-white/10 bg-[#18181B] text-zinc-100 backdrop:bg-black/70"
    >
      <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
        <h2 className="text-base font-bold text-white">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid size-8 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="p-6">{children}</div>
    </dialog>
  );
}

function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="text-xs font-medium text-zinc-400">{label}</span>
      {children}
    </label>
  );
}

function CastingMeta({ c }: { c: CastingBrief }) {
  return (
    <>
      <p className="truncate text-xs font-semibold text-[#4F86F7]">{c.labelName}</p>
      <h3 className="mt-1 text-[15px] font-semibold text-white">{c.title}</h3>
      <p className="mt-0.5 truncate text-xs text-zinc-400">{c.genre}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className={PILL}>{EUR.format(c.budgetEur)}</span>
        <span className={PILL}>{c.targetBpm} BPM</span>
        <span className={PILL}>Due {c.deadline}</span>
      </div>
    </>
  );
}

function PitchList({
  tracks,
  activeId,
  onSelect,
  onOpen,
  actions,
  empty,
}: {
  tracks: PitchSubmission[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string, view: View) => void;
  actions: RowAction[];
  empty: string;
}) {
  const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);

  const play = (id: string) => {
    onSelect(id);
    transport.request(id, { toggle: true });
  };
  const seekFrom = (id: string, e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSelect(id);
    transport.request(id, { at: (e.clientX - r.left) / r.width });
  };

  return (
    <ul className="mt-4 space-y-1">
      {tracks.map((s) => {
        const current = player.trackId === s.id;
        const isPlaying = current && player.playing;
        const played = current && player.duration ? Math.round((player.position / player.duration) * WAVE_BARS) : 0;
        return (
          <li
            key={s.id}
            className={`flex items-center gap-4 rounded-xl px-3 py-4 transition hover:bg-white/[0.03] ${s.id === activeId ? 'bg-white/[0.04]' : ''}`}
          >
            <div
              aria-hidden="true"
              className={`grid h-16 w-16 shrink-0 place-items-center rounded-lg bg-linear-to-br ring-1 ring-white/10 ${ARTWORK[Math.abs(hashCode(s.id)) % ARTWORK.length]}`}
            >
              <span className="text-lg font-black tracking-tight">{initials(s.creatorName)}</span>
            </div>

            <button
              type="button"
              onClick={() => play(s.id)}
              aria-label={`${isPlaying ? 'Pause' : 'Play'} ${s.title}`}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/10 bg-[#222226] text-white transition hover:bg-[#2C2C32] active:scale-95"
            >
              {isPlaying ? <Pause className="size-4 fill-current" /> : <Play className="size-4 translate-x-px fill-current" />}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="truncate text-[15px] font-bold text-white">{s.title}</h3>
                <span className={PILL}>{s.bpm || '—'} BPM</span>
                <StatusPill s={s} />
                <span className={`${PILL} font-mono`}>{s.watermarkHexId}</span>
              </div>
              <p className="mt-0.5 truncate text-xs font-medium text-[#4F86F7]">{s.creatorName}</p>
              <button
                type="button"
                aria-label={`Seek in ${s.title}`}
                onClick={(e) => seekFrom(s.id, e)}
                className="mt-2 flex h-7 w-full cursor-pointer items-end gap-[2px]"
              >
                {waveform(s.sha256Hash).map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${h}%` }}
                    className={`flex-1 rounded-[1px] ${i < played ? 'bg-white' : 'bg-zinc-700/80'}`}
                  />
                ))}
              </button>
            </div>

            <div className="flex shrink-0 gap-2">
              {actions.map((a) => (
                <button key={a.view} type="button" onClick={() => onOpen(s.id, a.view)} className={GHOST_BTN}>
                  {a.label}
                </button>
              ))}
            </div>
          </li>
        );
      })}
      {tracks.length === 0 && <li className="px-3 py-10 text-sm text-zinc-400">{empty}</li>}
    </ul>
  );
}

type ListProps = { activeId: string | null; onSelect: (id: string) => void; onOpen: (id: string, view: View) => void };

// ---- Label: Castings & Catalog ---------------------------------------------

function LabelCatalog({
  labelName,
  castings,
  tracks,
  isUnlockedMaster,
  onCreateCasting,
  ...listProps
}: ListProps & {
  labelName: string;
  castings: CastingBrief[];
  tracks: PitchSubmission[];
  isUnlockedMaster: boolean;
  onCreateCasting: (c: CastingBrief) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [briefId, setBriefId] = useState<string | null>(null);
  const [filterId, setFilterId] = useState('all');
  const filter = FILTERS.find((f) => f.id === filterId) ?? FILTERS[0];
  const brief = castings.find((c) => c.id === briefId);
  const visible = tracks.filter(
    (s) => (!brief || s.briefId === brief.id) && filter.test(s, s.id === listProps.activeId && isUnlockedMaster),
  );

  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-3xl font-bold tracking-tight text-white">Active Castings</h2>
        <button type="button" onClick={() => setCreating(true)} className={`inline-flex items-center gap-1.5 ${COBALT_BTN}`}>
          <Plus className="size-4" />
          Create Casting
        </button>
      </div>

      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {castings.map((c) => {
          const count = tracks.filter((s) => s.briefId === c.id).length;
          return (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={c.id === briefId}
                onClick={() => setBriefId((v) => (v === c.id ? null : c.id))}
                className={`h-full w-full rounded-2xl border p-4 text-left transition-colors ${
                  c.id === briefId ? 'border-[#2563EB] bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#18181B] hover:border-white/20'
                }`}
              >
                <CastingMeta c={c} />
                <p className="mt-3 text-xs text-zinc-400 tabular-nums">
                  {count} {count === 1 ? 'pitch' : 'pitches'} received
                </p>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-10 flex items-center gap-3">
        <h2 className="text-xl font-bold tracking-tight text-white">Received Pitches</h2>
        {brief && (
          <button
            type="button"
            onClick={() => setBriefId(null)}
            className="inline-flex items-center gap-1 rounded-full border border-[#2563EB]/50 bg-[#2563EB]/10 py-0.5 pr-1.5 pl-2.5 text-xs text-blue-200 hover:bg-[#2563EB]/20"
          >
            {brief.title}
            <span className="sr-only">(clear filter)</span>
            <X className="size-3" aria-hidden="true" />
          </button>
        )}
      </div>

      <div role="radiogroup" aria-label="Filter pitches" className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={f.id === filterId}
            onClick={() => setFilterId(f.id)}
            className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
              f.id === filterId
                ? 'bg-[#D8E6FF] font-semibold text-zinc-950'
                : 'border border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <PitchList
        tracks={visible}
        actions={[
          { label: 'Proof Lab', view: 'casting' },
          { label: 'Escrow', view: 'deals' },
        ]}
        empty={brief ? `No pitches for “${brief.title}” match “${filter.label}”.` : `No pitches match “${filter.label}”.`}
        {...listProps}
      />

      {creating && <CreateCastingModal labelName={labelName} onClose={() => setCreating(false)} onCreate={onCreateCasting} />}
    </div>
  );
}

function CreateCastingModal({
  labelName,
  onClose,
  onCreate,
}: {
  labelName: string;
  onClose: () => void;
  onCreate: (c: CastingBrief) => void;
}) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    onCreate({
      id: `brief-${Date.now()}`,
      labelName,
      title: String(f.get('title')).trim(),
      genre: String(f.get('genre')).trim(),
      budgetEur: Number(f.get('budget')),
      targetBpm: Number(f.get('bpm')),
      deadline: String(f.get('deadline')),
      dealType: 'ROYALTY_SPLIT',
      splitPercent: 50,
    });
    onClose();
  };

  return (
    <Modal title="Create Casting" onClose={onClose}>
      <form onSubmit={submit} className="grid grid-cols-2 gap-4">
        <Field label="Brief title" className="col-span-2">
          <input name="title" required placeholder="Night-time car commercial" className={INPUT} />
        </Field>
        <Field label="Genre / Tags" className="col-span-2">
          <input name="genre" required placeholder="Synthwave, Electronic" className={INPUT} />
        </Field>
        <Field label="Budget (EUR)">
          <input name="budget" type="number" required min={1} step={1} defaultValue={1000} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label="Target BPM">
          <input name="bpm" type="number" required min={40} max={240} defaultValue={120} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label="Deadline" className="col-span-2">
          <input name="deadline" type="date" required className={`${INPUT} tabular-nums`} />
        </Field>
        <div className="col-span-2 mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            Cancel
          </button>
          <button type="submit" className={COBALT_BTN}>
            Publish Casting
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Artist: Open Castings & My Pitches -------------------------------------

function ArtistCastings({
  account,
  castings,
  tracks,
  onSubmitPitch,
  ...listProps
}: ListProps & {
  account: Account;
  castings: CastingBrief[];
  tracks: PitchSubmission[];
  onSubmitPitch: (brief: CastingBrief, title: string, bpm: number, file: File | null) => Promise<void>;
}) {
  const [briefFor, setBriefFor] = useState<CastingBrief | null>(null);
  const mine = tracks.filter((s) => s.creatorName === account.name);

  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <h2 className="text-3xl font-bold tracking-tight text-white">Available Castings</h2>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {castings.map((c) => {
          const sent = mine.filter((s) => s.briefId === c.id).length;
          return (
            <li key={c.id} className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#18181B] p-4">
              <CastingMeta c={c} />
              <div className="mt-4 flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-zinc-400 tabular-nums">{sent ? `${sent} submitted` : ''}</span>
                <button
                  type="button"
                  onClick={() => setBriefFor(c)}
                  className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
                >
                  Submit Track to Casting
                </button>
              </div>
            </li>
          );
        })}
        {castings.length === 0 && <li className="text-sm text-zinc-400">No open castings yet.</li>}
      </ul>

      <h2 className="mt-10 text-xl font-bold tracking-tight text-white">My Submitted Pitches</h2>
      <PitchList
        tracks={mine}
        actions={[{ label: 'Proof Lab & Stems', view: 'casting' }]}
        empty="You haven't submitted a track yet. Pick a casting above to pitch your first demo."
        {...listProps}
      />

      {briefFor && <SubmitPitchModal brief={briefFor} onClose={() => setBriefFor(null)} onSubmit={onSubmitPitch} />}
    </div>
  );
}

function SubmitPitchModal({
  brief,
  onClose,
  onSubmit,
}: {
  brief: CastingBrief;
  onClose: () => void;
  onSubmit: (brief: CastingBrief, title: string, bpm: number, file: File | null) => Promise<void>;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const file = f.get('file');
    setState('busy');
    try {
      await onSubmit(brief, String(f.get('title')).trim(), Number(f.get('bpm')), file instanceof File && file.size > 0 ? file : null);
      onClose();
    } catch {
      setState('error');
    }
  };

  return (
    <Modal title={`Submit to “${brief.title}”`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-2 gap-4">
        <Field label="Track title" className="col-span-2">
          <input name="title" required className={INPUT} />
        </Field>
        <Field label="BPM">
          <input name="bpm" type="number" required min={40} max={240} defaultValue={brief.targetBpm} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label="Audio file (optional)">
          <input
            name="file"
            type="file"
            accept=".mp3,.wav,audio/mpeg,audio/wav"
            className={`${INPUT} py-1.5 text-xs file:mr-2 file:rounded-full file:border-0 file:bg-white/10 file:px-2.5 file:py-1 file:text-xs file:text-zinc-200`}
          />
        </Field>
        {state === 'error' && <p className="col-span-2 text-xs text-rose-400">Could not read that file. Try another .mp3 or .wav.</p>}
        <div className="col-span-2 mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            Cancel
          </button>
          <button type="submit" disabled={state === 'busy'} className={COBALT_BTN}>
            {state === 'busy' ? 'Hashing…' : 'Submit Pitch'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
