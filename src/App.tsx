import { Component, createContext, lazy, Suspense, useContext, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Bell, Briefcase, ChevronRight, Radar, Columns2, Disc3, FileCheck2, FlaskConical, Pause, Play, Plus, Search, Settings, ShieldCheck, Upload, X } from 'lucide-react';
import AudioEngineAndTracer, { Artwork, fmt, registerStemFiles, stemFilesFor, transport, useDuration, waveform, type WatermarkPrefs } from './components/AudioEngineAndTracer';
import type { AudioVerificationResult } from './components/ProofLab/interfaces';
import type { CastingBrief, LicenseReceipt, PitchSubmission, StemTrack, UserRole } from './types';
import { demoSpliceReceipt, readCertificate } from './services/externalRecognitionAdapter';
import { setLang, useLang } from './i18n';
import { DecisionControls, clearanceStatus, useForensicStrings, type AuditEntry, type ForensicRecord } from './components/SampleForensicsPanel';
import type { SampleClearanceAnnex } from './utils/clearanceAnnexPdf';
import ModularNegotiationPanel from './components/ModularNegotiationPanel';
import LandingPage from './components/LandingPage';
import { acceptOffer, activeOfferFor, counterOffer, createOffer, declineOffer, parseOffers, selectedAssets, type ModularCounterOffer, type NegotiationError, type NegotiationResult, type NegotiationRole } from './types/negotiation';
import { SHOWCASE_AUDIO, SHOWCASE_FALLBACK_AUDIO, SHOWCASE_ID, showcaseSubmission } from './utils/showcaseCase';

// The two heavy modules load on first visit, keeping them out of the initial bundle.
const CastingAndProofLab = lazy(() => import('./components/CastingAndProofLab'));
const DealEscrowAndLegal = lazy(() => import('./components/DealEscrowAndLegal'));
const ArtistDealsAndPayouts = lazy(() => import('./components/ArtistDealsAndPayouts'));
const PlagiarismForensicsLab = lazy(() => import('./components/PlagiarismForensicsLab'));
const ShowcaseCase = lazy(() => import('./components/ShowcaseCase'));

type T = ReturnType<typeof useLang>['t'];
type View = 'catalog' | 'casting' | 'ip' | 'deals';
type Entity = PitchSubmission['entityType'];
type Sort = 'priority' | 'newest' | 'budget' | 'bpm';
type Regime = 'micro' | 'profit' | 'norm' | 'individual';
type Prefs = { layout: 'cards' | 'compact'; sort: Sort; autoFlag: boolean; quarantineBelow: number; defaultDaw: string; defaultSplit: number; wm: WatermarkPrefs };
type Account = { name: string; role: UserRole; entity: Entity; taxId: string; regime: Regime; prefs: Prefs };
type RowAction = { label: string; view: View };
type EventKind = 'upload' | 'quarantine' | 'review' | 'verified' | 'sealed' | OfferEventKind;
type OfferEventKind = 'offer' | 'counter' | 'offerAccepted' | 'offerDeclined';
// `resolved`: a review/quarantine item that was triaged (approved or re-quarantined) and left the queue.
// `note`: what the reviewer asked for (e.g. a missing licence certificate); the artist sees it in their inbox.
// `actor`: the side that caused a negotiation event; it is hidden from that side's own inbox.
type VaultEvent = { id: string; kind: EventKind; pitchId: string; title: string; who: string; at: number; read: boolean; resolved?: boolean; note?: string; sample?: boolean; actor?: NegotiationRole };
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
const DEFAULT_PREFS: Prefs = { layout: 'cards', sort: 'priority', autoFlag: true, quarantineBelow: 80, defaultDaw: '', defaultSplit: 50, wm: DEFAULT_WM };
const DAWS = ['Ableton Live 12', 'FL Studio 21', 'Logic Pro', 'REAPER', 'Pro Tools', 'Cubase', 'Studio One'];

// Artist upload package: kept beside PitchSubmission (types.ts is frozen), keyed by pitch id.
type StemName = StemTrack['name'];
const STEM_NAMES: StemName[] = ['Drums', 'Bass', 'Vocals', 'Synth'];
// `url` is a session object URL; it is stripped when saved, so a reload keeps names and sizes only.
type FileRef = { name: string; size: number; url?: string };
type UploadPackage = { raw: FileRef; master: FileRef; daw: string; project: FileRef; stems: FileRef[]; lyrics: 'original' | 'licensed'; lyricsProof?: FileRef };
type PitchUpload = { title: string; bpm: number; raw: File; master: File; daw: string; project: File; stems: File[]; lyricsProof: File | null };
const PackagesCtx = createContext<Record<string, UploadPackage>>({});
const ForensicsCtx = createContext<Record<string, ForensicRecord>>({});
const ACCEPT = { audio: '.wav,.aiff,.flac,.mp3', stem: '.wav,.aiff,.mp3', daw: '.als,.flp,.logicx,.rpp,.ptx,.cpr,.song,.zip', proof: '.pdf,.json,.png,.jpg,.jpeg,.webp' };
const fitsAccept = (f: File, accept: string) => accept.split(',').some((ext) => f.name.toLowerCase().endsWith(ext));
const fmtSize = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// Multi-select fills the slot a filename names (kick.wav → Drums), else the first free one; the rest are extras.
const STEM_HINT = [/drum|kick|snare|perc|beat/i, /bass|sub/i, /voc|vox|lead|sing/i, /synth|pad|key|chord|arp/i];
function assignStems(slots: (File | null)[], extra: File[], files: File[]) {
  const next = [...slots];
  const rest = [...extra];
  for (const f of files) {
    const hinted = STEM_HINT.findIndex((r) => r.test(f.name));
    const i = hinted >= 0 && !next[hinted] ? hinted : next.findIndex((x) => !x);
    if (i >= 0) next[i] = f;
    else rest.push(f);
  }
  return { slots: next, extra: rest };
}
const WM_LEVELS = [0.06, 0.12, 0.2] as const;
const TAGS: Tag[] = ['shortlist', 'aiReview', 'syncReady'];

// Sonic Mood: a brief's palette, inherited by every pitch sent to it. Colors live only in this badge.
type Mood = 'tape' | 'brass' | 'synth' | 'acoustic';
const MOODS: Record<Mood, { label: string; color: string; wave: string }> = {
  tape: { label: 'Analog Tape', color: '#D97706', wave: 'M0 6 Q3 1 6 6 T12 6 T18 6 T24 6' },
  brass: { label: 'Cine Brass', color: '#E11D48', wave: 'M0 10 L4 2 L8 10 L12 2 L16 10 L20 2 L24 10' },
  synth: { label: 'Midnight Synth', color: '#6366F1', wave: 'M0 10 V2 H6 V10 H12 V2 H18 V10 H24' },
  acoustic: { label: 'Acoustic Stem', color: '#0D9488', wave: 'M0 6 C4 0 8 12 12 6 S20 0 24 6' },
};
const moodOf = (genre: string): Mood =>
  /synth|electro|wave|techno|house/i.test(genre)
    ? 'synth'
    : /cinema|trailer|orchestr|brass|epic|score/i.test(genre)
      ? 'brass'
      : /acoustic|folk|indie|ambient|piano|guitar/i.test(genre)
        ? 'acoustic'
        : 'tape';

type Clearance = 'verified' | 'proof' | 'review' | 'quarantine';
const clearanceOf = (s: PitchSubmission, proof = false): Clearance =>
  s.isAiQuarantined ? 'quarantine' : s.c2paVerified ? 'verified' : proof ? 'proof' : 'review';
// 3 points off per BPM away from the brief's target tempo.
const briefMatch = (s: PitchSubmission, brief?: CastingBrief) =>
  brief ? Math.max(0, Math.min(100, Math.round(100 - 3 * Math.abs(s.bpm - brief.targetBpm)))) : null;
const CLEARANCE_TONE: Record<Clearance, string> = {
  verified: 'text-emerald-400',
  proof: 'text-teal-300',
  review: 'text-amber-300',
  quarantine: 'text-rose-400',
};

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
    loading: 'Se încarcă modulul…',
    wmInterval: 'Interval puls watermark',
    wmLevel: 'Intensitate puls',
    wmLevels: ['Discret', 'Mediu', 'Puternic'],
    wmRecipient: 'Destinatar copie audiție (pentru Leak Tracer)',
    sortBpm: 'BPM',
    totalUploads: 'Total încărcări',
    search: 'Caută titlu, artist, brief…',
    allMoods: 'Toate mood-urile',
    match: (m: number | null, c: Clearance, stems: number, daw = false) =>
      c === 'quarantine'
        ? 'Carantină AI · suspiciune de clonare vocală'
        : `${m === null ? '' : `${m}% potrivire brief · `}${c === 'verified' ? `C2PA verificat + ${stems} stem-uri gata` : c === 'proof' ? `Proof verificat (fără C2PA) + ${stems} stem-uri` : daw ? 'Necesită review · rulează verificarea pe pachet' : 'Necesită review · lipsește dovada DAW'}`,
    approve: 'Aprobă',
    quarantine: 'Carantină',
    approved: (t: string) => `„${t}” aprobat`,
    quarantined: (t: string) => `„${t}” trimis în carantină`,
    sentToEscrow: (t: string) => `„${t}” a fost trimis în Deal Escrow`,
    dealSealed: (t: string) => `Contract sigilat pentru „${t}”`,
    demoLoaded: 'Scenariul demo a fost încărcat',
    demoControls: 'Demo',
    loadDemo: 'Încarcă scenariul demo complet',
    tourTitle: 'Tur ghidat · 60 de secunde',
    tourSteps: ['Scanează mood-urile și ascultă stem-urile', 'Detectează sample-urile în IP Lab', 'Echilibrează split-urile și sigilează escrow-ul'],
    tourGo: 'Deschide',
    tourDone: 'Închide turul',
    quarantineBelow: 'Necesită review sub scorul de autorat uman',
    defaultDawOther: 'Alt DAW (scrie)',
    uploadDemo: 'Încarcă demo',
    pickCasting: 'Casting',
    rawLabel: 'Varianta RAW (Pre-Master)',
    rawHint: 'Mixajul brut, nelimitat și nemasterizat — necesar pentru comparația dinamică și auditul de origine.',
    masterLabel: 'Varianta Completă (Final Master)',
    masterHint: 'Versiunea finală masterizată care va fi redată în audiția protejată cu watermark.',
    dawLabel: 'Proiectul DAW (fișierul sursă de producție)',
    dawHint: 'Fișierul nativ al sesiunii de lucru pentru dovada compoziției umane.',
    stemsLabel: 'Stem-urile piesei (minim 4 piste separate)',
    stemsCount: (n: number) => `Stems încărcate: ${n} / 4 min.`,
    addStems: 'Selectează mai multe stem-uri',
    chooseFile: 'Alege fișier',
    remove: 'Elimină',
    wrongType: (a: string) => `Format neacceptat. Acceptat: ${a}`,
    lyricsSection: 'Drepturi Terțe & Sample-uri Achiziționate',
    lyricsProofLabel: 'Dovada Achiziției / Licenței pentru Sample (Certificat sau Chitanță)',
    lyricsBlock: 'Ai bifat utilizarea unor sample-uri achiziționate. Încarcă certificatul de licență sau chitanța pentru sample înainte de a trimite piesa.',
    lyricsAttached: 'Licență Sample Atașată',
    lyricsOriginalNote: 'Producție 100% originală (fără sample-uri terțe)',
    missingZones: 'Completează cele 4 zone obligatorii (RAW, Master, proiect DAW, minim 4 stem-uri).',
    stemsBadge: (n: number) => `${n} Stems`,
    lyricsLicensed: 'Sample Licențiat (Dovadă Atașată)',
    lyricsOriginal: 'Fără Sample-uri Terțe',
    demoReceipt: 'Atașează chitanță demo validă (Splice_License_SPL-94821.json)',
    viewProof: 'Vezi dovada',
    openRaw: 'Ascultă RAW',
    pkg: 'Pachet',
    loadFlagged: 'Demo sample marcat',
    loadClean: 'Demo curat verificat',
    flaggedLoaded: 'Demo forensics: „Velvet Static” — rulează scanarea',
    cleanLoaded: 'Demo forensics: „Night Drive (Demo)” — rulează scanarea',
    sampleQuarantine: 'Carantină sample',
    sampleLine: 'Carantină sample · potrivire nelicențiată ≥ 72%',
    scanFlagged: (t: string, n: number) => `„${t}”: ${n} potrivire(i) nelicențiate — în carantină`,
    scanClean: (t: string) => `„${t}”: 0 potriviri nelicențiate · verificat`,
    clearance: 'Clearance sample & copyright',
    clearanceNone: 'Scanarea forensică nu a fost rulată',
    receiptJson: 'Manifest C2PA (JSON-LD)',
    receiptAddendum: 'Anexa A contract (PDF)',
    warranty: 'Garanție anti-încălcare: Cedentul garantează că opera nu conține sample-uri, loop-uri sau înregistrări ale terților în afara celor listate și licențiate mai jos, și despăgubește Cesionarul pentru orice pretenție de drept de autor sau drepturi conexe.',
    tax: { SRL: 'SRL — factură B2B; impozitul (micro/profit) este declarat de entitate.', PFA: 'PFA — factură; impozit pe venit 10% și CAS/CASS declarate de PFA.', INDIVIDUAL: 'PF — reținere la sursă: impozit 10% din venitul net din drepturi de autor + CASS.' } as Record<Entity, string>,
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
    loading: 'Loading module…',
    wmInterval: 'Watermark pulse interval',
    wmLevel: 'Pulse intensity',
    wmLevels: ['Subtle', 'Medium', 'Strong'],
    wmRecipient: 'Audition copy recipient (for Leak Tracer)',
    sortBpm: 'BPM',
    totalUploads: 'Total uploads',
    search: 'Search title, artist, brief…',
    allMoods: 'All moods',
    match: (m: number | null, c: Clearance, stems: number, daw = false) =>
      c === 'quarantine'
        ? 'AI quarantined · voice-clone suspicion'
        : `${m === null ? '' : `${m}% brief match · `}${c === 'verified' ? `C2PA verified + ${stems} stems ready` : c === 'proof' ? `Proof verified (no C2PA) + ${stems} stems` : daw ? 'Needs review · run the checks on the package' : 'Needs review · missing DAW proof'}`,
    approve: 'Approve',
    quarantine: 'Quarantine',
    approved: (t: string) => `“${t}” approved`,
    quarantined: (t: string) => `“${t}” sent to quarantine`,
    sentToEscrow: (t: string) => `“${t}” sent to Deal Escrow`,
    dealSealed: (t: string) => `Deal sealed for “${t}”`,
    demoLoaded: 'Demo scenario loaded',
    demoControls: 'Demo',
    loadDemo: 'Load full demo scenario',
    tourTitle: 'Guided tour · 60 seconds',
    tourSteps: ['Scan moods & audition stems', 'Detect samples in the IP Lab', 'Balance splits & seal escrow'],
    tourGo: 'Open',
    tourDone: 'End tour',
    quarantineBelow: 'Needs review below human authorship score',
    defaultDawOther: 'Other DAW (type)',
    uploadDemo: 'Upload Demo',
    pickCasting: 'Casting',
    rawLabel: 'RAW version (Pre-Master)',
    rawHint: 'The raw, unlimited, unmastered mix — needed for the dynamics comparison and origin audit.',
    masterLabel: 'Full version (Final Master)',
    masterHint: 'The final mastered version, played in the watermark-protected audition.',
    dawLabel: 'DAW project (production source file)',
    dawHint: 'The native session file, as proof of human composition.',
    stemsLabel: 'Track stems (at least 4 separate tracks)',
    stemsCount: (n: number) => `Stems uploaded: ${n} / 4 min.`,
    addStems: 'Select several stems',
    chooseFile: 'Choose file',
    remove: 'Remove',
    wrongType: (a: string) => `Unsupported format. Accepted: ${a}`,
    lyricsSection: 'Third-Party Rights & Purchased Samples',
    lyricsProofLabel: 'Proof of Sample Purchase / License (Certificate or Receipt)',
    lyricsBlock: 'You ticked purchased samples. Upload the sample license certificate or receipt before submitting the track.',
    lyricsAttached: 'Sample License Attached',
    lyricsOriginalNote: '100% original production (no third-party samples)',
    missingZones: 'Fill the 4 required zones (RAW, Master, DAW project, at least 4 stems).',
    stemsBadge: (n: number) => `${n} Stems`,
    lyricsLicensed: 'Licensed Sample (Proof Attached)',
    lyricsOriginal: 'No Third-Party Samples',
    demoReceipt: 'Attach valid demo receipt (Splice_License_SPL-94821.json)',
    viewProof: 'View proof',
    openRaw: 'Play RAW',
    pkg: 'Package',
    loadFlagged: 'Flagged sample demo',
    loadClean: 'Clean verified demo',
    flaggedLoaded: 'Forensics demo: “Velvet Static” — run the scan',
    cleanLoaded: 'Forensics demo: “Night Drive (Demo)” — run the scan',
    sampleQuarantine: 'Sample quarantine',
    sampleLine: 'Sample quarantine · unlicensed match ≥ 72%',
    scanFlagged: (t: string, n: number) => `“${t}”: ${n} unlicensed match(es) — quarantined`,
    scanClean: (t: string) => `“${t}”: 0 unlicensed matches · verified`,
    clearance: 'Sample & copyright clearance',
    clearanceNone: 'Forensic scan not run yet',
    receiptJson: 'C2PA manifest (JSON-LD)',
    receiptAddendum: 'Contract Annex A (PDF)',
    warranty: 'Anti-infringement warranty: the Assignor warrants the work contains no third-party samples, loops or recordings other than those listed and licensed below, and indemnifies the Assignee against any copyright or neighbouring-rights claim.',
    tax: { SRL: 'SRL — B2B invoice; corporate tax (micro/profit) declared by the entity.', PFA: 'PFA — invoice; 10% income tax and CAS/CASS declared by the PFA.', INDIVIDUAL: 'PF — withheld at source: 10% tax on net copyright income + CASS.' } as Record<Entity, string>,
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
  packages: 'cv_upload_packages',
  forensics: 'cv_forensics',
  audit: 'cv_forensic_audit',
  lyricsWeights: 'cv_lyrics_weights', // written by utils/lyricsSimilarity; listed so reset and version bumps clear it
  offers: 'clearvault_negotiations_v2', // modular negotiations, shared by the label and artist accounts
} as const;

// Bump when the saved shape or the seed scenario changes: older saves are dropped instead of half-loading.
const STORE_VERSION = '5';
try {
  if (localStorage.getItem('cv_version') !== STORE_VERSION) {
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem('cv_modular_offers_v1'); // pre-v4 negotiations key
    localStorage.setItem('cv_version', STORE_VERSION);
  }
} catch {
  // Storage unavailable: the app runs in memory.
}

function load<V>(key: string, fallback: V): V {
  try {
    const raw = localStorage.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : null;
    // Reject a save of the wrong shape (array vs record) instead of crashing on .map/.filter later.
    if (v === null || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(fallback)) return fallback;
    return Array.isArray(v) ? (v.filter((e) => e && typeof e === 'object') as V) : (v as V);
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

const NAV = [
  { id: 'catalog', icon: Disc3, label: { LABEL_AR: 'navCatalogLabel', CREATOR_B2B: 'navCatalogArtist' } },
  // Artist-only: labels audit samples in the IP Lab's Tool 1 instead.
  { id: 'casting', icon: FlaskConical, label: { LABEL_AR: 'navLabArtist', CREATOR_B2B: 'navLabArtist' } },
  { id: 'ip', icon: Radar, label: { LABEL_AR: 'navIp', CREATOR_B2B: 'navIp' } },
  { id: 'deals', icon: Briefcase, label: { LABEL_AR: 'navDealsLabel', CREATOR_B2B: 'navDealsArtist' } },
] as const;

type Filter = {
  id: string;
  label: (t: T) => string;
  test: (s: PitchSubmission, unlocked: boolean, proof: boolean, negotiating: boolean) => boolean;
};

// Same rule as the studio banner's "awaiting review" count (with auto-flag on): quarantined, or no C2PA and no local proof.
const awaitingReview = (s: PitchSubmission, proof: boolean) => s.status !== 'CLEARED' && (s.isAiQuarantined || (!s.c2paVerified && !proof));
const FILTERS: Filter[] = [
  { id: 'all', label: (t) => t.lc.fAll, test: () => true },
  { id: 'review', label: (t) => t.lc.fAwaiting, test: (s, _u, proof) => awaitingReview(s, proof) },
  { id: 'c2pa', label: (t) => t.c2paVerified, test: (s) => s.c2paVerified },
  { id: 'ai', label: (t) => t.lc.fFlagged, test: (s) => s.isAiQuarantined },
  { id: 'negotiation', label: (t) => t.lc.fNegotiation, test: (_s, _u, _p, negotiating) => negotiating },
  { id: 'protected', label: (t) => t.protectedF, test: (s, unlocked) => s.status !== 'CLEARED' && !unlocked },
  { id: 'unlocked', label: (t) => t.masterUnlocked, test: (s, unlocked) => s.status === 'CLEARED' || unlocked },
];

// Lower = reviewed first: quarantined, then unverified, then verified, then cleared.
const priority = (s: PitchSubmission) => (s.status === 'CLEARED' ? 3 : s.isAiQuarantined ? 0 : s.c2paVerified ? 2 : 1);
const SORTS: Record<Sort, (a: PitchSubmission, b: PitchSubmission) => number> = {
  priority: (a, b) => priority(a) - priority(b),
  newest: () => 0, // submissions are already stored newest first
  budget: (a, b) => b.priceEur - a.priceEur,
  bpm: (a, b) => a.bpm - b.bpm,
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
const STEMS_DIR = `${import.meta.env.BASE_URL}audio/stems/`;
// Forensics demo: real per-stem files, so the deck's Solo/Mute and the scan both use them.
registerStemFiles(`${AUDIO}velvet-static_master.wav`, {
  Drums: `${STEMS_DIR}velvet-static_drums.wav`,
  Bass: `${STEMS_DIR}velvet-static_bass.wav`,
  Vocals: `${STEMS_DIR}velvet-static_vocals.wav`,
  Synth: `${STEMS_DIR}velvet-static_synth.wav`,
});

const WAVE_BARS = 90;

const hashCode = (str: string) => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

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
    priceEur: 1800,
    splitPercent: 50,
    status: 'AUDITION',
    stems: stems('sub-001'),
    sampleDeclaration: 'original',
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
    sampleDeclaration: 'original',
  },
  {
    id: 'sub-003',
    briefId: 'brief-002',
    title: 'Glass Horizon',
    creatorName: 'Elena Marin',
    entityType: 'INDIVIDUAL',
    taxId: '',
    bpm: 95,
    audioUrl: `${AUDIO}glass-horizon_cue.wav`,
    sha256Hash: '4c1f7b2e9a0d6c3f8e1b5a7d2c9f0e4b6a3d8c1f5e2b9a7d0c4f6e3b8a1d5c2f',
    c2paVerified: false,
    isAiQuarantined: false,
    watermarkHexId: '0x4C1F7B',
    priceEur: 900,
    splitPercent: 30,
    status: 'AUDITION',
    stems: stems('sub-003'),
    sampleDeclaration: 'original',
  },
  {
    id: 'sub-004',
    briefId: 'brief-001',
    title: 'Velvet Static',
    creatorName: 'Andrei Pop',
    entityType: 'PFA',
    taxId: 'RO41234567',
    bpm: 120,
    audioUrl: `${AUDIO}velvet-static_master.wav`,
    sha256Hash: '9e2d4a7c1b8f3e6d0a5c9b2f7e4d1a8c3b6f9e0d2a7c5b8f1e4d9a6c3b0f7e2d',
    c2paVerified: true,
    isAiQuarantined: false,
    watermarkHexId: '0x9E2D4A',
    priceEur: 1500,
    splitPercent: 50,
    status: 'AUDITION',
    stems: stems('sub-004'),
    sampleDeclaration: 'original',
  },
  // Same bundled stems as Velvet Static, but the artist declared the Splice vocal loop and attached its receipt.
  {
    id: 'sub-005',
    briefId: 'brief-001',
    title: 'Midnight Vox (Splice Licensed)',
    creatorName: 'Andrei Pop',
    entityType: 'PFA',
    taxId: 'RO41234567',
    bpm: 120,
    audioUrl: `${AUDIO}velvet-static_master.wav`,
    sha256Hash: '5b1d93e07a4c2f8b6d1e9a3c7f0b4d2e8a6c1f9b3d7e0a5c2f8b4d1e6a9c3f07',
    c2paVerified: true,
    isAiQuarantined: false,
    watermarkHexId: '0x5B1D93',
    priceEur: 1500,
    splitPercent: 50,
    status: 'AUDITION',
    stems: stems('sub-005'),
    sampleDeclaration: 'licensed',
    licenseReceipt: {
      fileName: 'Splice_Receipt_SPL-94821.json',
      licensor: 'Splice Sounds',
      pack: 'Midnight Noir Vocal Pack',
      licenseId: 'SPL-94821',
      licensee: 'Andrei Pop',
      entity: 'PFA',
      expires: '2027-12-31',
      readable: true,
      sha256: 'c4e81a5f2d9b7e3a0c6f1d8b4e2a9c7f3b5d0e8a1c6f4b2d9e7a3c0f5b8d1e64',
      uploadedAt: '2026-12-01T10:24:00.000Z',
    },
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
// Two seeded label offers to the demo artist (Andrei Pop): a full-track casting buyout and a lyrics-only modular offer.
const ALL_ASSETS = { drums: true, bass: true, vocals: true, synth: true, lyrics: true };
const LYRICS_ONLY = { drums: false, bass: false, vocals: false, synth: false, lyrics: true };
const seedOffer = (p: PitchSubmission, label: string, amountEur: number, selected: typeof ALL_ASSETS, splits: ModularCounterOffer['currentOffer']['splits'], note: string, at: number): ModularCounterOffer => {
  const timestamp = new Date(at).toISOString();
  const rev = { authorRole: 'LABEL' as const, authorName: label, amountEur, selectedAssets: selected, rightsRegime: 'EXCLUSIVE_PARTIAL_BUYOUT' as const, splits, note, timestamp };
  return {
    id: `offer-${p.id}-seed`,
    pitchId: p.id,
    trackTitle: p.title,
    trackBpm: p.bpm,
    fromLabelName: label,
    fromLabelEntity: 'SRL',
    toArtistName: p.creatorName,
    toArtistEntity: p.entityType,
    originalFullPriceEur: p.priceEur,
    currentOffer: rev,
    history: [rev],
    status: 'PENDING_ARTIST_REVIEW',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
};
const SEED_OFFERS: ModularCounterOffer[] = [
  seedOffer(SEED[0], 'Global Records', 1800, ALL_ASSETS, { leadCreator: 60, coProducer: 10, label: 30 }, 'Piesa a câștigat castingul nostru: cumpărăm piesa completă, toate stem-urile și versurile, la prețul integral.', SESSION_START - 3_000_000),
  seedOffer(SEED[3], 'Northbeam Records', 650, LYRICS_ONLY, { leadCreator: 50, coProducer: 20, label: 30 }, 'Ne place enorm textul de la Velvet Static pentru un release intern. Oferim €650 pentru buyout exclusiv doar pe versuri; păstrezi 100% drepturile pe beat și voce.', SESSION_START - 10_000),
];
const offerEvent = (o: ModularCounterOffer): VaultEvent => ({
  ...newEvent('offer', { id: o.pitchId, title: o.trackTitle, creatorName: o.toArtistName }, Date.parse(o.createdAt)),
  actor: 'LABEL',
  note: `€${o.currentOffer.amountEur} · ${selectedAssets(o.currentOffer.selectedAssets).join(' + ')}`,
});
const SEED_EVENTS: VaultEvent[] = [
  offerEvent(SEED_OFFERS[1]),
  newEvent('upload', SEED[3], SESSION_START - 20_000),
  newEvent('review', SEED[2], SESSION_START - 30_000),
  newEvent('upload', SEED[2], SESSION_START - 40_000),
  newEvent('quarantine', SEED[1], SESSION_START - 60_000),
  newEvent('upload', SEED[1], SESSION_START - 120_000),
  offerEvent(SEED_OFFERS[0]),
  newEvent('verified', SEED[0], SESSION_START - 3_600_000),
  newEvent('upload', SEED[0], SESSION_START - 3_700_000),
];

export default function App() {
  const { t } = useLang();
  const x = useX();
  const fstr = useForensicStrings();
  const [accounts, setAccounts] = useState(() => load<Account[]>(KEYS.accounts, []).map(withDefaults));
  const [account, setAccountState] = useState<Account | null>(() => {
    const s = load<Pick<Account, 'name' | 'role'> | null>(KEYS.session, null);
    return (s && accounts.find((a) => sameAccount(a, s))) ?? null;
  });
  const [rawView, setView] = useState<View>('catalog');
  const [castings, setCastings] = useState(() => load(KEYS.castings, SEED_CASTINGS));
  const [submissions, setSubmissions] = useState(() => load(KEYS.submissions, SEED));
  const [activeId, setActiveId] = useState<string | null>(() => submissions[0]?.id ?? null);
  const [isUnlockedMaster, setIsUnlockedMaster] = useState(false);
  const [events, setEvents] = useState(() => load(KEYS.events, SEED_EVENTS));
  const [tags, setTags] = useState(() => load<Record<string, Tag[]>>(KEYS.tags, {}));
  const [proofOk, setProofOk] = useState(() => load<Record<string, boolean>>(KEYS.proof, {}));
  const [packages, setPackages] = useState(() => load<Record<string, UploadPackage>>(KEYS.packages, {}));
  const [forensics, setForensics] = useState(() => load<Record<string, ForensicRecord>>(KEYS.forensics, {}));
  const [audit, setAudit] = useState(() => load<Record<string, AuditEntry[]>>(KEYS.audit, {}));
  const [offers, setOffers] = useState(() => parseOffers(load<unknown[]>(KEYS.offers, SEED_OFFERS)));
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [panel, setPanel] = useState<'inbox' | 'settings' | 'compare' | 'negotiate' | null>(null);
  const [query, setQuery] = useState('');
  const incomingIdx = useRef(0);
  const [toast, setToast] = useState<string | null>(null);
  const [tour, setTour] = useState<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => save(KEYS.accounts, accounts), [accounts]);
  useEffect(() => save(KEYS.session, account && { name: account.name, role: account.role }), [account]);
  useEffect(() => save(KEYS.castings, castings), [castings]);
  // Object URLs of uploaded files die with the page, so they are not persisted.
  useEffect(() => save(KEYS.submissions, submissions.map((s) => (s.audioUrl?.startsWith('blob:') ? { ...s, audioUrl: undefined } : s))), [submissions]);
  useEffect(() => save(KEYS.events, events.slice(0, 200)), [events]);
  useEffect(() => save(KEYS.tags, tags), [tags]);
  useEffect(() => save(KEYS.proof, proofOk), [proofOk]);
  useEffect(() => save(KEYS.forensics, forensics), [forensics]);
  useEffect(() => save(KEYS.audit, audit), [audit]);
  useEffect(() => save(KEYS.offers, offers), [offers]);
  useEffect(() => save(KEYS.packages, JSON.parse(JSON.stringify(packages, (k, v: unknown) => (k === 'url' ? undefined : v)))), [packages]);

  // Signing in, or saving settings, upserts the account in the saved list (renames replace the old entry).
  const setAccount = (next: Account | null, previous: Account | null = account) => {
    setAccountState(next);
    if (next) setAccounts((list) => [next, ...list.filter((a) => !sameAccount(a, next) && !(previous && sameAccount(a, previous)))]);
  };
  const resetData = () => {
    try {
      Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    } catch {
      // Storage blocked: the in-memory reset below still applies.
    }
    setCastings(SEED_CASTINGS);
    setSubmissions(SEED);
    setActiveId(SEED[0].id);
    setEvents(SEED_EVENTS);
    setTags({});
    setProofOk({});
    setPackages({});
    setForensics({});
    setAudit({});
    setOffers(SEED_OFFERS);
    setCompareIds([]);
    setView('catalog');
  };
  const resetDemo = () => {
    if (!window.confirm(x.resetConfirm)) return;
    resetData();
    setAccounts([]);
    setAccountState(null);
    setTour(null);
  };
  // One click to a known-good pitch state: seeds, a signed-in label account and the guided tour.
  const loadDemo = () => {
    resetData();
    const demo = withDefaults({ name: 'Northbeam Records', role: 'LABEL_AR', entity: 'SRL', taxId: 'RO41234567', regime: 'micro', prefs: DEFAULT_PREFS });
    setAccounts([demo]);
    setAccountState(demo);
    setTour(0);
    setToast(x.demoLoaded);
  };
  // Forensics demos: the label account lands in the IP Lab on a track whose stems are bundled.
  const loadForensicsDemo = (flagged: boolean) => {
    loadDemo();
    setTour(null);
    setActiveId(flagged ? 'sub-004' : 'sub-001');
    setView('ip');
    setToast(flagged ? x.flaggedLoaded : x.cleanLoaded);
  };
  const triage = (pitchId: string, action: 'approve' | 'quarantine', reason?: string) => {
    const pitch = submissions.find((s) => s.id === pitchId);
    if (!pitch || !account) return;
    if (reason) {
      const entry: AuditEntry = { reviewer: account.name, role: account.role === 'LABEL_AR' ? 'A&R' : 'Producer', at: Date.now(), action: action === 'approve' ? 'approve' : 'hold', reason };
      setAudit((prev) => ({ ...prev, [pitchId]: [...(prev[pitchId] ?? []), entry] }));
    }
    setSubmissions((prev) => prev.map((s) => (s.id === pitchId ? { ...s, isAiQuarantined: action === 'quarantine' } : s)));
    setProofOk((prev) => ({ ...prev, [pitchId]: action === 'approve' }));
    setEvents((prev) => [
      { ...newEvent(action === 'approve' ? 'verified' : 'quarantine', pitch), note: reason, sample: !!forensics[pitchId]?.unlicensed },
      ...prev.map((e) => (e.pitchId === pitchId && (e.kind === 'quarantine' || e.kind === 'review') ? { ...e, read: true, resolved: true } : e)),
    ]);
    setToast(action === 'approve' ? x.approved(pitch.title) : x.quarantined(pitch.title));
  };

  const activeTrack = submissions.find((s) => s.id === activeId) ?? null;
  const escrowAnnex = useClearanceAnnex(activeTrack, activeTrack ? forensics[activeTrack.id] : undefined, activeTrack ? (audit[activeTrack.id] ?? []) : []);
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
  // Live-demo preset: the real MP3 when the presenter dropped it in public/audio/showcase/, else a bundled demo so playback never fails.
  const loadShowcase = async () => {
    const ok = await fetch(SHOWCASE_AUDIO, { method: 'HEAD' }).then((r) => r.ok && (r.headers.get('content-type') ?? '').startsWith('audio'), () => false);
    const sub = showcaseSubmission(ok ? SHOWCASE_AUDIO : SHOWCASE_FALLBACK_AUDIO);
    setSubmissions((prev) => [sub, ...prev.filter((p) => p.id !== SHOWCASE_ID)]);
    selectTrack(SHOWCASE_ID);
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
  // The master is the playable audioUrl; the 4 slot stems go to the deck's Solo/Mute; every URL dies with the app.
  const submitPitch = async (brief: CastingBrief, u: PitchUpload) => {
    if (!account) return;
    const made: string[] = [];
    const ref = (f: File) => {
      const url = URL.createObjectURL(f);
      made.push(url);
      return { name: f.name, size: f.size, url };
    };
    const master = ref(u.master);
    const stemRefs = u.stems.map(ref);
    const pkg: UploadPackage = {
      raw: ref(u.raw),
      master,
      daw: u.daw,
      project: ref(u.project),
      stems: stemRefs,
      lyrics: u.lyricsProof ? 'licensed' : 'original',
      lyricsProof: u.lyricsProof ? ref(u.lyricsProof) : undefined,
    };
    try {
      // The artist's declaration and receipt copy travel with the pitch, for the label's read-only audit.
      const proof = u.lyricsProof;
      const licenseReceipt: LicenseReceipt | undefined = proof
        ? { ...(await readCertificate(proof)), sha256: hex(await crypto.subtle.digest('SHA-256', await proof.arrayBuffer())), uploadedAt: new Date().toISOString(), url: pkg.lyricsProof?.url }
        : undefined;
      const pitch: PitchSubmission = {
        ...(await pitchFor(brief, account, u.title, u.bpm, u.master, master.url, account.prefs.defaultSplit)),
        sampleDeclaration: proof ? 'licensed' : 'original',
        licenseReceipt,
      };
      registerStemFiles(master.url, Object.fromEntries(STEM_NAMES.map((n, i) => [n, stemRefs[i].url])) as Record<StemName, string>);
      uploadUrls.current.push(...made);
      setPackages((prev) => ({ ...prev, [pitch.id]: pkg }));
      setSubmissions((prev) => [pitch, ...prev]);
      setActiveId(pitch.id);
      pushEvents(newEvent('upload', pitch));
    } catch (e) {
      made.forEach((m) => URL.revokeObjectURL(m));
      throw e;
    }
  };
  // A copy of the artist's licence receipt, kept for the label's read-only audit; its URL lives as long as the app.
  const receiptFrom = async (f: File): Promise<LicenseReceipt> => {
    const url = URL.createObjectURL(f);
    uploadUrls.current.push(url);
    return { ...(await readCertificate(f)), sha256: hex(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), uploadedAt: new Date().toISOString(), url };
  };
  // Proof of Human Authorship: the declaration lives on the track, so pitches pre-fill it and the label audit reads it.
  const declareSample = async (trackId: string, declaration: Declaration, receipt: File | null) => {
    const licenseReceipt = declaration === 'licensed' ? (receipt ? await receiptFrom(receipt) : submissions.find((s) => s.id === trackId)?.licenseReceipt) : undefined;
    setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, sampleDeclaration: declaration, licenseReceipt } : s)));
  };
  // A vault track pitched to a casting: a new pitch with the same audio, stems and proof, carrying the declaration.
  const pitchExisting = async (brief: CastingBrief, trackId: string, declaration: Declaration, receipt: File | null, note: string) => {
    const src = submissions.find((s) => s.id === trackId);
    if (!src) return;
    const licenseReceipt = declaration === 'licensed' ? (receipt ? await receiptFrom(receipt) : src.licenseReceipt) : undefined;
    const id = `pitch-${src.sha256Hash.slice(0, 10)}-${Date.now()}`;
    const pitch: PitchSubmission = { ...src, id, briefId: brief.id, priceEur: brief.budgetEur, status: 'AUDITION', stems: stems(id), sampleDeclaration: declaration, licenseReceipt };
    setSubmissions((prev) => [pitch, ...prev.map((s) => (s.id === trackId ? { ...s, sampleDeclaration: declaration, licenseReceipt } : s))]);
    const pkg = packages[trackId];
    if (pkg) {
      const lyricsProof = declaration === 'licensed' ? (receipt ? { name: receipt.name, size: receipt.size, url: licenseReceipt?.url } : pkg.lyricsProof) : undefined;
      setPackages((prev) => ({ ...prev, [id]: { ...pkg, lyrics: declaration, lyricsProof } }));
    }
    setProofOk((prev) => ({ ...prev, [id]: !!prev[trackId] }));
    setActiveId(id);
    pushEvents({ ...newEvent('upload', pitch), note: note || undefined });
    setToast(t.ar.pitched(pitch.title, brief.title));
  };
  const simulateUpload = async () => {
    const inc = INCOMING[incomingIdx.current++ % INCOMING.length];
    const brief = castings[incomingIdx.current % castings.length] ?? SEED_CASTINGS[0];
    const pitch = { ...(await pitchFor(brief, inc.who, inc.title, inc.bpm, null, AUDIO + inc.file)), isAiQuarantined: inc.ai };
    setSubmissions((prev) => [pitch, ...prev]);
    pushEvents(newEvent('upload', pitch), ...(inc.ai ? [newEvent('quarantine', pitch)] : []));
  };
  const onForensicResult = (rec: ForensicRecord) => {
    if (!activeTrack) return;
    const { id, title } = activeTrack;
    setForensics((prev) => ({ ...prev, [id]: rec }));
    if (rec.unlicensed > 0) {
      // Undeclared / unlicensed sample: Escrow locks and the track lands unread in the triage inbox.
      setSubmissions((prev) => prev.map((s) => (s.id === id ? { ...s, isAiQuarantined: true } : s)));
      setProofOk((prev) => ({ ...prev, [id]: false }));
      pushEvents({ ...newEvent('quarantine', activeTrack), sample: true });
      setToast(x.scanFlagged(title, rec.unlicensed));
    } else {
      setProofOk((prev) => ({ ...prev, [id]: true }));
      pushEvents(newEvent('verified', activeTrack));
      setToast(x.scanClean(title));
    }
  };
  const sendToEscrow = () => {
    setView('deals');
    if (tour === 1) setTour(2);
    if (activeTrack) setToast(x.sentToEscrow(activeTrack.title));
  };
  const onProofResult = (res: AudioVerificationResult) => {
    if (!activeTrack) return;
    const { id } = activeTrack;
    // A run on files without an embedded manifest must not revoke a C2PA attestation the track already has.
    setSubmissions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, c2paVerified: s.c2paVerified || res.c2paVerified, isAiQuarantined: res.isAiQuarantined } : s)),
    );
    // A verified run below the workspace's human-authorship threshold still goes to review.
    const score = Math.max(0, Math.min(100, 100 - (res.aiDetection?.trackScore ?? 0) - 5 * res.evidenceGaps.length));
    const passed = res.verdict === 'verified' && score >= (account?.prefs.quarantineBelow ?? 0);
    setProofOk((prev) => ({ ...prev, [id]: passed }));
    pushEvents(newEvent(passed ? 'verified' : res.verdict === 'quarantined' ? 'quarantine' : 'review', activeTrack));
  };

  if (!account) {
    return (
      <LandingPage
        onLoadDemo={loadDemo}
        // The landing page asks for a second click before resetting, so no window.confirm here.
        onReset={() => {
          resetData();
          setAccounts([]);
          setTour(null);
        }}
        onEnter={({ name, role, entity }, next) => {
          // Signing in again with a saved name keeps that account's settings.
          const fresh: Account = { name, role, entity, taxId: '', regime: DEFAULT_REGIME[entity], prefs: DEFAULT_PREFS };
          setAccount(accounts.find((s) => sameAccount(s, fresh)) ?? fresh, null);
          setView(next);
        }}
      />
    );
  }

  const isLabel = account.role === 'LABEL_AR';
  // Labels have no Proof of Human Authorship tab and artists no IP Lab: a route to the other role's tab (inbox, tour,
  // row actions, account switch) lands on the IP Lab for labels and on Open Castings for artists.
  const view: View = isLabel ? (rawView === 'casting' ? 'ip' : rawView) : rawView === 'ip' ? 'catalog' : rawView;
  const nav = NAV.filter((n) => n.id !== (isLabel ? 'casting' : 'ip'));
  const listProps = { activeId, onSelect: selectTrack, onOpen: openModule };
  const role: NegotiationRole = isLabel ? 'LABEL' : 'ARTIST';
  // Artists only hear about their own pitches; labels see the whole vault. Neither side is notified of its own offers.
  const myEvents = (isLabel ? events : events.filter((e) => e.who === account.name)).filter((e) => e.actor !== role);
  const unread = myEvents.filter((e) => !e.read).length;
  const awaitingCount = submissions.filter(
    (s) => s.status !== 'CLEARED' && (s.isAiQuarantined || (account.prefs.autoFlag && !s.c2paVerified && !proofOk[s.id])),
  ).length;
  // The live negotiation of the active track, else its last declined one (so the decline stays visible).
  const negotiation = activeTrack ? (activeOfferFor(offers, activeTrack.id) ?? offers.filter((o) => o.pitchId === activeTrack.id).at(-1) ?? null) : null;
  const applyOffer = (r: NegotiationResult, kind: OfferEventKind) => {
    if (!r.ok) return r.error;
    const o = r.next;
    setOffers((prev) => (prev.some((p) => p.id === o.id) ? prev.map((p) => (p.id === o.id ? o : p)) : [...prev, o]));
    pushEvents({ ...newEvent(kind, { id: o.pitchId, title: o.trackTitle, creatorName: o.toArtistName }), actor: role, note: `€${o.currentOffer.amountEur} · ${selectedAssets(o.currentOffer.selectedAssets).join(' + ')}` });
    return null;
  };
  const toastIfOk = (err: NegotiationError | null, msg: string) => {
    if (!err) setToast(msg);
    return err;
  };
  const revision = (d: Omit<ModularCounterOffer['currentOffer'], 'authorRole' | 'authorName' | 'timestamp'>) => ({ ...d, authorRole: role, authorName: account.name, timestamp: new Date().toISOString() });
  const annexFor = (pitchId: string) => {
    const tr = submissions.find((s) => s.id === pitchId);
    return tr && toClearanceAnnex(tr, forensics[pitchId], audit[pitchId] ?? [], x, fstr);
  };
  // The label's side of the active track's deal: shown in Castings & Catalog and in Escrow & Legal.
  const negotiationPanel = isLabel && activeTrack && (
    <ModularNegotiationPanel
      key={activeTrack.id}
      track={activeTrack}
      role={role}
      accountName={account.name}
      offer={negotiation}
      onCreate={(d) =>
        applyOffer(
          createOffer(
            offers,
            {
              pitchId: activeTrack.id,
              trackTitle: activeTrack.title,
              trackBpm: activeTrack.bpm,
              fromLabelName: account.name,
              fromLabelEntity: account.entity,
              toArtistName: activeTrack.creatorName,
              toArtistEntity: activeTrack.entityType,
              originalFullPriceEur: activeTrack.priceEur,
            },
            revision(d),
            `offer-${activeTrack.id}-${Date.now()}`,
          ),
          'offer',
        )
      }
      onCounter={(d) => (negotiation ? applyOffer(counterOffer(negotiation, revision(d)), 'counter') : 'CLOSED')}
      onAccept={() => negotiation && applyOffer(acceptOffer(negotiation, role, new Date().toISOString()), 'offerAccepted')}
      onDecline={() => negotiation && applyOffer(declineOffer(negotiation, role, new Date().toISOString()), 'offerDeclined')}
    />
  );
  const compared = compareIds.map((id) => submissions.find((s) => s.id === id)).filter((s): s is PitchSubmission => !!s);
  const sorted = [...submissions].sort(SORTS[account.prefs.sort]);

  return (
    <PackagesCtx.Provider value={packages}>
    <ForensicsCtx.Provider value={forensics}>
    <div className="flex h-screen flex-col bg-[#121214] text-zinc-100 antialiased">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-white/[0.08] bg-zinc-900">
          {/* Back to the landing page: same as Switch Account, all vault data stays. */}
          <button type="button" onClick={() => setAccount(null)} aria-label={`ClearVault · ${t.lp.backHome}`} title={t.lp.backHome} className="flex h-16 items-center gap-2.5 px-5 text-left">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
            <span className="text-base font-bold tracking-tight text-white">ClearVault</span>
          </button>

          <nav className="space-y-1 px-3" aria-label="Modules">
            {nav.map(({ id, label, icon: Icon }, i) => (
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
                <p className="break-words text-sm font-semibold text-white">{account.name}</p>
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
            <div className="mt-3 flex items-start justify-between gap-2 border-t border-white/[0.06] pt-3 text-[11px]">
              <span className="font-semibold tracking-wider text-zinc-500 uppercase">{x.demoControls}</span>
              <span className="flex flex-col items-end gap-1 text-right">
                <button type="button" onClick={loadDemo} className="text-blue-300 hover:text-blue-200">
                  {x.loadDemo}
                </button>
                <button type="button" onClick={() => loadForensicsDemo(true)} className="text-rose-300 hover:text-rose-200">
                  {x.loadFlagged}
                </button>
                <button type="button" onClick={() => loadForensicsDemo(false)} className="text-emerald-300 hover:text-emerald-200">
                  {x.loadClean}
                </button>
                <button type="button" onClick={resetDemo} className="text-zinc-500 hover:text-zinc-300">
                  {x.resetDemo}
                </button>
              </span>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#121214] bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:24px_100%,96px_100%] px-8">
            <h1 className="shrink-0 text-lg font-bold tracking-tight text-white">{t[NAV.find((n) => n.id === view)!.label[account.role]]}</h1>
            <label className="relative mx-6 flex max-w-md flex-1 items-center">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-zinc-500" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  // Artists search castings and deals where they are; the Proof Lab has nothing to filter.
                  if (isLabel || view === 'casting') setView('catalog');
                }}
                placeholder={isLabel ? t.lc.search : t.ar.search}
                aria-label={isLabel ? t.lc.searchAria : t.ar.searchAria}
                className="w-full rounded-full border border-white/[0.08] bg-[#15171E] py-2 pr-4 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none"
              />
            </label>
            <div className="flex shrink-0 items-center gap-2">
              {isLabel ? (
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#10B981]/25 bg-[#10B981]/10 px-2.5 py-1 text-xs font-medium text-[#10B981] tabular-nums">
                  <ShieldCheck aria-hidden="true" className="size-3.5" />
                  {t.lc.c2paVault(submissions.filter((s) => s.c2paVerified).length, submissions.length)}
                </span>
              ) : (
                activeTrack && <StatusPill s={activeTrack} proof={proofOk[activeTrack.id]} className="px-2.5 py-1 text-xs" />
              )}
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
            {tour !== null && (
              <TourBanner
                step={tour}
                onStep={(i) => {
                  setTour(i);
                  const target = SEED[0].id;
                  if (i === 0) {
                    setView('catalog');
                    selectTrack(target);
                    transport.request(target, { toggle: true });
                  } else openModule(target, i === 1 ? 'ip' : 'deals');
                }}
                onClose={() => setTour(null)}
              />
            )}
            {view === 'catalog' ? (
              <>
                {isLabel && (
                  <ContextBanner
                    account={account}
                    secure={false}
                    text={t.lc.studioSub(submissions.length, awaitingCount)}
                    action={
                      <button type="button" onClick={() => void simulateUpload()} className={`inline-flex items-center gap-1.5 ${GHOST_BTN} bg-white/[0.04]`}>
                        <Upload className="size-3.5" />
                        {t.simulateUpload}
                      </button>
                    }
                  />
                )}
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
                    query={query}
                    offers={offers}
                    audit={audit}
                    onNegotiate={(id) => {
                      selectTrack(id);
                      setPanel('negotiate');
                    }}
                    {...listProps}
                  />
                ) : (
                  <ArtistCastings
                    account={account}
                    castings={castings}
                    tracks={submissions}
                    proofOk={proofOk}
                    query={query}
                    onClearQuery={() => setQuery('')}
                    onOpenProof={() => setView('casting')}
                    onSubmitPitch={submitPitch}
                    onPitchExisting={pitchExisting}
                    {...listProps}
                  />
                )}
              </>
            ) : (
              <ModuleBoundary key={`${view}-${activeTrack?.id ?? ''}`}>
              <Suspense fallback={<ModuleFallback />}>
                {view === 'casting' ? (
              <CastingAndProofLab
                key={activeTrack?.id}
                track={activeTrack}
                defaultDaw={account.prefs.defaultDaw}
                onResult={onProofResult}
                onSendToEscrow={sendToEscrow}
                tracks={submissions.filter((s) => s.creatorName === account.name)}
                onSelectTrack={selectTrack}
                onDeclare={declareSample}
                onPitch={() => setView('catalog')}
                onUpdateStems={updateStems}
              />
            ) : view === 'ip' ? (
              <>
              {isLabel && <ShowcaseCase track={activeTrack} onLoad={() => void loadShowcase()} />}
              <PlagiarismForensicsLab
                key={activeTrack?.id}
                tracks={submissions}
                track={activeTrack}
                onSelect={selectTrack}
                record={activeTrack ? forensics[activeTrack.id] : undefined}
                audit={activeTrack ? (audit[activeTrack.id] ?? []) : []}
                onResult={onForensicResult}
                onDecide={isLabel && activeTrack ? (action, reason) => triage(activeTrack.id, action === 'approve' ? 'approve' : 'quarantine', reason) : undefined}
                onSendToEscrow={sendToEscrow}
              />
              </>
            ) : !isLabel ? (
              <ArtistDealsAndPayouts
                offers={offers.filter((o) => o.toArtistName === account.name)}
                tracks={submissions}
                annexFor={annexFor}
                query={query}
                onClearQuery={() => setQuery('')}
                activeId={activeId}
                onSelectTrack={selectTrack}
                onCounter={(o, d) => toastIfOk(applyOffer(counterOffer(o, revision(d)), 'counter'), t.ar.tCounter(o.trackTitle))}
                onAccept={(o) => toastIfOk(applyOffer(acceptOffer(o, 'ARTIST', new Date().toISOString()), 'offerAccepted'), t.ar.tAccepted(o.trackTitle))}
                onDecline={(o) => applyOffer(declineOffer(o, 'ARTIST', new Date().toISOString()), 'offerDeclined')}
                onCollect={(o) => {
                  setOffers((prev) => prev.map((p) => (p.id === o.id ? { ...p, settledAt: new Date().toISOString() } : p)));
                  setToast(t.ar.tCollected(o.trackTitle, EUR.format(o.currentOffer.amountEur)));
                }}
              />
            ) : (
              <>
              {activeTrack && <ClearanceBanner track={activeTrack} record={forensics[activeTrack.id]} audit={audit[activeTrack.id] ?? []} />}
              <DealEscrowAndLegal
                key={negotiation?.status === 'ACCEPTED_INTO_ESCROW' ? negotiation.id : 'open'}
                modularDeal={negotiation?.status === 'ACCEPTED_INTO_ESCROW' ? negotiation : undefined}
                activeTrack={activeTrack}
                sampleClearance={escrowAnnex}
                licensee={`${account.name} · ${account.entity}`}
                onReleaseMaster={() => setIsUnlockedMaster(true)}
                onProposeSplit={negotiationPanel ? () => setPanel('negotiate') : undefined}
                availableTracks={submissions}
                onSelectTrack={(tr) => selectTrack(tr.id)}
                onClearTrack={(trackId) => {
                  const cleared = submissions.find((s) => s.id === trackId);
                  setSubmissions((prev) => prev.map((s) => (s.id === trackId ? { ...s, status: 'CLEARED' } : s)));
                  if (cleared) {
                    pushEvents(newEvent('sealed', cleared));
                    setToast(x.dealSealed(cleared.title));
                  }
                }}
              />
              {negotiationPanel && <div className="px-6 pb-6">{negotiationPanel}</div>}
              </>
                )}
              </Suspense>
              </ModuleBoundary>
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
          onTriage={isLabel ? triage : undefined}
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
      {panel === 'negotiate' && activeTrack && negotiationPanel && (
        <Modal title={t.lc.negotiateTitle(activeTrack.title)} onClose={() => setPanel(null)} wide>
          {negotiationPanel}
        </Modal>
      )}
      {panel === 'settings' && <SettingsModal account={account} onClose={() => setPanel(null)} onSave={setAccount} />}
      {toast && (
        <div role="status" aria-live="polite" className="cv-fade fixed right-6 bottom-36 z-50 rounded-xl border border-white/10 bg-[#18181B] px-4 py-2.5 text-sm text-zinc-100 shadow-xl">
          {toast}
        </div>
      )}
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
    </ForensicsCtx.Provider>
    </PackagesCtx.Provider>
  );
}

function downloadText(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Forensic receipt in contract form: shared by the Escrow banner's Annex A PDF, the Escrow contract and the artist's deal exports.
function useClearanceAnnex(track: PitchSubmission | null, record: ForensicRecord | undefined, audit: AuditEntry[]): SampleClearanceAnnex | undefined {
  const x = useX();
  const fstr = useForensicStrings();
  return track ? toClearanceAnnex(track, record, audit, x, fstr) : undefined;
}
function toClearanceAnnex(track: PitchSubmission, record: ForensicRecord | undefined, audit: AuditEntry[], x: ReturnType<typeof useX>, fstr: ReturnType<typeof useForensicStrings>): SampleClearanceAnnex | undefined {
  if (!record) return undefined;
  const st0 = clearanceStatus(track, record, audit);
  const label = st0 === 'none' ? x.clearanceNone : fstr.status[st0];
  return {
      auditedAt: new Date(record.at).toISOString(),
      status: label,
      score: record.score,
      nullDb: record.nullDb,
      declaration: record.declaration,
      masterSha: record.masterSha,
      stems: record.stems.map((st) => ({
        kind: st.kind,
        sha256: st.sha256,
        verdict: st.licensed ? 'licensed' : st.match.verdict,
        similarity: Math.round(st.match.total * 100),
        semitones: st.match.semitones,
        reference: st.match.verdict === 'clear' ? null : st.match.referenceId,
      })),
      license: record.cert ? `${record.cert.licensor} · ${record.cert.pack} · ${record.cert.licenseId} · ${record.cert.licensee}${record.cert.valid ? '' : ' (invalid)'}` : null,
      warranty: x.warranty,
      taxClause: x.tax[track.entityType],
      audit: audit.map((a) => `${new Date(a.at).toISOString()} · ${a.reviewer} (${a.role}) · ${a.action} — ${a.reason}`),
  };
}

// Escrow's view of the forensic receipt: clearance pill plus the C2PA manifest and contract addendum carrying it.
function ClearanceBanner({ track, record, audit }: { track: PitchSubmission; record?: ForensicRecord; audit: AuditEntry[] }) {
  const x = useX();
  const fstr = useForensicStrings();
  const status = clearanceStatus(track, record, audit);
  const label = status === 'none' ? x.clearanceNone : fstr.status[status];
  const tone =
    status === 'quarantine'
      ? 'border-rose-500/25 bg-rose-500/10 text-rose-300'
      : status === 'none'
        ? 'border-amber-500/25 bg-amber-500/10 text-amber-300'
        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300';
  const matches = (record?.stems ?? [])
    .filter((st) => st.match.verdict !== 'clear')
    .map((st) => ({ stem: st.kind, verdict: st.licensed ? 'licensed' : st.match.verdict, reference: st.match.referenceId, similarity: Math.round(st.match.total * 100), semitones: st.match.semitones, startSec: st.match.startSec, endSec: st.match.endSec }));
  const manifest = () =>
    record && {
      '@context': 'https://c2pa.org/schemas/v1',
      claim_generator: 'ClearVault Forensics/1.0',
      title: track.title,
      'c2pa.assertions': [
        { label: 'stds.schema-org.CreativeWork', data: { '@type': 'MusicRecording', name: track.title, author: { '@type': 'Person', name: track.creatorName }, identifier: track.watermarkHexId } },
        { label: 'c2pa.hash.data', data: { alg: 'sha256', hash: record.masterSha, stems: Object.fromEntries(record.stems.map((st) => [st.kind, st.sha256])) } },
        // Do-not-train: forbids AI training, generative training and data mining on this recording.
        { label: 'c2pa.training-mining', data: { entries: { 'c2pa.ai_generative_training': { use: 'notAllowed' }, 'c2pa.ai_training': { use: 'notAllowed' }, 'c2pa.data_mining': { use: 'notAllowed' } } } },
        {
          label: 'clearvault.sample-clearance',
          data: {
            status,
            score: record.score,
            nullResidualDb: record.nullDb === null ? null : Number(record.nullDb.toFixed(1)),
            declaration: record.declaration,
            unlicensedMatches: record.unlicensed,
            advisories: record.advisories,
            matches,
            license: record.cert ? { licensor: record.cert.licensor, pack: record.cert.pack, licenseId: record.cert.licenseId, licensee: record.cert.licensee, valid: record.cert.valid } : null,
            audit,
            warranty: x.warranty,
            taxClause: x.tax[track.entityType],
          },
        },
      ],
    };
  const annex = useClearanceAnnex(track, record, audit);
  const addendum = async () => {
    const a = annex;
    if (!a) return;
    // Loaded on click: jsPDF stays out of the main bundle (Escrow's lazy chunk already carries it).
    const [{ jsPDF }, { writeClearanceAnnex }] = await Promise.all([import('jspdf'), import('./utils/clearanceAnnexPdf')]);
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    writeClearanceAnnex(doc, a, `${track.title} · ${track.creatorName} · ${track.entityType} ${track.taxId}`);
    doc.deletePage(1);
    doc.save(`clearance-annex-${track.id}.pdf`);
  };
  return (
    <div className="mx-6 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#18181B] px-5 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-zinc-200">{x.clearance}</span>
        <span className={`rounded-full border px-2.5 py-0.5 font-medium ${tone}`}>{label}</span>
        {record && <span className="text-zinc-400 tabular-nums">{record.score}/100</span>}
      </div>
      {record && (
        <div className="flex gap-2">
          <button type="button" onClick={() => downloadText(`c2pa-clearance-${track.id}.jsonld`, 'application/ld+json', JSON.stringify(manifest(), null, 2))} className={GHOST_BTN}>
            {x.receiptJson}
          </button>
          <button type="button" onClick={() => void addendum()} className={GHOST_BTN}>
            {x.receiptAddendum}
          </button>
        </div>
      )}
    </div>
  );
}

function PackageBadges({ pkg }: { pkg?: UploadPackage }) {
  const x = useX();
  if (!pkg) return null;
  const link = (f: FileRef | undefined, label: string) =>
    f?.url && (
      <a href={f.url} target="_blank" rel="noreferrer" className="rounded-full px-1.5 text-[11px] font-medium text-[#4F86F7] underline-offset-2 hover:underline">
        {label}
      </a>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={PILL}>RAW + Master</span>
      {link(pkg.raw, x.openRaw)}
      <span className={PILL}>DAW: {pkg.daw}</span>
      <span className={`${PILL} tabular-nums`}>{x.stemsBadge(pkg.stems.length)}</span>
      {pkg.lyrics === 'licensed' ? (
        <>
          <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">{x.lyricsLicensed}</span>
          {link(pkg.lyricsProof, x.viewProof)}
        </>
      ) : (
        <span className={PILL}>{x.lyricsOriginal}</span>
      )}
    </span>
  );
}

function MoodBadge({ mood }: { mood: Mood }) {
  const m = MOODS[mood];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-300">
      <svg viewBox="0 0 24 12" className="h-2.5 w-5" aria-hidden="true">
        <path d={m.wave} fill="none" stroke={m.color} strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      {m.label}
    </span>
  );
}

function TourBanner({ step, onStep, onClose }: { step: number; onStep: (i: number) => void; onClose: () => void }) {
  const { t } = useLang();
  const x = useX();
  return (
    <div className="mx-auto mt-6 flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-white/[0.08] bg-[#15171E] px-4 py-2.5">
      <p className="shrink-0 text-xs font-semibold text-white">{x.tourTitle}</p>
      <ol className="flex flex-1 flex-wrap items-center justify-center gap-1">
        {x.tourSteps.map((label, i) => (
          <li key={label} className="flex items-center gap-1">
            {i > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-zinc-600" />}
            <button
              type="button"
              onClick={() => onStep(i)}
              aria-current={i === step ? 'step' : undefined}
              className={`inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-left text-xs transition-colors ${
                i === step ? 'bg-[#2563EB]/15 text-white ring-1 ring-[#2563EB]/50' : i < step ? 'text-emerald-300 hover:bg-white/[0.04]' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              <span className={`grid size-5 shrink-0 place-items-center rounded-full font-mono text-[11px] font-bold ${i === step ? 'bg-[#2563EB] text-white' : 'bg-white/10'}`}>
                {i < step ? '✓' : i + 1}
              </span>
              {label}
              {i === step && <span className="font-semibold text-blue-300">({t.lc.tourActive})</span>}
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={onClose} className="shrink-0 rounded-full px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-white">
        {x.tourDone}
      </button>
    </div>
  );
}

/** A module that throws while rendering shows a recoverable notice instead of blanking the whole app. */
class ModuleBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="m-6 rounded-2xl border border-rose-500/25 bg-[#18181B] p-5 text-sm text-zinc-300">
        <p className="font-semibold text-rose-300">Module error / Eroare în modul</p>
        <p className="mt-1 break-words text-xs text-zinc-400">{this.state.error.message}</p>
        <button type="button" onClick={() => this.setState({ error: null })} className="mt-3 rounded-full border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:border-white/30">
          Retry / Reîncearcă
        </button>
      </div>
    );
  }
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
  const pkgs = useContext(PackagesCtx);
  const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const rows: [string, (s: PitchSubmission) => ReactNode][] = [
    ['BPM', (s) => <span className="tabular-nums">{s.bpm}</span>],
    [x.status, (s) => <StatusPill s={s} proof={proofOk[s.id]} />],
    ['SHA-256', (s) => <span className="font-mono text-[11px] break-all">{s.sha256Hash.slice(0, 24)}…</span>],
    [x.stems, (s) => s.stems.map((st) => `${st.name}${st.muted ? ' (M)' : st.solo ? ' (S)' : ''}`).join(' · ')],
    [x.pkg, (s) => (pkgs[s.id] ? <PackageBadges pkg={pkgs[s.id]} /> : '—')],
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
                    <p className="break-words font-bold text-white">{s.title}</p>
                    <p className="break-words text-xs font-medium text-[#4F86F7]">{s.creatorName}</p>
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
  const sample = !!useContext(ForensicsCtx)[s.id]?.unlicensed;
  const [style, label] = s.isAiQuarantined
    ? ['border-rose-500/20 bg-rose-500/10 text-rose-400', sample ? x.sampleQuarantine : t.aiQuarantined]
    : s.c2paVerified
      ? ['border-emerald-500/20 bg-emerald-500/10 text-emerald-400', t.c2paVerified]
      : proof
        ? ['border-teal-400/25 bg-teal-400/10 text-teal-300', x.proofNoC2pa]
        : ['border-amber-500/20 bg-amber-500/10 text-amber-300', t.unverified];
  return <span className={`shrink-0 rounded-full border font-medium ${className} ${style}`}>{label}</span>;
}

// `secure`: show the separate "vault encrypted" line (the label's text already ends with it).
function ContextBanner({ account, text, action, secure = true }: { account: Account; text: string; action: ReactNode; secure?: boolean }) {
  const { t } = useLang();
  return (
    <div className="mx-auto mt-6 flex max-w-6xl items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#15171E] px-5 py-4">
      <div className="flex min-w-0 items-start gap-2.5">
        <span aria-hidden className="cv-pulse mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-400" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">
            {account.name} · {entityLabel(t, account.entity)}
          </p>
          <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">{text}</p>
          {secure && <p className="mt-1 text-[11px] text-emerald-300">{t.vaultSecure}</p>}
        </div>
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
  offer: 'bg-blue-400',
  counter: 'bg-amber-400',
  offerAccepted: 'bg-emerald-400',
  offerDeclined: 'bg-zinc-500',
};
const EVENT_VIEW: Record<EventKind, View> = {
  upload: 'catalog',
  quarantine: 'casting',
  review: 'casting',
  verified: 'casting',
  sealed: 'deals',
  offer: 'deals',
  counter: 'deals',
  offerAccepted: 'deals',
  offerDeclined: 'deals',
};
const OFFER_KINDS: EventKind[] = ['offer', 'counter', 'offerAccepted', 'offerDeclined'];

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
};

function eventText(t: T, e: VaultEvent) {
  return e.note ? `${eventLine(t, e)} — ${e.note}` : eventLine(t, e);
}

function eventLine(t: T, e: VaultEvent) {
  switch (e.kind) {
    case 'upload':
      return t.evUpload(e.title, e.who);
    case 'quarantine':
      return e.sample ? t.evSampleQuarantine(e.title) : t.evQuarantine(e.title);
    case 'review':
      return t.evReview(e.title);
    case 'verified':
      return t.evVerified(e.title);
    case 'sealed':
      return t.evSealed(e.title);
    case 'offer':
      return t.evOffer(e.title);
    case 'counter':
      return t.evCounter(e.title);
    case 'offerAccepted':
      return t.evOfferAccepted(e.title);
    case 'offerDeclined':
      return t.evOfferDeclined(e.title);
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
  onTriage,
}: {
  events: VaultEvent[];
  tracks: PitchSubmission[];
  autoFlag: boolean;
  onSimulate?: () => void;
  onTriage?: (pitchId: string, action: 'approve' | 'quarantine', reason: string) => void;
  onClose: () => void;
  onMarkRead: () => void;
  onInspect: (eventId: string, view: View) => void;
  onInspectPitch: (pitchId: string, view: View) => void;
}) {
  const { t } = useLang();
  const x = useX();
  const uploads = events.filter((e) => e.kind === 'upload' && e.at >= SESSION_START).length;
  const totalUploads = events.filter((e) => e.kind === 'upload').length;
  // Producer / A&R decision: approving asks for an audit reason; holding notifies the artist.
  const triageButtons = (pitchId: string) =>
    onTriage && (
      <div className="basis-full pl-5">
        <DecisionControls onDecide={(action, reason) => onTriage(pitchId, action === 'approve' ? 'approve' : 'quarantine', reason)} />
      </div>
    );
  const unread = events.filter((e) => !e.read).length;
  // Auto-flag: unverified pitches with no review event yet still land in the queue.
  const flagged = autoFlag
    ? tracks.filter((s) => s.status !== 'CLEARED' && !s.c2paVerified && !s.isAiQuarantined && !events.some((e) => e.pitchId === s.id && e.kind !== 'upload'))
    : [];
  const groups = [
    { title: t.groupReview, items: events.filter((e) => (e.kind === 'quarantine' || e.kind === 'review') && !e.resolved) },
    { title: t.groupApproved, items: events.filter((e) => e.kind === 'verified' || e.kind === 'sealed') },
    { title: t.groupActivity, items: events.filter((e) => e.kind === 'upload' || OFFER_KINDS.includes(e.kind)) },
  ];

  return (
    <Modal title={t.inboxTitle} onClose={onClose} drawer>
      <div className="grid grid-cols-3 gap-3">
        {[
          [t.uploadsSession, uploads],
          [x.totalUploads, totalUploads],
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

      <div className="mt-4 space-y-5">
        {groups.map((g, gi) => (
          <section key={g.title}>
            <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
              {g.title} <span className="tabular-nums">({g.items.length + (gi === 0 ? flagged.length : 0)})</span>
            </h3>
            <ul className="mt-2 space-y-1">
              {g.items.map((e) => (
                <li key={e.id} className={`cv-fade flex flex-wrap items-center gap-3 rounded-xl px-3 py-2 ${e.read ? '' : 'bg-white/[0.04]'}`}>
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${EVENT_DOT[e.kind]}`} />
                  <p className="min-w-0 flex-1 text-sm text-zinc-200">{eventText(t, e)}</p>
                  <span className="shrink-0 text-[11px] text-zinc-500 tabular-nums">{ago(e.at)}</span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    <button type="button" onClick={() => onInspect(e.id, EVENT_VIEW[e.kind])} className={GHOST_BTN}>
                      {t.inspect}
                    </button>
                  </span>
                  {gi === 0 && triageButtons(e.pitchId)}
                </li>
              ))}
              {gi === 0 &&
                flagged.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl px-3 py-2">
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-amber-400" />
                    <p className="min-w-0 flex-1 text-sm text-zinc-200">{t.evReview(s.title)}</p>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      <button type="button" onClick={() => onInspectPitch(s.id, 'casting')} className={GHOST_BTN}>
                        {t.inspect}
                      </button>
                    </span>
                    {triageButtons(s.id)}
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
              <Field label={x.quarantineBelow} className="col-span-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.prefs.quarantineBelow}
                  onChange={(e) => setPref({ quarantineBelow: Math.min(100, Math.max(0, Number(e.target.value))) })}
                  className={`${INPUT} tabular-nums`}
                />
              </Field>
              <label className="col-span-2 flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={draft.prefs.autoFlag} onChange={(e) => setPref({ autoFlag: e.target.checked })} className="accent-[#2563EB]" />
                {t.autoFlag}
              </label>
            </div>
          ) : (
            <div className="cv-fade grid grid-cols-2 gap-4">
              <Field label={t.defaultDaw}>
                <input list="cv-daws" value={draft.prefs.defaultDaw} onChange={(e) => setPref({ defaultDaw: e.target.value })} placeholder={x.defaultDawOther} className={INPUT} />
                <datalist id="cv-daws">
                  {DAWS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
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

// ---- Shared pieces -----------------------------------------------------------

function Modal({ title, onClose, children, wide = false, drawer = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; drawer?: boolean }) {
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
      className={`w-full border-white/10 bg-[#18181B] text-zinc-100 shadow-xl backdrop:bg-black/70 ${
        drawer ? 'cv-drawer my-0 mr-0 ml-auto h-dvh max-h-dvh max-w-xl overflow-y-auto border-l' : `m-auto ${wide ? 'max-w-2xl' : 'max-w-lg'} rounded-2xl border`
      }`}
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
  briefs = [],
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
  briefs?: CastingBrief[];
}) {
  const x = useX();
  const pkgs = useContext(PackagesCtx);
  const fx = useContext(ForensicsCtx);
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
                <h3 className="break-words text-[15px] font-bold text-white">{s.title}</h3>
                <span className={PILL}>{s.bpm || '—'} BPM</span>
                <StatusPill s={s} proof={(review?.proofOk ?? proofOk)[s.id]} />
                <span className={`${PILL} font-mono`}>{s.watermarkHexId}</span>
                {compact && <span className={PILL}>{EUR.format(s.priceEur)}</span>}
              </div>
              {(() => {
                const brief = briefs.find((b) => b.id === s.briefId);
                const clearance = clearanceOf(s, (review?.proofOk ?? proofOk)[s.id]);
                return (
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="break-words font-medium text-[#4F86F7]">{s.creatorName}</span>
                    {brief && <MoodBadge mood={moodOf(brief.genre)} />}
                    <span className={`tabular-nums ${CLEARANCE_TONE[clearance]}`}>{clearance === 'quarantine' && fx[s.id]?.unlicensed ? x.sampleLine : x.match(briefMatch(s, brief), clearance, s.stems.length, !!pkgs[s.id])}</span>
                  </div>
                );
              })()}
              {pkgs[s.id] && (
                <div className="mt-1">
                  <PackageBadges pkg={pkgs[s.id]} />
                </div>
              )}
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

function StudioPitchRow({
  s,
  brief,
  active,
  review,
  offers,
  audits,
  onSelect,
  onOpen,
  onNegotiate,
}: {
  s: PitchSubmission;
  brief?: CastingBrief;
  active: boolean;
  review: Review;
  offers: ModularCounterOffer[];
  audits: number;
  onSelect: (id: string) => void;
  onOpen: (id: string, view: View) => void;
  onNegotiate: (id: string) => void;
}) {
  const { t } = useLang();
  const x = useX();
  const pkg = useContext(PackagesCtx)[s.id];
  const fx = useContext(ForensicsCtx)[s.id];
  const player = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const fileDuration = useDuration(s.audioUrl);
  const current = player.trackId === s.id;
  const isPlaying = current && player.playing;
  const duration = current && player.duration ? player.duration : fileDuration;
  const played = current && player.duration ? Math.round((player.position / player.duration) * WAVE_BARS) : 0;
  const proof = !!review.proofOk[s.id];
  const clearance = clearanceOf(s, proof);
  const mine = offers.filter((o) => o.pitchId === s.id);
  const offer = activeOfferFor(offers, s.id);
  const status =
    s.status === 'CLEARED'
      ? t.lc.cleared
      : s.isAiQuarantined
        ? t.lc.flagged
        : offer?.status === 'ACCEPTED_INTO_ESCROW'
          ? t.lc.inEscrow
          : offer
            ? t.lc.negotiating
            : awaitingReview(s, proof)
              ? t.lc.awaiting
              : t.lc.ready;
  const source = stemFilesFor(s.audioUrl) ? t.lc.stemFiles : s.audioUrl ? t.lc.masterSplit : t.lc.stemSynth;

  return (
    <li
      aria-label={s.title}
      className={`cv-fade grid items-center gap-x-5 gap-y-3 rounded-xl border bg-[#15171E] p-4 transition-colors md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_11rem] ${
        active ? 'border-[#2563EB]/50' : 'border-white/[0.08] hover:border-white/20'
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => {
            onSelect(s.id);
            transport.request(s.id, { toggle: true });
          }}
          aria-label={`${isPlaying ? 'Pause' : 'Play'} ${s.title}`}
          className={`grid size-11 shrink-0 place-items-center rounded-full text-white transition active:scale-95 ${
            isPlaying ? 'bg-[#2563EB] hover:bg-[#1D4ED8]' : 'bg-white/[0.06] ring-1 ring-white/10 hover:bg-white/[0.12]'
          }`}
        >
          {isPlaying ? <Pause className="size-4 fill-current" /> : <Play className="size-4 translate-x-px fill-current" />}
        </button>
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-bold text-white">{s.title}</h3>
          <p className="break-words text-xs font-medium text-[#4F86F7]">
            {s.creatorName} · {entityLabel(t, s.entityType)}
          </p>
          <p className="text-xs text-zinc-400 tabular-nums">
            {s.bpm || '—'} BPM · {source}
          </p>
        </div>
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label={t.lc.seek(s.title)}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onSelect(s.id);
              transport.request(s.id, { at: (e.clientX - r.left) / r.width });
            }}
            className="flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-[2px]"
          >
            {waveform(s.sha256Hash).map((h, i) => (
              <span key={i} style={{ height: `${h}%` }} className={`flex-1 rounded-[1px] ${i < played ? 'bg-[#3B82F6]' : 'bg-white/20'}`} />
            ))}
          </button>
          <span className="w-9 shrink-0 text-right text-xs text-zinc-400 tabular-nums">{duration ? fmt(duration) : '--:--'}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <StatusPill s={s} proof={proof} />
            {!s.isAiQuarantined && <span className={PILL}>{s.sampleDeclaration === 'licensed' ? t.lc.licensed : t.lc.original}</span>}
            <span className="ml-1 font-bold text-white tabular-nums">{EUR.format(s.priceEur)}</span>
            <span className="text-zinc-400">
              · {status}
              {isPlaying && <span className="text-blue-300"> · {t.lc.auditioning}</span>}
            </span>
          </div>
          <p className="text-[11px] text-zinc-500 tabular-nums">
            {t.lc.stats(s.stems.length, mine.reduce((n, o) => n + o.history.length, 0), audits)} · <span className="font-mono">{s.watermarkHexId}</span>
          </p>
        </div>
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {brief && <MoodBadge mood={moodOf(brief.genre)} />}
          <span className={`tabular-nums ${CLEARANCE_TONE[clearance]}`}>{clearance === 'quarantine' && fx?.unlicensed ? x.sampleLine : x.match(briefMatch(s, brief), clearance, s.stems.length, !!pkg)}</span>
        </div>
        {pkg && (
          <div className="mt-1">
            <PackageBadges pkg={pkg} />
          </div>
        )}
        <ReviewControls s={s} review={review} />
      </div>

      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => onNegotiate(s.id)} className={`${GHOST_BTN} bg-white/[0.04]`}>
          {t.lc.counter}
        </button>
        <button type="button" onClick={() => onOpen(s.id, 'ip')} className={`${GHOST_BTN} bg-white/[0.04]`}>
          {t.lc.inspect}
        </button>
        <button type="button" onClick={() => onOpen(s.id, 'deals')} className="rounded-full bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8]">
          {t.lc.accept}
        </button>
      </div>
    </li>
  );
}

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
  query,
  offers,
  audit,
  onNegotiate,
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
  query: string;
  offers: ModularCounterOffer[];
  audit: Record<string, AuditEntry[]>;
  onNegotiate: (id: string) => void;
}) {
  const { t } = useLang();
  const x = useX();
  const [creating, setCreating] = useState(false);
  const [briefId, setBriefId] = useState<string | null>(null);
  const [filterId, setFilterId] = useState('all');
  const [mood, setMood] = useState<Mood | null>(null);
  const filter = FILTERS.find((f) => f.id === filterId) ?? FILTERS[0];
  const brief = castings.find((c) => c.id === briefId);
  const briefOf = (s: PitchSubmission) => castings.find((c) => c.id === s.briefId);
  const q = query.trim().toLowerCase();
  const hit = (...v: string[]) => !q || v.some((s) => s.toLowerCase().includes(q));
  const shownCastings = castings.filter((c) => hit(c.title, c.genre, c.labelName));
  const negotiating = (s: PitchSubmission) => {
    const o = activeOfferFor(offers, s.id);
    return !!o && o.status !== 'ACCEPTED_INTO_ESCROW';
  };
  const passes = (f: Filter, s: PitchSubmission) => f.test(s, s.id === listProps.activeId && isUnlockedMaster, !!review.proofOk[s.id], negotiating(s));
  // Brief, mood and search narrow the list first; the status pills count within that set.
  const base = tracks.filter((s) => {
    const b = briefOf(s);
    return (!brief || s.briefId === brief.id) && (!mood || (b && moodOf(b.genre) === mood)) && hit(s.title, s.creatorName, b?.title ?? '', b?.genre ?? '');
  });
  const visible = base.filter((s) => passes(filter, s));
  const maxCount = Math.max(1, ...castings.map((c) => tracks.filter((s) => s.briefId === c.id).length));
  const select = 'rounded-full border border-white/[0.08] bg-[#15171E] px-3 py-1 text-xs text-zinc-200 [color-scheme:dark]';

  return (
    <div className="mx-auto max-w-6xl px-8 py-8">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-2xl font-bold tracking-tight text-white">{t.activeCastings}</h2>
        <button type="button" onClick={() => setCreating(true)} className={`inline-flex items-center gap-1.5 ${COBALT_BTN}`}>
          <Plus className="size-4" />
          {t.createCasting}
        </button>
      </div>

      <ul className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {shownCastings.map((c) => {
          const count = tracks.filter((s) => s.briefId === c.id).length;
          return (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={c.id === briefId}
                onClick={() => setBriefId((v) => (v === c.id ? null : c.id))}
                className={`h-full w-full rounded-xl border p-4 text-left transition-colors ${
                  c.id === briefId ? 'border-[#2563EB] bg-[#2563EB]/[0.07] ring-1 ring-[#2563EB]' : 'border-white/[0.08] bg-[#15171E] hover:border-white/20'
                }`}
              >
                <div className="flex gap-3">
                  <Artwork seed={c.id} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="break-words text-xs font-semibold text-[#4F86F7]">{c.labelName}</p>
                      <MoodBadge mood={moodOf(c.genre)} />
                    </div>
                    <h3 className="mt-1 text-[15px] font-semibold text-white">{c.title}</h3>
                    <p className="mt-0.5 break-words text-xs text-zinc-400">{c.genre}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className={PILL}>{EUR.format(c.budgetEur)}</span>
                  <span className={PILL}>{c.targetBpm} BPM</span>
                  <span className={PILL}>
                    {t.due} {c.deadline}
                  </span>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <p className="shrink-0 text-xs text-zinc-400 tabular-nums">{t.pitchesReceived(count)}</p>
                  <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                    <span className="block h-full rounded-full bg-[#2563EB] transition-[width]" style={{ width: `${(count / maxCount) * 100}%` }} />
                  </span>
                </div>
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
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            {t.sortBy}
            <select value={prefs.sort} onChange={(e) => onPrefs({ ...prefs, sort: e.target.value as Sort })} className={select}>
              <option value="priority">{t.sortPriority}</option>
              <option value="newest">{t.sortNewest}</option>
              <option value="budget">{t.sortBudget}</option>
              <option value="bpm">{x.sortBpm}</option>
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
          <div role="radiogroup" aria-label={t.reviewLayout} className="flex rounded-full border border-white/[0.08] bg-[#15171E] p-0.5 text-xs">
            {(['cards', 'compact'] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={prefs.layout === l}
                onClick={() => onPrefs({ ...prefs, layout: l })}
                className={`rounded-full px-3 py-1 transition-colors ${prefs.layout === l ? 'bg-[#2563EB] font-semibold text-white' : 'text-zinc-400 hover:text-white'}`}
              >
                {l === 'cards' ? t.layoutCards : t.layoutCompact}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div role="radiogroup" aria-label="Filter pitches" className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={f.id === filterId} onClick={() => setFilterId(f.id)} className={`${chip(f.id === filterId)} tabular-nums`}>
            {f.label(t)} ({base.filter((s) => passes(f, s)).length})
          </button>
        ))}
      </div>

      <div role="radiogroup" aria-label="Sonic mood" className="mt-3 flex flex-wrap gap-1.5">
        <button type="button" role="radio" aria-checked={mood === null} onClick={() => setMood(null)} className={chip(mood === null)}>
          {x.allMoods}
        </button>
        {(Object.keys(MOODS) as Mood[]).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mood === m} onClick={() => setMood(mood === m ? null : m)} className={`${chip(mood === m)} inline-flex items-center gap-1.5`}>
            <span aria-hidden className="size-2 rounded-full" style={{ background: MOODS[m].color }} />
            {MOODS[m].label}
          </button>
        ))}
      </div>

      {prefs.layout === 'compact' ? (
        <PitchList
          tracks={visible}
          review={review}
          briefs={castings}
          compact
          actions={[
            { label: t.lc.inspect, view: 'ip' },
            { label: t.lc.accept, view: 'deals' },
          ]}
          empty={q ? t.lc.noMatchQuery(query.trim()) : brief ? t.noMatchBrief(brief.title, filter.label(t)) : t.noMatch(filter.label(t))}
          {...listProps}
        />
      ) : (
        <ul className="mt-4 space-y-3">
          {visible.map((s) => (
            <StudioPitchRow
              key={s.id}
              s={s}
              brief={briefOf(s)}
              active={s.id === listProps.activeId}
              review={review}
              offers={offers}
              audits={audit[s.id]?.length ?? 0}
              onSelect={listProps.onSelect}
              onOpen={listProps.onOpen}
              onNegotiate={onNegotiate}
            />
          ))}
          {visible.length === 0 && (
            <li className="px-3 py-10 text-sm text-zinc-400">
              {q ? t.lc.noMatchQuery(query.trim()) : brief ? t.noMatchBrief(brief.title, filter.label(t)) : t.noMatch(filter.label(t))}
            </li>
          )}
        </ul>
      )}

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

const AR_CARD = 'rounded-xl border border-white/[0.08] bg-[#15171E]';
const AR_PRIMARY =
  'whitespace-nowrap rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40';
const AR_SECONDARY = 'whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:bg-white/[0.1]';
const AR_SMALL = 'whitespace-nowrap rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]';
const arPill = (on: boolean) =>
  `whitespace-nowrap rounded-full border px-3 py-1 text-xs tabular-nums transition-colors ${
    on ? 'border-[#2563EB]/40 bg-[#2563EB]/15 text-blue-300' : 'border-white/[0.08] text-zinc-300 hover:border-white/20 hover:text-white'
  }`;
type BriefFilter = 'all' | 'high' | 'tempo' | 'mine';
type BriefSort = 'newest' | 'budget' | 'deadline';
type Declaration = NonNullable<PitchSubmission['sampleDeclaration']>;

function ArtistCastings({
  account,
  castings,
  tracks,
  proofOk,
  query,
  onClearQuery,
  onOpenProof,
  onSubmitPitch,
  onPitchExisting,
  ...listProps
}: ListProps & {
  account: Account;
  castings: CastingBrief[];
  tracks: PitchSubmission[];
  proofOk: Record<string, boolean>;
  query: string;
  onClearQuery: () => void;
  onOpenProof: () => void;
  onSubmitPitch: (brief: CastingBrief, upload: PitchUpload) => Promise<void>;
  onPitchExisting: (brief: CastingBrief, trackId: string, declaration: Declaration, receipt: File | null, note: string) => Promise<void>;
}) {
  const { t } = useLang();
  const a = t.ar;
  const x = useX();
  // Upload modal: null closed; 'pick': + Upload Demo, the artist picks the casting in the form.
  const [briefFor, setBriefFor] = useState<CastingBrief | 'pick' | null>(null);
  const [pitchBrief, setPitchBrief] = useState<CastingBrief | null>(null);
  const [filter, setFilter] = useState<BriefFilter>('all');
  const [sort, setSort] = useState<BriefSort>('newest');
  const mine = tracks.filter((s) => s.creatorName === account.name);
  const sentTo = (c: CastingBrief) => mine.filter((s) => s.briefId === c.id).length;
  const q = query.trim().toLowerCase();
  const matching = castings.filter((c) => !q || [c.title, c.labelName, c.genre].some((v) => v.toLowerCase().includes(q)));
  const tests: Record<BriefFilter, (c: CastingBrief) => boolean> = {
    all: () => true,
    high: (c) => c.budgetEur >= 1000,
    tempo: (c) => c.targetBpm >= 115,
    mine: (c) => sentTo(c) > 0,
  };
  const labels: Record<BriefFilter, string> = { all: a.fAll, high: a.fHigh, tempo: a.fTempo, mine: a.fMine };
  // Castings are stored newest first.
  const order: Record<BriefSort, (p: CastingBrief, n: CastingBrief) => number> = {
    newest: () => 0,
    budget: (p, n) => n.budgetEur - p.budgetEur,
    deadline: (p, n) => p.deadline.localeCompare(n.deadline),
  };
  const shown = matching.filter(tests[filter]).sort(order[sort]);
  const kpis: [string, string][] = [
    [a.kBriefs, String(castings.length)],
    [a.kPool, EUR.format(castings.reduce((sum, c) => sum + c.budgetEur, 0))],
    [a.kPitches, String(mine.length)],
  ];

  return (
    <div className="space-y-6 p-6">
      <section className={`${AR_CARD} flex flex-col justify-between gap-4 px-5 py-4 lg:flex-row lg:items-center`}>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold break-words text-white">
              {account.name} · {entityLabel(t, account.entity)}
            </h2>
            <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-xs whitespace-nowrap text-emerald-400">{a.identity}</span>
          </div>
          <p className="text-sm text-zinc-400">{a.bannerSub}</p>
          <dl className="flex flex-wrap items-center gap-y-2 pt-1">
            {kpis.map(([k, v], i) => (
              <div key={k} className={`pr-5 ${i ? 'pl-5' : ''} ${i < kpis.length - 1 ? 'border-r border-white/[0.08]' : ''}`}>
                <dt className="text-[11px] whitespace-nowrap text-zinc-500">{k}</dt>
                <dd className="text-lg font-semibold text-white tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <button type="button" onClick={onOpenProof} className={`shrink-0 ${AR_SECONDARY}`}>
          {a.toProof}
        </button>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-white">{a.castingsTitle}</h2>
          <div role="radiogroup" aria-label={a.filterAria} className="flex flex-wrap gap-1.5">
            {(Object.keys(tests) as BriefFilter[]).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)} className={arPill(filter === f)}>
                {labels[f]} ({matching.filter(tests[f]).length})
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {q && (
            <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] px-3 py-1 text-xs text-zinc-300">
              {a.searching(query.trim())}
              <button type="button" onClick={onClearQuery} className="font-medium text-blue-300 hover:text-white">
                {a.clearFilter}
              </button>
            </span>
          )}
          <select
            aria-label={a.sortAria}
            value={sort}
            onChange={(e) => setSort(e.target.value as BriefSort)}
            className="rounded-lg border border-white/[0.1] bg-[#0F1117] px-3 py-1.5 text-sm text-zinc-100 [color-scheme:dark] focus:border-[#2563EB] focus:outline-none"
          >
            <option value="newest">{a.sNewest}</option>
            <option value="budget">{a.sBudget}</option>
            <option value="deadline">{a.sDeadline}</option>
          </select>
          {castings.length > 0 && (
            <button type="button" onClick={() => setBriefFor('pick')} className={`inline-flex items-center gap-1.5 ${AR_SMALL} py-2 text-sm`}>
              <Plus className="size-4" />
              {x.uploadDemo}
            </button>
          )}
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {shown.map((c) => {
          const sent = sentTo(c);
          const mood = MOODS[moodOf(c.genre)];
          return (
            <li key={c.id} aria-label={c.title} className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#15171E] p-4 transition hover:border-white/[0.16]">
              <div className="flex gap-3.5">
                <Artwork seed={c.id} className="size-14 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium break-words text-blue-300">{c.labelName}</p>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.05] px-2.5 py-0.5 text-xs whitespace-nowrap text-zinc-300">
                      <svg viewBox="0 0 24 12" className="h-2.5 w-5" aria-hidden="true">
                        <path d={mood.wave} fill="none" stroke={mood.color} strokeWidth="1.6" strokeLinejoin="round" />
                      </svg>
                      {mood.label}
                    </span>
                  </div>
                  <h3 className="mt-1 text-base leading-snug font-semibold text-white">{c.title}</h3>
                  <p className="mt-0.5 text-xs text-zinc-400">{c.genre}</p>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {[EUR.format(c.budgetEur), `${c.targetBpm} BPM`, a.due(c.deadline)].map((v) => (
                    <span key={v} className="rounded-md border border-white/[0.08] bg-[#0F1117] px-2.5 py-1 text-xs text-zinc-200 tabular-nums">
                      {v}
                    </span>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-500">{a.requiredStems}</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                <p className={`text-xs ${sent ? 'text-emerald-400' : 'text-zinc-400'}`}>{sent ? a.submittedOk : a.openFor}</p>
                <button type="button" onClick={() => setPitchBrief(c)} className={AR_PRIMARY}>
                  {sent ? a.pitchAgain : a.pitch}
                </button>
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="text-sm text-zinc-400">{castings.length ? a.noMatch : t.noCastings}</li>}
      </ul>

      <section>
        <h2 className="text-lg font-semibold text-white">{t.myPitches}</h2>
        <PitchList tracks={mine} proofOk={proofOk} briefs={castings} actions={[{ label: t.navLabArtist, view: 'casting' }]} empty={t.noPitchesYet} {...listProps} />
      </section>

      {pitchBrief && (
        <PitchTrackModal
          brief={pitchBrief}
          tracks={mine}
          proofOk={proofOk}
          defaultId={listProps.activeId}
          creator={account}
          onClose={() => setPitchBrief(null)}
          onUpload={() => {
            setPitchBrief(null);
            setBriefFor(pitchBrief);
          }}
          onSubmit={onPitchExisting}
        />
      )}
      {briefFor && (
        <SubmitPitchModal
          brief={briefFor === 'pick' ? null : briefFor}
          castings={castings}
          defaultDaw={account.prefs.defaultDaw}
          creator={account}
          onClose={() => setBriefFor(null)}
          onSubmit={onSubmitPitch}
        />
      )}
    </div>
  );
}

// Pitch a track already in the artist's vault: pick it, declare samples (with the receipt copy), add a note for A&R.
function PitchTrackModal({
  brief,
  tracks,
  proofOk,
  defaultId,
  creator,
  onClose,
  onUpload,
  onSubmit,
}: {
  brief: CastingBrief;
  tracks: PitchSubmission[];
  proofOk: Record<string, boolean>;
  defaultId: string | null;
  creator: { name: string; entity: string };
  onClose: () => void;
  onUpload: () => void;
  onSubmit: (brief: CastingBrief, trackId: string, declaration: Declaration, receipt: File | null, note: string) => Promise<void>;
}) {
  const { t } = useLang();
  const a = t.ar;
  const eligible = tracks.filter((s) => !s.isAiQuarantined);
  const first = eligible.find((s) => s.id === defaultId) ?? eligible[0];
  const [trackId, setTrackId] = useState(first?.id ?? '');
  // Step 2 starts from what the track already declares (set in Proof of Human Authorship or an earlier pitch).
  const [licensed, setLicensed] = useState(first?.sampleDeclaration === 'licensed');
  const [proof, setProof] = useState<File | null>(null);
  const [licenseId, setLicenseId] = useState('');
  const [wrong, setWrong] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const track = eligible.find((s) => s.id === trackId);
  const kept = licensed && !proof ? track?.licenseReceipt : undefined;
  const receiptMissing = licensed && !proof && !kept;
  const pick = (s: PitchSubmission) => {
    setTrackId(s.id);
    setLicensed(s.sampleDeclaration === 'licensed');
    setProof(null);
    setLicenseId('');
  };
  const attach = (f: File | undefined) => {
    if (!f) return;
    setWrong(!fitsAccept(f, ACCEPT.proof));
    if (!fitsAccept(f, ACCEPT.proof)) return;
    setProof(f);
    setLicenseId('');
    void readCertificate(f).then((c) => setLicenseId(c.licenseId));
  };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!track || receiptMissing) return;
    setState('busy');
    try {
      await onSubmit(brief, track.id, licensed ? 'licensed' : 'original', licensed ? proof : null, note.trim());
      onClose();
    } catch {
      setState('error');
    }
  };
  const shownReceipt = proof ? { name: proof.name, id: licenseId } : kept ? { name: kept.fileName, id: kept.licenseId } : null;
  const legend = 'text-sm font-semibold text-white';

  return (
    <Modal title={a.modalTitle(brief.title)} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="space-y-6">
        <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <span className="text-blue-300">{brief.labelName}</span>
          <span className="rounded-md border border-white/[0.08] bg-[#0F1117] px-2.5 py-1 text-zinc-200 tabular-nums">{EUR.format(brief.budgetEur)}</span>
          <span className="rounded-md border border-white/[0.08] bg-[#0F1117] px-2.5 py-1 text-zinc-200 tabular-nums">{brief.targetBpm} BPM</span>
        </p>

        <fieldset className="space-y-2">
          <legend className={legend}>{a.step1}</legend>
          {eligible.length ? (
            <div className="grid gap-2 pt-2 sm:grid-cols-2">
              {eligible.map((s) => {
                const ok = s.c2paVerified || !!proofOk[s.id];
                return (
                  <label
                    key={s.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${s.id === trackId ? 'border-[#2563EB]/60 bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#0F1117] hover:border-white/20'}`}
                  >
                    <input type="radio" name="vaultTrack" checked={s.id === trackId} onChange={() => pick(s)} className="accent-[#2563EB]" />
                    <Artwork seed={s.id} className="size-10 rounded-md" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm leading-snug font-semibold break-words text-white">{s.title}</span>
                      <span className="block text-xs text-zinc-400 tabular-nums">
                        {s.bpm} BPM · {a.stemsN(s.stems.length)}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] whitespace-nowrap ${ok ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400' : 'border-white/[0.1] text-zinc-400'}`}
                    >
                      {ok ? a.c2pa : a.proofPending}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="pt-2 text-xs text-zinc-400">{a.noVault}</p>
          )}
          <button type="button" onClick={onUpload} className="text-xs font-medium text-blue-300 hover:text-white">
            {a.uploadInstead}
          </button>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className={legend}>{a.step2}</legend>
          <p className="text-xs text-zinc-500">{a.step2Hint}</p>
          {(
            [
              ['original', a.origTitle, a.origSub],
              ['licensed', a.licTitle, a.licSub],
            ] as const
          ).map(([d, title, sub]) => (
            <label
              key={d}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${(d === 'licensed') === licensed ? 'border-[#2563EB]/60 bg-[#2563EB]/10' : 'border-white/[0.08] bg-[#0F1117] hover:border-white/20'}`}
            >
              <input type="radio" name="sampleDeclaration" checked={(d === 'licensed') === licensed} onChange={() => setLicensed(d === 'licensed')} className="mt-0.5 accent-[#2563EB]" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-white">{title}</span>
                <span className="mt-0.5 block text-xs text-zinc-400">{sub}</span>
              </span>
            </label>
          ))}
          {licensed && (
            <div className="cv-fade space-y-2">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  attach(e.dataTransfer.files[0]);
                }}
                className={`flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3.5 text-xs ${shownReceipt ? 'border-emerald-500/30 bg-emerald-500/[0.05]' : 'border-white/[0.15] bg-[#0F1117]'}`}
              >
                {shownReceipt ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <FileCheck2 aria-hidden="true" className="size-4 text-emerald-400" />
                    <span className="break-all text-zinc-100">{shownReceipt.name}</span>
                    {shownReceipt.id && <span className="text-emerald-300 tabular-nums">#{shownReceipt.id}</span>}
                    <span className="text-zinc-500 uppercase">{shownReceipt.name.split('.').pop()}</span>
                  </span>
                ) : (
                  <span className="text-zinc-400">{a.dropHint}</span>
                )}
                <span className="ml-auto flex flex-wrap gap-2">
                  <label className={`cursor-pointer focus-within:ring-2 focus-within:ring-[#2563EB] ${AR_SMALL}`}>
                    {shownReceipt ? a.replace : a.chooseFile}
                    <input
                      type="file"
                      accept={ACCEPT.proof}
                      aria-label={a.licTitle}
                      className="sr-only"
                      onChange={(e) => {
                        attach(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {!shownReceipt && (
                    <button type="button" onClick={() => attach(demoSpliceReceipt(creator.name, creator.entity))} className={AR_SMALL}>
                      {a.demoReceipt}
                    </button>
                  )}
                </span>
              </div>
              {wrong && <p className="text-[11px] text-rose-400">{a.wrongType}</p>}
              {receiptMissing && (
                <p role="alert" className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  {a.receiptMissing}
                </p>
              )}
            </div>
          )}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className={legend}>{a.step3}</legend>
          <dl className="grid grid-cols-2 gap-3 pt-2 text-sm">
            {[
              [a.budget, EUR.format(brief.budgetEur)],
              [a.split, a.splitValue(brief.dealType === 'BUYOUT', Math.round(track?.splitPercent ?? brief.splitPercent))],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-white/[0.06] bg-[#0F1117] p-3">
                <dt className="text-[11px] text-zinc-500">{k}</dt>
                <dd className="mt-0.5 font-semibold text-white tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <label className="block text-xs text-zinc-400">
            {a.note}
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={a.notePh} className={INPUT} />
          </label>
        </fieldset>

        {state === 'error' && <p className="text-xs text-rose-400">{t.fileError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={AR_SECONDARY}>
            {t.cancel}
          </button>
          <button type="submit" disabled={!track || receiptMissing || state === 'busy'} className={AR_PRIMARY}>
            {state === 'busy' ? a.submitting : a.submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SubmitPitchModal({
  brief,
  castings,
  defaultDaw,
  creator,
  onClose,
  onSubmit,
}: {
  brief: CastingBrief | null;
  castings: CastingBrief[];
  defaultDaw: string;
  creator: { name: string; entity: string };
  onClose: () => void;
  onSubmit: (brief: CastingBrief, upload: PitchUpload) => Promise<void>;
}) {
  const { t } = useLang();
  const x = useX();
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [raw, setRaw] = useState<File | null>(null);
  const [master, setMaster] = useState<File | null>(null);
  const [daw, setDaw] = useState(DAWS.includes(defaultDaw) ? defaultDaw : DAWS[0]);
  const [project, setProject] = useState<File | null>(null);
  const [stems, setStems] = useState<{ slots: (File | null)[]; extra: File[] }>({ slots: [null, null, null, null], extra: [] });
  const [licensed, setLicensed] = useState(false);
  const [proof, setProof] = useState<File | null>(null);
  const stemCount = stems.slots.filter(Boolean).length + stems.extra.length;
  const zonesMissing = !raw || !master || !project || stemCount < 4;
  const proofMissing = licensed && !proof;
  const fs = useForensicStrings();
  const demoReceipt = () => setProof(demoSpliceReceipt(creator.name, creator.entity));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const target = brief ?? castings.find((c) => c.id === f.get('brief'));
    if (!target || !raw || !master || !project || stemCount < 4 || proofMissing) return;
    setState('busy');
    try {
      await onSubmit(target, {
        title: String(f.get('title')).trim(),
        bpm: Number(f.get('bpm')),
        raw,
        master,
        daw,
        project,
        stems: [...stems.slots.filter((s): s is File => !!s), ...stems.extra],
        lyricsProof: licensed ? proof : null,
      });
      onClose();
    } catch {
      setState('error');
    }
  };

  return (
    <Modal title={brief ? t.submitTo(brief.title) : x.uploadDemo} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-2 gap-4">
        {!brief && (
          <Field label={x.pickCasting} className="col-span-2">
            <select name="brief" required className={INPUT}>
              {castings.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · {c.labelName}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t.trackTitle}>
          <input name="title" required className={INPUT} />
        </Field>
        <Field label="BPM">
          <input name="bpm" type="number" required min={40} max={240} defaultValue={brief?.targetBpm ?? 120} className={`${INPUT} tabular-nums`} />
        </Field>

        <FileSlot label={`1 · ${x.rawLabel}`} hint={x.rawHint} accept={ACCEPT.audio} file={raw} onChange={setRaw} />
        <FileSlot label={`2 · ${x.masterLabel}`} hint={x.masterHint} accept={ACCEPT.audio} file={master} onChange={setMaster} />

        <div className="col-span-2 rounded-xl border border-white/[0.08] bg-[#18181B] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-zinc-200">3 · {x.dawLabel}</p>
            <select aria-label="DAW" value={daw} onChange={(e) => setDaw(e.target.value)} className={`${INPUT} w-auto py-1 text-xs`}>
              {DAWS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">{x.dawHint}</p>
          <div className="mt-2">
            <FileSlot label={daw} accept={ACCEPT.daw} file={project} onChange={setProject} />
          </div>
        </div>

        <div className="col-span-2 rounded-xl border border-white/[0.08] bg-[#18181B] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-zinc-200">4 · {x.stemsLabel}</p>
            <span role="status" className={`text-xs font-semibold tabular-nums ${stemCount >= 4 ? 'text-emerald-400' : 'text-zinc-400'}`}>
              {x.stemsCount(stemCount)}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {STEM_NAMES.map((name, i) => (
              <FileSlot
                key={name}
                label={`${i + 1} · ${name}`}
                accept={ACCEPT.stem}
                file={stems.slots[i]}
                onChange={(file) => setStems((p) => ({ ...p, slots: p.slots.map((s, j) => (j === i ? file : s)) }))}
              />
            ))}
          </div>
          {stems.extra.length > 0 && (
            <ul className="mt-2 space-y-1">
              {stems.extra.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-xs text-zinc-300">
                  <span className="break-all">{f.name}</span>
                  <span className="text-zinc-500 tabular-nums">{fmtSize(f.size)}</span>
                  <RemoveBtn name={f.name} onClick={() => setStems((p) => ({ ...p, extra: p.extra.filter((_, j) => j !== i) }))} />
                </li>
              ))}
            </ul>
          )}
          <label className={`mt-2 inline-flex cursor-pointer items-center gap-1.5 focus-within:ring-2 focus-within:ring-[#2563EB] ${GHOST_BTN}`}>
            <Upload className="size-3.5" />
            {x.addStems}
            <input
              type="file"
              multiple
              accept={ACCEPT.stem}
              className="sr-only"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])].filter((f) => fitsAccept(f, ACCEPT.stem));
                setStems((p) => assignStems(p.slots, p.extra, files));
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <fieldset className="col-span-2 rounded-xl border border-white/[0.08] bg-[#18181B] p-3">
          <legend className="px-1 text-xs font-semibold text-zinc-200">{x.lyricsSection}</legend>
          <div className="space-y-2">
            {(['original', 'licensed'] as const).map((d) => (
              <label
                key={d}
                className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs ${(d === 'licensed') === licensed ? 'border-[#2563EB]/60 bg-[#2563EB]/10 text-white' : 'border-white/[0.08] text-zinc-300'}`}
              >
                <input type="radio" name="sampleDeclaration" checked={(d === 'licensed') === licensed} onChange={() => setLicensed(d === 'licensed')} className="mt-0.5 accent-[#2563EB]" />
                {fs[d]}
              </label>
            ))}
          </div>
          {licensed ? (
            <div className="cv-fade mt-3 space-y-2">
              <FileSlot label={x.lyricsProofLabel} accept={ACCEPT.proof} file={proof} onChange={setProof} />
              <button type="button" onClick={demoReceipt} className={GHOST_BTN}>
                {x.demoReceipt}
              </button>
              {proof ? (
                <span className="inline-block rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  {x.lyricsAttached}
                </span>
              ) : (
                <p role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                  {x.lyricsBlock}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-zinc-500">{x.lyricsOriginalNote}</p>
          )}
        </fieldset>

        {state === 'error' && <p className="col-span-2 text-xs text-rose-400">{t.fileError}</p>}
        {zonesMissing && <p className="col-span-2 text-xs text-zinc-400">{x.missingZones}</p>}
        <div className="col-span-2 mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${GHOST_BTN} px-4 py-2 text-sm`}>
            {t.cancel}
          </button>
          <button type="submit" disabled={state === 'busy' || zonesMissing || proofMissing} className={`${COBALT_BTN} disabled:cursor-not-allowed disabled:opacity-40`}>
            {state === 'busy' ? t.hashing : t.submitPitch}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RemoveBtn({ name, onClick }: { name: string; onClick: () => void }) {
  const x = useX();
  return (
    <button
      type="button"
      aria-label={`${x.remove} ${name}`}
      onClick={onClick}
      className="grid size-5 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
    >
      <X className="size-3" />
    </button>
  );
}

// One drop zone: click to pick or drop a file; a file of another type is refused with a note.
function FileSlot({ label, hint, accept, file, onChange }: { label: string; hint?: string; accept: string; file: File | null; onChange: (f: File | null) => void }) {
  const x = useX();
  const [wrong, setWrong] = useState(false);
  const pick = (f: File | undefined) => {
    if (!f) return;
    setWrong(!fitsAccept(f, accept));
    if (fitsAccept(f, accept)) onChange(f);
  };
  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        pick(e.dataTransfer.files[0]);
      }}
      className={`col-span-2 rounded-xl border border-dashed p-3 sm:col-span-1 ${file ? 'border-emerald-400/30 bg-emerald-400/[0.04]' : 'border-white/[0.12] bg-black/20'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-words text-xs font-semibold text-zinc-200">{label}</p>
        {!file && (
          <label className={`shrink-0 cursor-pointer focus-within:ring-2 focus-within:ring-[#2563EB] ${GHOST_BTN}`}>
            {x.chooseFile}
            <input
              type="file"
              accept={accept}
              aria-label={label}
              className="sr-only"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>
      {hint && <p className="mt-1 text-[11px] text-zinc-500">{hint}</p>}
      {file && (
        <p className="mt-1.5 flex min-w-0 items-center gap-2 text-xs">
          <span className="break-all text-zinc-200">{file.name}</span>
          <span className="shrink-0 text-zinc-500 tabular-nums">{fmtSize(file.size)}</span>
          <RemoveBtn name={file.name} onClick={() => onChange(null)} />
        </p>
      )}
      {wrong && <p className="mt-1 text-[11px] text-rose-400">{x.wrongType(accept)}</p>}
    </div>
  );
}
