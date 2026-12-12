import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Bell, Briefcase, Building2, Columns2, Disc3, FlaskConical, Mic, Pause, Play, Plus, Settings, Upload, X } from 'lucide-react';
import AudioEngineAndTracer, { transport, type WatermarkPrefs } from './components/AudioEngineAndTracer';
import type { AudioVerificationResult } from './components/ProofLab/interfaces';
import type { CastingBrief, PitchSubmission, StemTrack, UserRole } from './types';
import { setLang, useLang } from './i18n';

// The two heavy modules load on first visit, keeping them out of the initial bundle.
const CastingAndProofLab = lazy(() => import('./components/CastingAndProofLab'));
const DealEscrowAndLegal = lazy(() => import('./components/DealEscrowAndLegal'));

type T = ReturnType<typeof useLang>['t'];
type View = 'catalog' | 'casting' | 'deals';
type Entity = PitchSubmission['entityType'];
type Sort = 'priority' | 'newest' | 'budget';
type Regime = 'micro' | 'profit' | 'norm' | 'individual';
type Prefs = { layout: 'cards' | 'compact'; sort: Sort; autoFlag: boolean; defaultDaw: string; defaultSplit: number; wm: WatermarkPrefs };
type Account = { name: string; role: UserRole; entity: Entity; taxId: string; regime: Regime; prefs: Prefs };
type RowAction = { label: string; view: View };
type EventKind = 'upload' | 'quarantine' | 'review' | 'verified' | 'sealed';
type VaultEvent = { id: string; kind: EventKind; pitchId: string; title: string; who: string; at: number; read: boolean };
type Tag = 'shortlist' | 'aiReview' | 'syncReady';
type Review = {
  tags: Record<string, Tag[]>;
  onToggleTag: (id: string, tag: Tag) => void;
  proofOk: Record<string, boolean>;
  onToggleProof: (id: string) => void;
  compareIds: string[];
  onToggleCompare: (id: string) => void;
};

const ROLE_BADGE: Record<UserRole, string> = { LABEL_AR: 'LABEL', CREATOR_B2B: 'ARTIST' };
const entityLabel = (t: T, e: Entity) => (e === 'INDIVIDUAL' ? t.entityPF : e);
const DEFAULT_WM: WatermarkPrefs = { intervalS: 4, level: 0.12, recipient: '' };
const DEFAULT_PREFS: Prefs = { layout: 'cards', sort: 'priority', autoFlag: true, defaultDaw: '', defaultSplit: 50, wm: DEFAULT_WM };
const WM_LEVELS = [0.06, 0.12, 0.2] as const;
const TAGS: Tag[] = ['shortlist', 'aiReview', 'syncReady'];

// Strings added after i18n.ts was frozen for this change; same RO/EN switch.
const EXTRA = {
  ro: {
    proofNoC2pa: 'Verificat fără C2PA',
    proofToggle: 'Marchează proof verificat (fără C2PA)',
    tag: { shortlist: 'Shortlist', aiReview: 'AI Review', syncReady: 'Sync Ready' } as Record<Tag, string>,
    compare: 'Compară',
    compareTitle: 'Comparare side-by-side',
    compareHint: 'Bifează „Compară” pe 2 piese.',
    playA: 'Play A',
    playB: 'Play B',
    status: 'Status',
    stems: 'Stem-uri',
    split: 'Split',
    price: 'Preț',
    watermark: 'Watermark',
    tags: 'Tag-uri',
    resetDemo: 'Reset demo',
    resetConfirm: 'Ștergi toate datele salvate local (conturi, castinguri, piese, tag-uri) și revii la demo?',
    savedAccounts: 'Conturi salvate',
    continueAs: 'Continuă',
    loading: 'Se încarcă modulul…',
    wmInterval: 'Interval puls watermark',
    wmLevel: 'Intensitate puls',
    wmLevels: ['Discret', 'Mediu', 'Puternic'],
    wmRecipient: 'Destinatar copie audiție (pentru Leak Tracer)',
  },
  en: {
    proofNoC2pa: 'Proof Verified (No C2PA)',
    proofToggle: 'Mark proof verified (no C2PA)',
    tag: { shortlist: 'Shortlist', aiReview: 'AI Review', syncReady: 'Sync Ready' } as Record<Tag, string>,
    compare: 'Compare',
    compareTitle: 'Side-by-side comparison',
    compareHint: 'Tick “Compare” on 2 tracks.',
    playA: 'Play A',
    playB: 'Play B',
    status: 'Status',
    stems: 'Stems',
    split: 'Split',
    price: 'Price',
    watermark: 'Watermark',
    tags: 'Tags',
    resetDemo: 'Reset demo',
    resetConfirm: 'Delete all locally saved data (accounts, castings, tracks, tags) and go back to the demo?',
    savedAccounts: 'Saved accounts',
    continueAs: 'Continue',
    loading: 'Loading module…',
    wmInterval: 'Watermark pulse interval',
    wmLevel: 'Pulse intensity',
    wmLevels: ['Subtle', 'Medium', 'Strong'],
    wmRecipient: 'Audition copy recipient (for Leak Tracer)',
  },
};
const useX = () => EXTRA[useLang().lang];

// ---- Local persistence ------------------------------------------------------
// shortcut: localStorage is per-browser and unsynced; move to the API once accounts are server-side.
const KEYS = {
  accounts: 'cv_accounts',
  session: 'cv_session',
  castings: 'cv_castings',
  submissions: 'cv_submissions',
  events: 'cv_events',
  tags: 'cv_review_tags',
  proof: 'clearvault_local_proof_status',
} as const;

function load<V>(key: string, fallback: V): V {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as V) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: the app keeps working in memory.
  }
}
// Accounts saved by an older build lack newer prefs; fill them from the defaults.
const withDefaults = (a: Account): Account => ({ ...a, prefs: { ...DEFAULT_PREFS, ...a.prefs, wm: { ...DEFAULT_WM, ...a.prefs?.wm } } });
const sameAccount = (a: Pick<Account, 'name' | 'role'>, b: Pick<Account, 'name' | 'role'>) => a.name === b.name && a.role === b.role;
const DEFAULT_REGIME: Record<Entity, Regime> = { SRL: 'micro', PFA: 'norm', INDIVIDUAL: 'individual' };

const ROLE_CARDS = [
  { role: 'LABEL_AR', title: 'roleLabel', blurb: 'roleLabelBlurb', icon: Building2, demo: { name: 'Northbeam Records', entity: 'SRL' } },
  { role: 'CREATOR_B2B', title: 'roleArtist', blurb: 'roleArtistBlurb', icon: Mic, demo: { name: 'Andrei Pop', entity: 'PFA' } },
] as const;

const NAV = [
  { id: 'catalog', icon: Disc3, label: { LABEL_AR: 'navCatalogLabel', CREATOR_B2B: 'navCatalogArtist' } },
  { id: 'casting', icon: FlaskConical, label: { LABEL_AR: 'navLabLabel', CREATOR_B2B: 'navLabArtist' } },
  { id: 'deals', icon: Briefcase, label: { LABEL_AR: 'navDealsLabel', CREATOR_B2B: 'navDealsArtist' } },
] as const;

type Filter = { id: string; label: 'allPitches' | 'c2paVerified' | 'aiQuarantined' | 'protectedF' | 'masterUnlocked'; test: (s: PitchSubmission, unlocked: boolean) => boolean };

const FILTERS: Filter[] = [
  { id: 'all', label: 'allPitches', test: () => true },
  { id: 'c2pa', label: 'c2paVerified', test: (s) => s.c2paVerified },
  { id: 'ai', label: 'aiQuarantined', test: (s) => s.isAiQuarantined },
  { id: 'protected', label: 'protectedF', test: (s, unlocked) => s.status !== 'CLEARED' && !unlocked },
  { id: 'unlocked', label: 'masterUnlocked', test: (s, unlocked) => s.status === 'CLEARED' || unlocked },
];

// Lower = reviewed first: quarantined, then unverified, then verified, then cleared.
const priority = (s: PitchSubmission) => (s.status === 'CLEARED' ? 3 : s.isAiQuarantined ? 0 : s.c2paVerified ? 2 : 1);
const SORTS: Record<Sort, (a: PitchSubmission, b: PitchSubmission) => number> = {
  priority: (a, b) => priority(a) - priority(b),
  newest: () => 0, // submissions are already stored newest first
  budget: (a, b) => b.priceEur - a.priceEur,
};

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
const ICON_BTN =
  'relative grid size-9 place-items-center rounded-full border border-white/10 text-zinc-300 transition-colors hover:border-white/25 hover:text-white';
const chip = (on: boolean) =>
  `rounded-full px-4 py-1.5 text-sm transition-colors ${on ? 'bg-[#D8E6FF] font-semibold text-zinc-950' : 'border border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'}`;

const EUR = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const AUDIO = `${import.meta.env.BASE_URL}audio/demos/`;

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

type Creator = Pick<Account, 'name' | 'entity' | 'taxId'>;

// The hash fingerprints the real file; without one it fingerprints the submission itself.
async function pitchFor(brief: CastingBrief, creator: Creator, title: string, bpm: number, file: File | null, audioUrl?: string, splitPercent = brief.splitPercent) {
  const bytes = file ? await file.arrayBuffer() : new TextEncoder().encode(`${creator.name}:${title}:${Date.now()}`);
  const sha = hex(await crypto.subtle.digest('SHA-256', bytes));
  const id = `pitch-${sha.slice(0, 10)}-${Date.now()}`;
  const pitch: PitchSubmission = {
    id,
    briefId: brief.id,
    title,
    creatorName: creator.name,
    entityType: creator.entity,
    taxId: creator.taxId,
    bpm,
    audioUrl,
    sha256Hash: sha,
    c2paVerified: false,
    isAiQuarantined: false,
    watermarkHexId: `0x${sha.slice(0, 6).toUpperCase()}`,
    priceEur: brief.budgetEur,
    splitPercent,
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
    bpm: 120,
    audioUrl: `${AUDIO}night-drive_master.wav`,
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
    audioUrl: `${AUDIO}glass-hearts_ai_voice.wav`,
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

// Simulated inbound uploads for demos: alternate a clean pitch and a suspected AI clone.
const INCOMING = [
  { who: { name: 'Ioana Dumitru', entity: 'PFA', taxId: 'RO45550012' }, title: 'Neon Rain', bpm: 118, file: 'night-drive_master.wav', ai: false },
  { who: { name: 'Vox Factory SRL', entity: 'SRL', taxId: 'RO40001234' }, title: 'Perfect Voice (v2)', bpm: 96, file: 'glass-hearts_ai_voice.wav', ai: true },
  { who: { name: 'Mara Ilie', entity: 'INDIVIDUAL', taxId: '' }, title: 'Low Tide', bpm: 92, file: 'night-drive_demo.wav', ai: false },
] as const;

const SESSION_START = Date.now();
let eventSeq = 0;
const newEvent = (kind: EventKind, p: Pick<PitchSubmission, 'id' | 'title' | 'creatorName'>, at = Date.now()): VaultEvent => ({
  id: `ev-${at}-${++eventSeq}`,
  kind,
  pitchId: p.id,
  title: p.title,
  who: p.creatorName,
  at,
  read: false,
});
const SEED_EVENTS: VaultEvent[] = [
  newEvent('quarantine', SEED[1], SESSION_START - 60_000),
  newEvent('upload', SEED[1], SESSION_START - 120_000),
  newEvent('verified', SEED[0], SESSION_START - 3_600_000),
  newEvent('upload', SEED[0], SESSION_START - 3_700_000),
];

export default function App() {
  const { t } = useLang();
  const x = useX();
  const [accounts, setAccounts] = useState(() => load<Account[]>(KEYS.accounts, []).map(withDefaults));
  const [account, setAccountState] = useState<Account | null>(() => {
    const s = load<Pick<Account, 'name' | 'role'> | null>(KEYS.session, null);
    return (s && accounts.find((a) => sameAccount(a, s))) ?? null;
  });
  const [view, setView] = useState<View>('catalog');
  const [castings, setCastings] = useState(() => load(KEYS.castings, SEED_CASTINGS));
  const [submissions, setSubmissions] = useState(() => load(KEYS.submissions, SEED));
  const [activeId, setActiveId] = useState<string | null>(() => submissions[0]?.id ?? null);
  const [isUnlockedMaster, setIsUnlockedMaster] = useState(false);
  const [events, setEvents] = useState(() => load(KEYS.events, SEED_EVENTS));
  const [tags, setTags] = useState(() => load<Record<string, Tag[]>>(KEYS.tags, {}));
  const [proofOk, setProofOk] = useState(() => load<Record<string, boolean>>(KEYS.proof, {}));
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [panel, setPanel] = useState<'inbox' | 'settings' | 'compare' | null>(null);
  const incomingIdx = useRef(0);

  useEffect(() => save(KEYS.accounts, accounts), [accounts]);
  useEffect(() => save(KEYS.session, account && { name: account.name, role: account.role }), [account]);
  useEffect(() => save(KEYS.castings, castings), [castings]);
  // Object URLs of uploaded files die with the page, so they are not persisted.
  useEffect(() => save(KEYS.submissions, submissions.map((s) => (s.audioUrl?.startsWith('blob:') ? { ...s, audioUrl: undefined } : s))), [submissions]);
  useEffect(() => save(KEYS.events, events.slice(0, 200)), [events]);
  useEffect(() => save(KEYS.tags, tags), [tags]);
  useEffect(() => save(KEYS.proof, proofOk), [proofOk]);

  // Signing in, or saving settings, upserts the account in the saved list (renames replace the old entry).
  const setAccount = (next: Account | null, previous: Account | null = account) => {
    setAccountState(next);
    if (next) setAccounts((list) => [next, ...list.filter((a) => !sameAccount(a, next) && !(previous && sameAccount(a, previous)))]);
  };
  const resetDemo = () => {
    if (!window.confirm(x.resetConfirm)) return;
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    setAccounts([]);
    setAccountState(null);
    setCastings(SEED_CASTINGS);
    setSubmissions(SEED);
    setActiveId(SEED[0].id);
    setEvents(SEED_EVENTS);
    setTags({});
    setProofOk({});
    setCompareIds([]);
    setView('catalog');
  };

  const activeTrack = submissions.find((s) => s.id === activeId) ?? null;
  // A track carries the watermark settings of the artist who owns it; unknown owners get the defaults.
  const watermark =
    (activeTrack && accounts.find((a) => a.role === 'CREATOR_B2B' && a.name === activeTrack.creatorName)?.prefs.wm) ?? DEFAULT_WM;
  const review: Review = {
    tags,
    onToggleTag: (id, tag) => setTags((prev) => ({ ...prev, [id]: prev[id]?.includes(tag) ? prev[id].filter((g) => g !== tag) : [...(prev[id] ?? []), tag] })),
    proofOk,
    onToggleProof: (id) => setProofOk((prev) => ({ ...prev, [id]: !prev[id] })),
    compareIds,
    // Keeps the last two picks: a third tick replaces the oldest.
    onToggleCompare: (id) => setCompareIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id].slice(-2))),
  };
  const pushEvents = (...evs: VaultEvent[]) => setEvents((prev) => [...evs.reverse(), ...prev]);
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
      const pitch = await pitchFor(brief, account, title, bpm, file, url, account.prefs.defaultSplit);
      if (url) uploadUrls.current.push(url);
      setSubmissions((prev) => [pitch, ...prev]);
      pushEvents(newEvent('upload', pitch));
    } catch (e) {
      if (url) URL.revokeObjectURL(url);
      throw e;
    }
  };
  const simulateUpload = async () => {
    const inc = INCOMING[incomingIdx.current++ % INCOMING.length];
    const brief = castings[incomingIdx.current % castings.length] ?? SEED_CASTINGS[0];
    const pitch = { ...(await pitchFor(brief, inc.who, inc.title, inc.bpm, null, AUDIO + inc.file)), isAiQuarantined: inc.ai };
    setSubmissions((prev) => [pitch, ...prev]);
    pushEvents(newEvent('upload', pitch), ...(inc.ai ? [newEvent('quarantine', pitch)] : []));
  };
  const onProofResult = (res: AudioVerificationResult) => {
    if (!activeTrack) return;
    const { id } = activeTrack;
    setSubmissions((prev) => prev.map((s) => (s.id === id ? { ...s, c2paVerified: res.c2paVerified, isAiQuarantined: res.isAiQuarantined } : s)));
    setProofOk((prev) => ({ ...prev, [id]: res.verdict === 'verified' }));
    pushEvents(newEvent(res.verdict === 'verified' ? 'verified' : res.verdict === 'quarantined' ? 'quarantine' : 'review', activeTrack));
  };

  if (!account) {
    return (
      <Onboarding
        saved={accounts}
        onReset={resetDemo}
        onCreate={(a) => {
          // Re-creating an existing name keeps that account's saved settings.
          setAccount(accounts.find((s) => sameAccount(s, a)) ?? a, null);
          setView('catalog');
        }}
      />
    );
  }

  const isLabel = account.role === 'LABEL_AR';
  const listProps = { activeId, onSelect: selectTrack, onOpen: openModule };
  // Artists only hear about their own pitches; labels see the whole vault.
  const myEvents = isLabel ? events : events.filter((e) => e.who === account.name);
  const unread = myEvents.filter((e) => !e.read).length;
  const awaitingReview = submissions.filter(
    (s) => s.status !== 'CLEARED' && (s.isAiQuarantined || (account.prefs.autoFlag && !s.c2paVerified && !proofOk[s.id])),
  ).length;
  const compared = compareIds.map((id) => submissions.find((s) => s.id === id)).filter((s): s is PitchSubmission => !!s);
  const sorted = [...submissions].sort(SORTS[account.prefs.sort]);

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
                  {i + 1}. {t[label[account.role]]}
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
                <p className="text-[11px] text-zinc-400">
                  {entityLabel(t, account.entity)}
                  {account.taxId && <span className="font-mono tabular-nums"> · {account.taxId}</span>}
                </p>
              </div>
              <RoleBadge role={account.role} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setPanel('settings')} className={GHOST_BTN}>
                {t.settings}
              </button>
              <button type="button" onClick={() => setAccount(null)} className={GHOST_BTN}>
                {t.switchAccount}
              </button>
            </div>
            <button type="button" onClick={resetDemo} className="mt-2 w-full text-[11px] text-zinc-500 hover:text-zinc-300">
              {x.resetDemo}
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#121214] bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:24px_100%,96px_100%] px-8">
            <h1 className="text-lg font-bold tracking-tight text-white">{t[NAV.find((n) => n.id === view)!.label[account.role]]}</h1>
            <div className="flex items-center gap-2">
              {activeTrack && <StatusPill s={activeTrack} proof={proofOk[activeTrack.id]} className="px-2.5 py-1 text-xs" />}
              <LangSwitch />
              <button type="button" onClick={() => setPanel('inbox')} aria-label={`${t.notifications} (${unread})`} className={ICON_BTN}>
                <Bell className="size-4" />
                {unread > 0 && (
                  <span className="cv-pop absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
                    {unread}
                  </span>
                )}
              </button>
              <button type="button" onClick={() => setPanel('settings')} aria-label={t.settings} className={ICON_BTN}>
                <Settings className="size-4" />
              </button>
              <RoleBadge role={account.role} />
            </div>
          </header>
          <main key={view} className="cv-fade min-h-0 flex-1 overflow-y-auto">
            {view === 'catalog' ? (
              <>
                <ContextBanner
                  account={account}
                  text={isLabel ? t.bannerLabel(submissions.length, awaitingReview) : t.bannerArtist(castings.length)}
                  action={
                    isLabel ? (
                      <button type="button" onClick={() => void simulateUpload()} className={`inline-flex items-center gap-1.5 ${GHOST_BTN} bg-black/30`}>
                        <Upload className="size-3.5" />
                        {t.simulateUpload}
                      </button>
                    ) : (
                      <button type="button" onClick={() => setView('casting')} className={`${GHOST_BTN} bg-black/30`}>
                        {t.navLabArtist}
                      </button>
                    )
                  }
                />
                {isLabel ? (
                  <LabelCatalog
                    labelName={account.name}
                    castings={castings}
                    tracks={sorted}
                    prefs={account.prefs}
                    onPrefs={(prefs) => setAccount({ ...account, prefs })}
                    isUnlockedMaster={isUnlockedMaster}
                    onCreateCasting={(c) => setCastings((prev) => [c, ...prev])}
                    review={review}
                    onCompare={() => setPanel('compare')}
                    {...listProps}
                  />
                ) : (
                  <ArtistCastings account={account} castings={castings} tracks={submissions} proofOk={proofOk} onSubmitPitch={submitPitch} {...listProps} />
                )}
              </>
            ) : (
              <Suspense fallback={<ModuleFallback />}>
                {view === 'casting' ? (
              <CastingAndProofLab
                key={activeTrack?.id}
                reviewer={isLabel ? account.name : undefined}
                trackTitle={activeTrack?.title}
                defaultDaw={account.prefs.defaultDaw}
                onResult={onProofResult}
              />
            ) : (
              <DealEscrowAndLegal
                activeTrack={activeTrack}
                availableTracks={submissions}
                onSelectTrack={(tr) => selectTrack(tr.id)}
                onClearTrack={(trackId) => {
                  const cleared = submissions.find((s) => s.id === trackId);
                  setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, status: 'CLEARED' } : s)));
                  if (cleared) pushEvents(newEvent('sealed', cleared));
                }}
              />
                )}
              </Suspense>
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
          watermark={watermark}
        />
      </footer>

      {panel === 'inbox' && (
        <Inbox
          events={myEvents}
          tracks={submissions.filter((s) => !proofOk[s.id])}
          autoFlag={isLabel && account.prefs.autoFlag}
          onSimulate={isLabel ? () => void simulateUpload() : undefined}
          onClose={() => setPanel(null)}
          onMarkRead={() => setEvents((prev) => prev.map((e) => ({ ...e, read: true })))}
          onInspect={(ev, next) => {
            setEvents((prev) => prev.map((e) => (e.id === ev ? { ...e, read: true } : e)));
            const pitchId = events.find((e) => e.id === ev)?.pitchId;
            if (pitchId) openModule(pitchId, next);
            setPanel(null);
          }}
          onInspectPitch={(pitchId, next) => {
            openModule(pitchId, next);
            setPanel(null);
          }}
        />
      )}
      {panel === 'settings' && <SettingsModal account={account} onClose={() => setPanel(null)} onSave={setAccount} />}
      {panel === 'compare' && (
        <CompareModal
          tracks={compared}
          proofOk={proofOk}
          tags={tags}
          onPlay={(id) => {
            selectTrack(id);
            transport.request(id, { toggle: true });
          }}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}

function ModuleFallback() {
  const x = useX();
  return (
    <div role="status" className="grid h-full min-h-64 place-items-center text-sm text-zinc-500">
      <span className="inline-flex items-center gap-2">
        <span aria-hidden className="cv-pulse size-2 rounded-full bg-[#2563EB]" />
        {x.loading}
      </span>
    </div>
  );
}

function CompareModal({
  tracks,
  proofOk,
  tags,
  onPlay,
  onClose,
}: {
  tracks: PitchSubmission[];
  proofOk: Record<string, boolean>;
  tags: Record<string, Tag[]>;
  onPlay: (id: string) => void;
  onClose: () => void;
}) {
  const x = useX();
  const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const rows: [string, (s: PitchSubmission) => ReactNode][] = [
    ['BPM', (s) => <span className="tabular-nums">{s.bpm}</span>],
    [x.status, (s) => <StatusPill s={s} proof={proofOk[s.id]} />],
    ['SHA-256', (s) => <span className="font-mono text-[11px] break-all">{s.sha256Hash.slice(0, 24)}…</span>],
    [x.stems, (s) => s.stems.map((st) => `${st.name}${st.muted ? ' (M)' : st.solo ? ' (S)' : ''}`).join(' · ')],
    [x.split, (s) => <span className="tabular-nums">{s.splitPercent}%</span>],
    [x.price, (s) => <span className="tabular-nums">{EUR.format(s.priceEur)}</span>],
    [x.watermark, (s) => <span className="font-mono">{s.watermarkHexId}</span>],
    [x.tags, (s) => (tags[s.id] ?? []).map((g) => x.tag[g]).join(', ') || '—'],
  ];
  return (
    <Modal title={x.compareTitle} onClose={onClose} wide>
      {tracks.length < 2 ? (
        <p className="text-sm text-zinc-400">{x.compareHint}</p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr>
              <th className="w-28" />
              {tracks.map((s, i) => {
                const isPlaying = player.trackId === s.id && player.playing;
                return (
                  <th key={s.id} className="px-2 pb-3 text-left align-top">
                    <p className="truncate font-bold text-white">{s.title}</p>
                    <p className="truncate text-xs font-medium text-[#4F86F7]">{s.creatorName}</p>
                    <button type="button" onClick={() => onPlay(s.id)} className={`mt-2 inline-flex items-center gap-1.5 ${GHOST_BTN} ${isPlaying ? 'cv-pulse border-[#2563EB]' : ''}`}>
                      {isPlaying ? <Pause className="size-3 fill-current" /> : <Play className="size-3 fill-current" />}
                      {i === 0 ? x.playA : x.playB}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, cell]) => (
              <tr key={label} className="border-t border-white/[0.06]">
                <th scope="row" className="py-2 pr-2 text-left text-xs font-medium text-zinc-500">
                  {label}
                </th>
                {tracks.map((s) => (
                  <td key={s.id} className="px-2 py-2 text-zinc-200">
                    {cell(s)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

function LangSwitch() {
  const { lang } = useLang();
  return (
    <div role="radiogroup" aria-label="Language" className="flex rounded-full border border-white/10 p-0.5 text-[11px] font-semibold">
      {(['ro', 'en'] as const).map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={lang === l}
          aria-label={l === 'ro' ? 'Română' : 'English'}
          onClick={() => setLang(l)}
          className={`rounded-full px-2.5 py-1 uppercase transition-colors ${lang === l ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}
        >
          {l}
        </button>
      ))}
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

// `proof`: the local registry says the human-authorship proof passed even though no C2PA manifest exists.
function StatusPill({ s, proof = false, className = 'px-2 py-0.5 text-[11px]' }: { s: PitchSubmission; proof?: boolean; className?: string }) {
  const { t } = useLang();
  const x = useX();
  const [style, label] = s.isAiQuarantined
    ? ['border-rose-500/20 bg-rose-500/10 text-rose-400', t.aiQuarantined]
    : s.c2paVerified
      ? ['border-emerald-500/20 bg-emerald-500/10 text-emerald-400', t.c2paVerified]
      : proof
        ? ['border-teal-400/25 bg-teal-400/10 text-teal-300', x.proofNoC2pa]
        : ['border-amber-500/20 bg-amber-500/10 text-amber-300', t.unverified];
  return <span className={`shrink-0 rounded-full border font-medium ${className} ${style}`}>{label}</span>;
}

function ContextBanner({ account, text, action }: { account: Account; text: string; action: ReactNode }) {
  const { t } = useLang();
  return (
    <div
      className="mx-auto mt-6 flex max-w-5xl items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-cover bg-center px-6 py-5"
      style={{ backgroundImage: `url(${import.meta.env.BASE_URL}images/vault-banner.svg)` }}
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-white">
          {account.name} · {entityLabel(t, account.entity)}
        </p>
        <p className="mt-0.5 text-xs text-zinc-300 tabular-nums">{text}</p>
        <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-emerald-300">
          <span aria-hidden className="cv-pulse size-1.5 rounded-full bg-emerald-400" />
          {t.vaultSecure}
        </p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

// ---- Notifications & triage inbox -------------------------------------------

const EVENT_DOT: Record<EventKind, string> = {
  upload: 'bg-blue-400',
  quarantine: 'bg-rose-400',
  review: 'bg-amber-400',
  verified: 'bg-emerald-400',
  sealed: 'bg-emerald-400',
};
const EVENT_VIEW: Record<EventKind, View> = { upload: 'catalog', quarantine: 'casting', review: 'casting', verified: 'casting', sealed: 'deals' };

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
};

function eventText(t: T, e: VaultEvent) {
  switch (e.kind) {
    case 'upload':
      return t.evUpload(e.title, e.who);
    case 'quarantine':
      return t.evQuarantine(e.title);
    case 'review':
      return t.evReview(e.title);
    case 'verified':
      return t.evVerified(e.title);
    case 'sealed':
      return t.evSealed(e.title);
  }
}

function Inbox({
  events,
  tracks,
  autoFlag,
  onSimulate,
  onClose,
  onMarkRead,
  onInspect,
  onInspectPitch,
}: {
  events: VaultEvent[];
  tracks: PitchSubmission[];
  autoFlag: boolean;
  onSimulate?: () => void;
  onClose: () => void;
  onMarkRead: () => void;
  onInspect: (eventId: string, view: View) => void;
  onInspectPitch: (pitchId: string, view: View) => void;
}) {
  const { t } = useLang();
  const uploads = events.filter((e) => e.kind === 'upload' && e.at >= SESSION_START).length;
  const unread = events.filter((e) => !e.read).length;
  // Auto-flag: unverified pitches with no review event yet still land in the queue.
  const flagged = autoFlag
    ? tracks.filter((s) => s.status !== 'CLEARED' && !s.c2paVerified && !s.isAiQuarantined && !events.some((e) => e.pitchId === s.id && e.kind !== 'upload'))
    : [];
  const groups = [
    { title: t.groupReview, items: events.filter((e) => e.kind === 'quarantine' || e.kind === 'review') },
    { title: t.groupApproved, items: events.filter((e) => e.kind === 'verified' || e.kind === 'sealed') },
    { title: t.groupActivity, items: events.filter((e) => e.kind === 'upload') },
  ];

  return (
    <Modal title={t.inboxTitle} onClose={onClose} wide>
      <div className="grid grid-cols-2 gap-3">
        {[
          [t.uploadsSession, uploads],
          [t.unread, unread],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-white/[0.08] bg-[#121214] px-4 py-3">
            <p className="text-[11px] text-zinc-400">{k}</p>
            <p className="mt-0.5 text-2xl font-bold text-white tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {onSimulate && (
          <button type="button" onClick={onSimulate} className={`inline-flex items-center gap-1.5 ${GHOST_BTN}`}>
            <Upload className="size-3.5" />
            {t.simulateUpload}
          </button>
        )}
        <button type="button" onClick={onMarkRead} disabled={unread === 0} className={`${GHOST_BTN} disabled:opacity-50`}>
          {t.markAllRead}
        </button>
      </div>

      <div className="mt-4 max-h-[55vh] space-y-5 overflow-y-auto pr-1">
        {groups.map((g, gi) => (
          <section key={g.title}>
            <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
              {g.title} <span className="tabular-nums">({g.items.length + (gi === 0 ? flagged.length : 0)})</span>
            </h3>
            <ul className="mt-2 space-y-1">
              {g.items.map((e) => (
                <li key={e.id} className={`cv-fade flex items-center gap-3 rounded-xl px-3 py-2 ${e.read ? '' : 'bg-white/[0.04]'}`}>
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${EVENT_DOT[e.kind]}`} />
                  <p className="min-w-0 flex-1 text-sm text-zinc-200">{eventText(t, e)}</p>
                  <span className="shrink-0 text-[11px] text-zinc-500 tabular-nums">{ago(e.at)}</span>
                  <button type="button" onClick={() => onInspect(e.id, EVENT_VIEW[e.kind])} className={GHOST_BTN}>
                    {t.inspect}
                  </button>
                </li>
              ))}
              {gi === 0 &&
                flagged.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 rounded-xl px-3 py-2">
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-amber-400" />
                    <p className="min-w-0 flex-1 text-sm text-zinc-200">{t.evReview(s.title)}</p>
                    <button type="button" onClick={() => onInspectPitch(s.id, 'casting')} className={GHOST_BTN}>
                      {t.inspect}
                    </button>
                  </li>
                ))}
              {g.items.length + (gi === 0 ? flagged.length : 0) === 0 && <li className="px-3 py-2 text-sm text-zinc-500">{t.inboxEmpty}</li>}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}

// ---- Settings -----------------------------------------------------------------

function SettingsModal({ account, onClose, onSave }: { account: Account; onClose: () => void; onSave: (a: Account) => void }) {
  const { t } = useLang();
  const [tab, setTab] = useState<'account' | 'workspace' | 'plan'>('account');
  const [draft, setDraft] = useState(account);
  const set = (patch: Partial<Account>) => setDraft((d) => ({ ...d, ...patch }));
  const setPref = (patch: Partial<Prefs>) => setDraft((d) => ({ ...d, prefs: { ...d.prefs, ...patch } }));
  const setWm = (patch: Partial<WatermarkPrefs>) => setDraft((d) => ({ ...d, prefs: { ...d.prefs, wm: { ...d.prefs.wm, ...patch } } }));
  const x = useX();
  const isLabel = account.role === 'LABEL_AR';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    onSave({ ...draft, name: draft.name.trim(), taxId: draft.taxId.trim() });
    onClose();
  };
  const regimes: [Regime, string][] = [
    ['micro', t.regimeMicro],
    ['profit', t.regimeProfit],
    ['norm', t.regimeNorm],
    ['individual', t.regimeIndividual],
  ];
  const plans = [
    { name: t.planFree, desc: t.planFreeDesc, current: true },
    { name: t.planPro, desc: t.planProDesc, current: false },
    { name: t.planVault, desc: t.planVaultDesc, current: false },
  ];

  return (
    <Modal title={t.settingsTitle} onClose={onClose} wide>
      <div role="tablist" className="flex gap-2">
        {(
          [
            ['account', t.tabAccount],
            ['workspace', t.tabWorkspace],
            ['plan', t.tabPlan],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={chip(tab === id)}>
            {label}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        {tab === 'account' && (
          <div className="cv-fade grid grid-cols-2 gap-4">
            <Field label={t.nameField} className="col-span-2">
              <input value={draft.name} onChange={(e) => set({ name: e.target.value })} required className={INPUT} />
            </Field>
            <div className="col-span-2">
              <p className="text-xs font-medium text-zinc-400">{t.entityField}</p>
              <div className="mt-1.5 flex gap-2">
                {(['INDIVIDUAL', 'PFA', 'SRL'] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={draft.entity === v} onClick={() => set({ entity: v, regime: DEFAULT_REGIME[v] })} className={chip(draft.entity === v)}>
                    {entityLabel(t, v)}
                  </button>
                ))}
              </div>
            </div>
            <Field label={t.taxId}>
              <input value={draft.taxId} onChange={(e) => set({ taxId: e.target.value })} placeholder="RO12345678" className={`${INPUT} font-mono`} />
            </Field>
            <Field label={t.taxRegime}>
              <select value={draft.regime} onChange={(e) => set({ regime: e.target.value as Regime })} className={INPUT}>
                {regimes.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}

        {tab === 'workspace' &&
          (isLabel ? (
            <div className="cv-fade grid grid-cols-2 gap-4">
              <Field label={t.reviewLayout}>
                <select value={draft.prefs.layout} onChange={(e) => setPref({ layout: e.target.value as Prefs['layout'] })} className={INPUT}>
                  <option value="cards">{t.layoutCards}</option>
                  <option value="compact">{t.layoutCompact}</option>
                </select>
              </Field>
              <Field label={t.defaultSort}>
                <select value={draft.prefs.sort} onChange={(e) => setPref({ sort: e.target.value as Sort })} className={INPUT}>
                  <option value="priority">{t.sortPriority}</option>
                  <option value="newest">{t.sortNewest}</option>
                  <option value="budget">{t.sortBudget}</option>
                </select>
              </Field>
              <label className="col-span-2 flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={draft.prefs.autoFlag} onChange={(e) => setPref({ autoFlag: e.target.checked })} className="accent-[#2563EB]" />
                {t.autoFlag}
              </label>
            </div>
          ) : (
            <div className="cv-fade grid grid-cols-2 gap-4">
              <Field label={t.defaultDaw}>
                <input value={draft.prefs.defaultDaw} onChange={(e) => setPref({ defaultDaw: e.target.value })} placeholder="Ableton Live 12" className={INPUT} />
              </Field>
              <Field label={t.defaultSplit}>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.prefs.defaultSplit}
                  onChange={(e) => setPref({ defaultSplit: Math.min(100, Math.max(0, Number(e.target.value))) })}
                  className={`${INPUT} tabular-nums`}
                />
              </Field>
              <Field label={x.wmInterval}>
                <select value={draft.prefs.wm.intervalS} onChange={(e) => setWm({ intervalS: Number(e.target.value) })} className={`${INPUT} tabular-nums`}>
                  {[2, 4, 6].map((s) => (
                    <option key={s} value={s}>
                      {s}s
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={x.wmLevel}>
                <select value={draft.prefs.wm.level} onChange={(e) => setWm({ level: Number(e.target.value) })} className={INPUT}>
                  {WM_LEVELS.map((l, i) => (
                    <option key={l} value={l}>
                      {x.wmLevels[i]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={x.wmRecipient} className="col-span-2">
                <input value={draft.prefs.wm.recipient} onChange={(e) => setWm({ recipient: e.target.value })} placeholder="Northbeam Records · A&R" className={INPUT} />
              </Field>
            </div>
          ))}

        {tab === 'plan' && (
          <div className="cv-fade space-y-2">
            {plans.map((p) => (
              <div key={p.name} className={`rounded-xl border px-4 py-3 ${p.current ? 'border-[#2563EB] bg-[#2563EB]/10' : 'border-white/[0.08]'}`}>
                <p className="text-sm font-semibold text-white">
                  {p.name}
                  {p.current && <span className="ml-2 text-[11px] font-medium text-blue-300">{t.planCurrent}</span>}
                </p>
                <p className="mt-0.5 text-xs text-zinc-400">{p.desc}</p>
              </div>
            ))}
            <p className="pt-1 text-xs text-zinc-400">{t.planFee}</p>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-4">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            {t.cancel}
          </button>
          <button type="submit" className={COBALT_BTN}>
            {t.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Onboarding --------------------------------------------------------------

function Onboarding({ saved, onCreate, onReset }: { saved: Account[]; onCreate: (account: Account) => void; onReset: () => void }) {
  const { t } = useLang();
  const x = useX();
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
    if (name.trim()) onCreate({ name: name.trim(), role, entity, taxId: '', regime: DEFAULT_REGIME[entity], prefs: DEFAULT_PREFS });
  };

  return (
    <div className="grid min-h-screen place-items-center bg-[#121214] px-6 py-12 text-zinc-100 antialiased">
      <form onSubmit={submit} className="cv-fade w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#18181B] p-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
            <span className="text-base font-bold tracking-tight text-white">ClearVault</span>
          </div>
          <LangSwitch />
        </div>
        <h1 className="mt-6 text-2xl font-bold tracking-tight text-white">{t.createAccountTitle}</h1>
        <p className="mt-1 text-sm text-zinc-400">{t.createAccountSub}</p>

        {saved.length > 0 && (
          <div className="mt-5">
            <p className="text-xs font-medium text-zinc-400">{x.savedAccounts}</p>
            <ul className="mt-1.5 flex flex-wrap gap-2">
              {saved.map((a) => (
                <li key={`${a.role}:${a.name}`}>
                  <button type="button" onClick={() => onCreate(a)} className={`inline-flex items-center gap-2 ${GHOST_BTN}`}>
                    {x.continueAs}: <span className="font-semibold text-white">{a.name}</span>
                    <RoleBadge role={a.role} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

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
              <p className="mt-3 text-[15px] font-semibold text-white">{t[title]}</p>
              <p className="mt-1 text-sm text-zinc-400">{t[blurb]}</p>
            </button>
          ))}
        </div>

        <label className="mt-6 block">
          <span className="text-xs font-medium text-zinc-400">{t.nameField}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="organization" className={INPUT} />
        </label>

        <div className="mt-5">
          <p id="entity-label" className="text-xs font-medium text-zinc-400">
            {t.entityField}
          </p>
          <div role="radiogroup" aria-labelledby="entity-label" className="mt-1.5 flex gap-2">
            {(['INDIVIDUAL', 'PFA', 'SRL'] as const).map((value) => (
              <button key={value} type="button" role="radio" aria-checked={entity === value} onClick={() => setEntity(value)} className={chip(entity === value)}>
                {entityLabel(t, value)}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-6">
          <div className="flex items-center gap-3">
            <button type="button" onClick={quickDemo} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
              {t.quickDemo}
            </button>
            <button type="button" onClick={onReset} className="text-xs text-zinc-500 hover:text-zinc-300">
              {x.resetDemo}
            </button>
          </div>
          <button type="submit" className={COBALT_BTN}>
            {t.createAccount}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---- Shared pieces -----------------------------------------------------------

function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { t } = useLang();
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
      className={`m-auto w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} rounded-2xl border border-white/10 bg-[#18181B] text-zinc-100 backdrop:bg-black/70`}
    >
      <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
        <h2 className="text-base font-bold text-white">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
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
  const { t } = useLang();
  return (
    <>
      <div
        aria-hidden="true"
        className={`-mx-4 -mt-4 mb-3 h-14 rounded-t-2xl bg-linear-to-br ${ARTWORK[Math.abs(hashCode(c.id)) % ARTWORK.length]} bg-cover`}
        style={{ backgroundImage: `url(${import.meta.env.BASE_URL}images/vault-banner.svg)`, backgroundPosition: `${Math.abs(hashCode(c.id)) % 100}% 50%` }}
      />
      <p className="truncate text-xs font-semibold text-[#4F86F7]">{c.labelName}</p>
      <h3 className="mt-1 text-[15px] font-semibold text-white">{c.title}</h3>
      <p className="mt-0.5 truncate text-xs text-zinc-400">{c.genre}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className={PILL}>{EUR.format(c.budgetEur)}</span>
        <span className={PILL}>{c.targetBpm} BPM</span>
        <span className={PILL}>
          {t.due} {c.deadline}
        </span>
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
  compact = false,
  proofOk = {},
  review,
}: {
  tracks: PitchSubmission[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string, view: View) => void;
  actions: RowAction[];
  empty: string;
  compact?: boolean;
  proofOk?: Record<string, boolean>;
  review?: Review;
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
    <ul className={`mt-4 ${compact ? 'divide-y divide-white/[0.06]' : 'space-y-1'}`}>
      {tracks.map((s) => {
        const current = player.trackId === s.id;
        const isPlaying = current && player.playing;
        const played = current && player.duration ? Math.round((player.position / player.duration) * WAVE_BARS) : 0;
        return (
          <li
            key={s.id}
            className={`cv-fade flex items-center gap-4 rounded-xl px-3 transition hover:bg-white/[0.03] ${compact ? 'py-2' : 'py-4'} ${s.id === activeId ? 'bg-white/[0.04]' : ''}`}
          >
            {!compact && (
              <div
                aria-hidden="true"
                className={`grid h-16 w-16 shrink-0 place-items-center rounded-lg bg-linear-to-br ring-1 ring-white/10 ${ARTWORK[Math.abs(hashCode(s.id)) % ARTWORK.length]}`}
              >
                <span className="text-lg font-black tracking-tight">{initials(s.creatorName)}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => play(s.id)}
              aria-label={`${isPlaying ? 'Pause' : 'Play'} ${s.title}`}
              className={`grid shrink-0 place-items-center rounded-full border border-white/10 bg-[#222226] text-white transition hover:bg-[#2C2C32] active:scale-95 ${compact ? 'size-8' : 'size-11'} ${isPlaying ? 'cv-pulse' : ''}`}
            >
              {isPlaying ? <Pause className="size-4 fill-current" /> : <Play className="size-4 translate-x-px fill-current" />}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="truncate text-[15px] font-bold text-white">{s.title}</h3>
                <span className={PILL}>{s.bpm || '—'} BPM</span>
                <StatusPill s={s} proof={(review?.proofOk ?? proofOk)[s.id]} />
                <span className={`${PILL} font-mono`}>{s.watermarkHexId}</span>
                {compact && <span className={PILL}>{EUR.format(s.priceEur)}</span>}
              </div>
              <p className="mt-0.5 truncate text-xs font-medium text-[#4F86F7]">{s.creatorName}</p>
              {review && <ReviewControls s={s} review={review} />}
              {!compact && (
                <button
                  type="button"
                  aria-label={`Seek in ${s.title}`}
                  onClick={(e) => seekFrom(s.id, e)}
                  className="mt-2 flex h-7 w-full cursor-pointer items-end gap-[2px]"
                >
                  {waveform(s.sha256Hash).map((h, i) => (
                    <span key={i} style={{ height: `${h}%` }} className={`flex-1 rounded-[1px] ${i < played ? 'bg-white' : 'bg-zinc-700/80'}`} />
                  ))}
                </button>
              )}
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

// Label-only row controls: quick review tags, the local proof toggle and the compare pick.
function ReviewControls({ s, review }: { s: PitchSubmission; review: Review }) {
  const x = useX();
  const on = review.tags[s.id] ?? [];
  const tagBtn = (active: boolean) =>
    `rounded-full border px-2 py-0.5 text-[11px] transition-colors ${active ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200' : 'border-white/10 text-zinc-400 hover:border-white/25 hover:text-zinc-200'}`;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {TAGS.map((g) => (
        <button key={g} type="button" aria-pressed={on.includes(g)} onClick={() => review.onToggleTag(s.id, g)} className={tagBtn(on.includes(g))}>
          {x.tag[g]}
        </button>
      ))}
      {!s.c2paVerified && !s.isAiQuarantined && (
        <button
          type="button"
          aria-pressed={!!review.proofOk[s.id]}
          title={x.proofToggle}
          aria-label={x.proofToggle}
          onClick={() => review.onToggleProof(s.id)}
          className={tagBtn(!!review.proofOk[s.id])}
        >
          Proof ✓
        </button>
      )}
      <label className="ml-1 inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-400">
        <input type="checkbox" checked={review.compareIds.includes(s.id)} onChange={() => review.onToggleCompare(s.id)} className="accent-[#2563EB]" />
        {x.compare}
      </label>
    </div>
  );
}

type ListProps = { activeId: string | null; onSelect: (id: string) => void; onOpen: (id: string, view: View) => void };

// ---- Label: Castings & Catalog ---------------------------------------------

function LabelCatalog({
  labelName,
  castings,
  tracks,
  prefs,
  onPrefs,
  isUnlockedMaster,
  onCreateCasting,
  review,
  onCompare,
  ...listProps
}: ListProps & {
  labelName: string;
  castings: CastingBrief[];
  tracks: PitchSubmission[];
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  isUnlockedMaster: boolean;
  onCreateCasting: (c: CastingBrief) => void;
  review: Review;
  onCompare: () => void;
}) {
  const { t } = useLang();
  const x = useX();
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
        <h2 className="text-3xl font-bold tracking-tight text-white">{t.activeCastings}</h2>
        <button type="button" onClick={() => setCreating(true)} className={`inline-flex items-center gap-1.5 ${COBALT_BTN}`}>
          <Plus className="size-4" />
          {t.createCasting}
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
                className={`h-full w-full overflow-hidden rounded-2xl border p-4 text-left transition-colors ${
                  c.id === briefId ? 'border-[#2563EB] bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#18181B] hover:border-white/20'
                }`}
              >
                <CastingMeta c={c} />
                <p className="mt-3 text-xs text-zinc-400 tabular-nums">{t.pitchesReceived(count)}</p>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-10 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold tracking-tight text-white">{t.receivedPitches}</h2>
        {brief && (
          <button
            type="button"
            onClick={() => setBriefId(null)}
            className="inline-flex items-center gap-1 rounded-full border border-[#2563EB]/50 bg-[#2563EB]/10 py-0.5 pr-1.5 pl-2.5 text-xs text-blue-200 hover:bg-[#2563EB]/20"
          >
            {brief.title}
            <span className="sr-only">({t.clearFilter})</span>
            <X className="size-3" aria-hidden="true" />
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            {t.sortBy}
            <select
              value={prefs.sort}
              onChange={(e) => onPrefs({ ...prefs, sort: e.target.value as Sort })}
              className="rounded-full border border-white/15 bg-[#121214] px-3 py-1 text-xs text-zinc-200 [color-scheme:dark]"
            >
              <option value="priority">{t.sortPriority}</option>
              <option value="newest">{t.sortNewest}</option>
              <option value="budget">{t.sortBudget}</option>
            </select>
          </label>
          <button
            type="button"
            onClick={onCompare}
            disabled={review.compareIds.length < 2}
            className={`inline-flex items-center gap-1.5 ${GHOST_BTN} disabled:opacity-50`}
          >
            <Columns2 className="size-3.5" />
            {x.compare} ({review.compareIds.length})
          </button>
          <select
            aria-label={t.reviewLayout}
            value={prefs.layout}
            onChange={(e) => onPrefs({ ...prefs, layout: e.target.value as Prefs['layout'] })}
            className="rounded-full border border-white/15 bg-[#121214] px-3 py-1 text-xs text-zinc-200 [color-scheme:dark]"
          >
            <option value="cards">{t.layoutCards}</option>
            <option value="compact">{t.layoutCompact}</option>
          </select>
        </div>
      </div>

      <div role="radiogroup" aria-label="Filter pitches" className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={f.id === filterId} onClick={() => setFilterId(f.id)} className={chip(f.id === filterId)}>
            {t[f.label]}
          </button>
        ))}
      </div>

      <PitchList
        tracks={visible}
        review={review}
        compact={prefs.layout === 'compact'}
        actions={[
          { label: t.openProofLab, view: 'casting' },
          { label: t.openEscrow, view: 'deals' },
        ]}
        empty={brief ? t.noMatchBrief(brief.title, t[filter.label]) : t.noMatch(t[filter.label])}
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
  const { t } = useLang();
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
    <Modal title={t.createCasting} onClose={onClose}>
      <form onSubmit={submit} className="grid grid-cols-2 gap-4">
        <Field label={t.briefTitle} className="col-span-2">
          <input name="title" required placeholder="Night-time car commercial" className={INPUT} />
        </Field>
        <Field label={t.genre} className="col-span-2">
          <input name="genre" required placeholder="Synthwave, Electronic" className={INPUT} />
        </Field>
        <Field label={t.budget}>
          <input name="budget" type="number" required min={1} step={1} defaultValue={1000} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label={t.targetBpm}>
          <input name="bpm" type="number" required min={40} max={240} defaultValue={120} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label={t.deadline} className="col-span-2">
          <input name="deadline" type="date" required className={`${INPUT} tabular-nums`} />
        </Field>
        <div className="col-span-2 mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            {t.cancel}
          </button>
          <button type="submit" className={COBALT_BTN}>
            {t.publishCasting}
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
  proofOk,
  onSubmitPitch,
  ...listProps
}: ListProps & {
  account: Account;
  castings: CastingBrief[];
  tracks: PitchSubmission[];
  proofOk: Record<string, boolean>;
  onSubmitPitch: (brief: CastingBrief, title: string, bpm: number, file: File | null) => Promise<void>;
}) {
  const { t } = useLang();
  const [briefFor, setBriefFor] = useState<CastingBrief | null>(null);
  const mine = tracks.filter((s) => s.creatorName === account.name);

  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <h2 className="text-3xl font-bold tracking-tight text-white">{t.availableCastings}</h2>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {castings.map((c) => {
          const sent = mine.filter((s) => s.briefId === c.id).length;
          return (
            <li key={c.id} className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#18181B] p-4">
              <CastingMeta c={c} />
              <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                <span className="text-xs text-zinc-400 tabular-nums">{sent ? t.submitted(sent) : ''}</span>
                <button
                  type="button"
                  onClick={() => setBriefFor(c)}
                  className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
                >
                  {t.submitToCasting}
                </button>
              </div>
            </li>
          );
        })}
        {castings.length === 0 && <li className="text-sm text-zinc-400">{t.noCastings}</li>}
      </ul>

      <h2 className="mt-10 text-xl font-bold tracking-tight text-white">{t.myPitches}</h2>
      <PitchList tracks={mine} proofOk={proofOk} actions={[{ label: t.navLabArtist, view: 'casting' }]} empty={t.noPitchesYet} {...listProps} />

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
  const { t } = useLang();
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
    <Modal title={t.submitTo(brief.title)} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-2 gap-4">
        <Field label={t.trackTitle} className="col-span-2">
          <input name="title" required className={INPUT} />
        </Field>
        <Field label="BPM">
          <input name="bpm" type="number" required min={40} max={240} defaultValue={brief.targetBpm} className={`${INPUT} tabular-nums`} />
        </Field>
        <Field label={t.audioOptional}>
          <input
            name="file"
            type="file"
            accept=".mp3,.wav,audio/mpeg,audio/wav"
            className={`${INPUT} py-1.5 text-xs file:mr-2 file:rounded-full file:border-0 file:bg-white/10 file:px-2.5 file:py-1 file:text-xs file:text-zinc-200`}
          />
        </Field>
        {state === 'error' && <p className="col-span-2 text-xs text-rose-400">{t.fileError}</p>}
        <div className="col-span-2 mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            {t.cancel}
          </button>
          <button type="submit" disabled={state === 'busy'} className={COBALT_BTN}>
            {state === 'busy' ? t.hashing : t.submitPitch}
          </button>
        </div>
      </form>
    </Modal>
  );
}
