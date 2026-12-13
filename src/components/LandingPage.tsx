import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BadgeCheck, Building2, Drum, Fingerprint, Guitar, Mic, MicVocal, Piano, Play, ShieldCheck, Split, X, type LucideIcon } from 'lucide-react';
import type { PitchSubmission, UserRole } from '../types';
import { setLang, useLang, type Lang } from '../i18n';

type Entity = PitchSubmission['entityType'];
export type LandingView = 'catalog' | 'casting' | 'ip' | 'deals';
export type LandingLogin = { name: string; role: UserRole; entity: Entity };

const DEFAULTS: Record<UserRole, { name: string; entity: Entity }> = {
  LABEL_AR: { name: 'Northbeam Records', entity: 'SRL' },
  CREATOR_B2B: { name: 'Andrei Pop', entity: 'PFA' },
};

// Each top-nav module opens in the role and tab that owns it; Docs loads the full demo with its guided tour.
type ModuleId = 'castings' | 'authorship' | 'ip' | 'escrow' | 'docs';
const MODULES: { id: ModuleId; role?: UserRole; view?: LandingView }[] = [
  { id: 'castings', role: 'CREATOR_B2B', view: 'catalog' },
  { id: 'authorship', role: 'CREATOR_B2B', view: 'casting' },
  { id: 'ip', role: 'LABEL_AR', view: 'ip' },
  { id: 'escrow', role: 'LABEL_AR', view: 'deals' },
  { id: 'docs' },
];

const ENTITIES: { id: Entity; label: string }[] = [
  { id: 'INDIVIDUAL', label: 'Individual (PF)' },
  { id: 'PFA', label: 'PFA' },
  { id: 'SRL', label: 'SRL' },
];

const TRUST_ICONS = [BadgeCheck, ShieldCheck, Fingerprint, Split];

export default function LandingPage({
  onEnter,
  onLoadDemo,
  onReset,
}: {
  onEnter: (login: LandingLogin, view: LandingView) => void;
  onLoadDemo: () => void;
  onReset: () => void;
}) {
  const { lang, t } = useLang();
  const s = t.lp;
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [role, setRole] = useState<UserRole>('LABEL_AR');
  const [entity, setEntity] = useState<Entity>('SRL');
  const [name, setName] = useState('');
  const [flash, setFlash] = useState(false);
  const [module, setModule] = useState<ModuleId | null>(null);
  const [resetStep, setResetStep] = useState<'idle' | 'confirm' | 'done'>('idle');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(false), 900);
    return () => window.clearTimeout(id);
  }, [flash]);
  useEffect(() => {
    if (resetStep === 'idle') return;
    const id = window.setTimeout(() => setResetStep('idle'), resetStep === 'confirm' ? 3000 : 2500);
    return () => window.clearTimeout(id);
  }, [resetStep]);

  const pickRole = (r: UserRole) => {
    setRole(r);
    setEntity(DEFAULTS[r].entity);
  };
  // An empty name signs in as the role's demo account, so the first click always gets in.
  const enter = (view: LandingView = 'catalog', r = role, e = entity) => onEnter({ name: name.trim() || DEFAULTS[r].name, role: r, entity: e }, view);
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    enter();
  };
  const focusSignIn = () => {
    setMode('signin');
    nameRef.current?.focus();
    setFlash(true);
  };
  const reset = () => {
    if (resetStep !== 'confirm') return setResetStep('confirm');
    onReset();
    setResetStep('done');
  };

  const roles = [
    { id: 'LABEL_AR' as const, title: s.roleLabel, blurb: s.roleLabelBlurb, icon: Building2 },
    { id: 'CREATOR_B2B' as const, title: s.roleArtist, blurb: s.roleArtistBlurb, icon: Mic },
  ];

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0B0D12] text-zinc-100 antialiased"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 45% 35% at 28% 72%, rgb(37 99 235 / 0.10), transparent 70%), linear-gradient(rgb(255 255 255 / 0.03) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.03) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 48px 48px, 48px 48px',
      }}
    >
      <header className="border-b border-white/[0.06]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-tight text-zinc-950">CV</span>
            <span className="text-lg font-bold tracking-tight text-white">ClearVault</span>
          </div>
          <nav aria-label={s.navAria} className="order-last flex w-full gap-1 overflow-x-auto lg:order-none lg:w-auto">
            {MODULES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-haspopup="dialog"
                onClick={() => setModule(m.id)}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm whitespace-nowrap text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-white"
              >
                {s.nav[m.id]}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <LangToggle lang={lang} />
            <button
              type="button"
              onClick={focusSignIn}
              className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-white transition-colors hover:border-white/30"
            >
              {s.signIn}
            </button>
            <button type="button" onClick={() => enter()} className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8]">
              {s.launch}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-12 px-6 py-12 lg:grid-cols-12">
        <section className="lg:col-span-7">
          <p className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[#2563EB]/50 bg-[#2563EB]/[0.06] px-3.5 py-1.5 text-[11px] font-semibold tracking-wider text-blue-300">
            <span>{s.badgeA}</span>
            <span aria-hidden="true">·</span>
            <span>{s.badgeB}</span>
          </p>
          <h1 className="mt-5 max-w-2xl text-4xl leading-[1.08] font-bold tracking-tight text-white sm:text-5xl xl:text-6xl">{s.h1}</h1>
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">{s.sub}</p>
          <Kpis items={s.kpis} />
          <StemWaveform />
        </section>

        <section className="lg:col-span-5">
          <form onSubmit={submit} className="rounded-2xl border border-white/[0.08] bg-[#15171E] p-7 sm:p-9">
            <h2 className="text-2xl font-bold tracking-tight text-white">{mode === 'signin' ? s.signInTitle : s.signUpTitle}</h2>
            <p className="mt-1.5 text-sm text-zinc-400">{mode === 'signin' ? s.signInSub : s.signUpSub}</p>

            <div role="radiogroup" aria-label={s.roleAria} className="mt-6 grid gap-3 sm:grid-cols-2">
              {roles.map(({ id, title, blurb, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={role === id}
                  onClick={() => pickRole(id)}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    role === id ? 'border-[#2563EB] bg-[#2563EB]/[0.08]' : 'border-white/[0.08] bg-[#121214] hover:border-white/20'
                  }`}
                >
                  <Icon className={`size-5 ${role === id ? 'text-blue-400' : 'text-zinc-400'}`} aria-hidden="true" />
                  <p className="mt-3 text-[15px] font-semibold text-white">{title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{blurb}</p>
                </button>
              ))}
            </div>

            <label className="mt-6 block">
              <span className="text-xs font-medium text-zinc-300">{s.nameField}</span>
              <input
                ref={nameRef}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={role === 'LABEL_AR' ? s.phLabel : s.phArtist}
                autoComplete="organization"
                className={`mt-1.5 w-full rounded-lg border bg-[#121214] px-3.5 py-2.5 text-sm text-white transition-shadow duration-300 placeholder:text-zinc-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/40 focus:outline-none ${
                  flash ? 'border-[#2563EB] shadow-[0_0_0_4px_rgb(37_99_235/0.25)]' : 'border-white/15'
                }`}
              />
            </label>

            <div className="mt-5">
              <p id="lp-entity" className="text-xs font-medium text-zinc-300">
                {s.entity}
              </p>
              <div role="radiogroup" aria-labelledby="lp-entity" className="mt-2 flex flex-wrap gap-2">
                {ENTITIES.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    role="radio"
                    aria-checked={entity === e.id}
                    onClick={() => setEntity(e.id)}
                    className={`rounded-full border px-4 py-1.5 text-sm transition-colors ${
                      entity === e.id ? 'border-[#2563EB] bg-[#2563EB]/15 font-semibold text-white' : 'border-white/15 text-zinc-300 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    {e.id === 'INDIVIDUAL' ? t.entityPF : e.label}
                  </button>
                ))}
              </div>
            </div>

            <button type="submit" className="mt-7 w-full rounded-lg bg-[#2563EB] py-3 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8]">
              {mode === 'signin' ? s.login : s.create}
            </button>
            <button
              type="button"
              onClick={onLoadDemo}
              className="mt-3 w-full rounded-lg border border-white/15 py-3 text-sm font-semibold text-white transition-colors hover:border-white/30"
            >
              {s.demo}
            </button>

            <p className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-zinc-400">
              <span>{mode === 'signin' ? s.noAccount : s.haveAccount}</span>
              <button type="button" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')} className="font-medium text-blue-400 hover:text-blue-300">
                {mode === 'signin' ? s.signUp : s.signInLink}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={reset}
                disabled={resetStep === 'done'}
                className={`font-medium ${resetStep === 'confirm' ? 'text-amber-300' : resetStep === 'done' ? 'text-emerald-400' : 'text-blue-400 hover:text-blue-300'}`}
              >
                {resetStep === 'confirm' ? s.resetConfirm : resetStep === 'done' ? s.resetDone : s.reset}
              </button>
            </p>
          </form>
        </section>
      </main>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5">
          <p className="text-xs font-semibold tracking-wider text-zinc-400">{s.trusted}</p>
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {s.trust.map((b, i) => {
              const Icon = TRUST_ICONS[i];
              return (
                <li key={b.label} className="group relative">
                  <span tabIndex={0} aria-describedby={`lp-trust-${i}`} className="inline-flex items-center gap-1.5 rounded text-xs font-medium tracking-wider text-zinc-400 outline-none group-hover:text-white focus-visible:ring-2 focus-visible:ring-[#2563EB]">
                    <Icon className="size-3.5" aria-hidden="true" />
                    {b.label}
                  </span>
                  <span
                    id={`lp-trust-${i}`}
                    role="tooltip"
                    className="pointer-events-none absolute right-0 bottom-full z-10 mb-2 hidden w-64 rounded-lg border border-white/[0.08] bg-[#15171E] p-3 text-xs leading-relaxed text-zinc-300 group-focus-within:block group-hover:block"
                  >
                    {b.tip}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </footer>

      {module && (
        <ModuleDialog
          id={module}
          onClose={() => setModule(null)}
          onOpen={() => {
            const m = MODULES.find((x) => x.id === module)!;
            setModule(null);
            if (!m.role || !m.view) return onLoadDemo();
            // Opening another role's module signs in as that role with its usual entity.
            enter(m.view, m.role, m.role === role ? entity : DEFAULTS[m.role].entity);
          }}
        />
      )}
    </div>
  );
}

function LangToggle({ lang }: { lang: Lang }) {
  return (
    <div role="group" aria-label="Language" className="flex items-center text-sm">
      {(['ro', 'en'] as const).map((l, i) => (
        <span key={l} className="flex items-center">
          {i > 0 && <span aria-hidden="true" className="mx-2 h-4 w-px bg-white/20" />}
          <button type="button" aria-pressed={lang === l} onClick={() => setLang(l)} className={lang === l ? 'font-bold text-white' : 'text-zinc-500 hover:text-zinc-300'}>
            {l.toUpperCase()}
          </button>
        </span>
      ))}
    </div>
  );
}

function Kpis({ items }: { items: { value: string; label: string; detail: string }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  return (
    <div className="mt-8 grid max-w-2xl gap-3 sm:grid-cols-3">
      {items.map((k, i) => {
        const open = hover === i || pinned === i;
        return (
          <button
            key={k.label}
            type="button"
            aria-expanded={open}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onClick={() => setPinned(pinned === i ? null : i)}
            className={`rounded-xl border bg-[#121214]/80 px-5 py-4 text-left transition-colors ${open ? 'border-[#2563EB]/60' : 'border-white/[0.08] hover:border-white/20'}`}
          >
            <p className="text-3xl font-semibold text-white tabular-nums">{k.value}</p>
            <p className="mt-1 text-sm text-zinc-400">{k.label}</p>
            {open && <p className="cv-fade mt-2 font-mono text-[11px] text-blue-300">{k.detail}</p>}
          </button>
        );
      })}
    </div>
  );
}

// ---- Multi-stem waveform -------------------------------------------------------

type StemId = 'drums' | 'bass' | 'vocals' | 'synth';
const W = 880;
const H = 260;
const CY = 130;
const BARS = 88;
// Pill centre, connector polyline (pill edge → elbow → waveform anchor) and the bar range the stem lights up, in viewBox units.
const STEMS: { id: StemId; icon: LucideIcon; pill: [number, number]; line: string; range: [number, number]; no: string; format: string; hash: string }[] = [
  { id: 'drums', icon: Drum, pill: [190, 34], line: '238,34 268,34 312,92', range: [0.27, 0.41], no: '01', format: '24-bit WAV', hash: '0x9E2D·7C41·A04A' },
  { id: 'bass', icon: Guitar, pill: [250, 228], line: '292,228 322,228 372,170', range: [0.38, 0.48], no: '02', format: '24-bit WAV', hash: '0x41B7·E2F0·193C' },
  { id: 'vocals', icon: MicVocal, pill: [650, 34], line: '602,34 572,34 518,92', range: [0.5, 0.61], no: '03', format: '32-bit float WAV', hash: '0xC4E8·1A5F·7D22' },
  { id: 'synth', icon: Piano, pill: [700, 228], line: '656,228 626,228 580,170', range: [0.6, 0.74], no: '04', format: '24-bit WAV', hash: '0x7F03·B9D6·E51A' },
];
const inStem = (i: number, id: StemId | null) => {
  const st = id && STEMS.find((x) => x.id === id);
  return !!st && i / BARS >= st.range[0] && i / BARS <= st.range[1];
};
// Deterministic bar heights: a bell envelope with pseudo-random jitter, so the shape is stable across renders.
const BASE = Array.from({ length: BARS }, (_, i) => {
  const d = i / (BARS - 1) - 0.5;
  const env = Math.exp(-((d / 0.2) ** 2));
  const jitter = 0.35 + 0.65 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);
  return 6 + 150 * env * jitter + 18 * jitter;
});
const baseColor = (i: number) => {
  const d = Math.abs(i / (BARS - 1) - 0.5);
  return d < 0.08 ? ['#60A5FA', 0.95] : d < 0.2 ? ['#3B82F6', 0.75] : ['#FFFFFF', 0.15];
};

// Short synthetic previews, built only inside the click handler (a user gesture), so no autoplay warnings.
function synth(ctx: AudioContext, out: AudioNode, id: StemId, t0: number): number {
  const tone = (type: OscillatorType, f: number, t: number, attack: number, decay: number, peak: number, fEnd?: number, dest: AudioNode = out) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + decay * 0.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
    return o;
  };
  const noise = (t: number, decay: number, peak: number, highpass: number) => {
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * decay), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = buf;
    f.type = 'highpass';
    f.frequency.value = highpass;
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(out);
    src.start(t);
  };
  const lowpass = (freq: number) => {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq;
    f.connect(out);
    return f;
  };
  if (id === 'drums') {
    [0, 0.375, 0.75].forEach((k) => tone('sine', 150, t0 + k, 0.004, 0.35, 0.9, 45));
    [0.25, 0.75].forEach((k) => noise(t0 + k, 0.18, 0.4, 1500));
    for (let k = 0; k < 8; k++) noise(t0 + k * 0.125, 0.04, 0.12, 7000);
    return 1.1;
  }
  if (id === 'bass') {
    const lp = lowpass(220);
    [55, 55, 73.42, 65.41].forEach((f, k) => tone('sawtooth', f, t0 + k * 0.3, 0.01, 0.28, 0.7, undefined, lp));
    return 1.25;
  }
  if (id === 'vocals') {
    const lp = lowpass(1400);
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = 5.5;
    depth.gain.value = 4;
    lfo.connect(depth);
    [220, 277.18, 329.63].forEach((f) => depth.connect(tone('triangle', f, t0, 0.18, 1.2, 0.3, undefined, lp).frequency));
    lfo.start(t0);
    lfo.stop(t0 + 1.45);
    return 1.45;
  }
  const lp = lowpass(1600);
  [261.63, 329.63, 392].forEach((f) => [-6, 6].forEach((c) => tone('sawtooth', f * 2 ** (c / 1200), t0, 0.4, 1.3, 0.12, undefined, lp)));
  return 1.75;
}

function StemWaveform() {
  const { t } = useLang();
  const s = t.lp;
  const [hover, setHover] = useState<StemId | null>(null);
  const [last, setLast] = useState<StemId>('drums');
  const [playing, setPlaying] = useState<StemId | null>(null);
  const bars = useRef<(SVGRectElement | null)[]>([]);
  const playingRef = useRef<StemId | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const outRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const timer = useRef(0);

  // One rAF loop mutates bar geometry directly: a gentle ambient pulse, and the live level of the playing stem.
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const buf = new Uint8Array(256);
    let raf = 0;
    const tick = (now: number) => {
      let level = 0;
      const a = analyserRef.current;
      if (a && playingRef.current) {
        a.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        level = Math.min(1, Math.sqrt(sum / buf.length) * 5);
      }
      const sec = now / 1000;
      bars.current.forEach((el, i) => {
        if (!el) return;
        const ambient = still ? 1 : 0.88 + 0.12 * Math.sin(sec * 2.2 + i * 0.35);
        const boost = inStem(i, playingRef.current) ? 1 + level * (1.2 + 0.6 * Math.abs(Math.sin(i * 1.7 + sec * 18))) : 1;
        const h = Math.min(H - 20, BASE[i] * ambient * boost);
        el.setAttribute('y', String(CY - h / 2));
        el.setAttribute('height', String(h));
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      void ctxRef.current?.close();
    },
    [],
  );

  const play = (id: StemId) => {
    setLast(id);
    const ctx = (ctxRef.current ??= new AudioContext());
    void ctx.resume();
    outRef.current?.disconnect(); // cut the previous preview
    const out = ctx.createGain();
    const analyser = ctx.createAnalyser();
    out.gain.value = 0.35;
    analyser.fftSize = 256;
    out.connect(analyser).connect(ctx.destination);
    outRef.current = out;
    analyserRef.current = analyser;
    const dur = synth(ctx, out, id, ctx.currentTime + 0.02);
    playingRef.current = id;
    setPlaying(id);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      playingRef.current = null;
      setPlaying(null);
    }, dur * 1000 + 120);
  };

  const lit = hover ?? playing;
  const info = STEMS.find((x) => x.id === lit);
  const focus = (id: StemId | null) => {
    setHover(id);
    if (id) setLast(id);
  };

  return (
    <div className="mt-10 max-w-2xl">
      <div className="relative aspect-[880/260] w-full">
        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" role="img" aria-label={s.waveAria}>
          <defs>
            <radialGradient id="lp-halo">
              <stop offset="0%" stopColor="#2563EB" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse cx={W / 2} cy={CY} rx={260} ry={110} fill="url(#lp-halo)" />
          {BASE.map((h, i) => {
            const on = inStem(i, lit);
            const [fill, opacity] = on ? ['#2563EB', 1] : baseColor(i);
            return (
              <rect
                key={i}
                ref={(el) => {
                  bars.current[i] = el;
                }}
                x={i * (W / BARS) + 3}
                y={CY - h / 2}
                width={3}
                height={h}
                rx={1.5}
                fill={fill as string}
                opacity={opacity as number}
                style={{ transition: 'fill 150ms, opacity 150ms' }}
              />
            );
          })}
          <line x1={W / 2} y1={10} x2={W / 2} y2={H - 10} stroke="#3B82F6" strokeWidth={1.5} opacity={0.7} />
          {STEMS.map((st) => (
            <polyline
              key={st.id}
              points={st.line}
              fill="none"
              stroke={lit === st.id ? '#2563EB' : '#FFFFFF'}
              strokeOpacity={lit === st.id ? 1 : 0.2}
              strokeWidth={lit === st.id ? 1.5 : 1}
              style={{ transition: 'stroke 150ms, stroke-opacity 150ms' }}
            />
          ))}
        </svg>
        {STEMS.map((st) => {
          const Icon = st.icon;
          return (
            <button
              key={st.id}
              type="button"
              aria-pressed={playing === st.id}
              onMouseEnter={() => focus(st.id)}
              onMouseLeave={() => focus(null)}
              onFocus={() => focus(st.id)}
              onBlur={() => focus(null)}
              onClick={() => play(st.id)}
              style={{ left: `${(st.pill[0] / W) * 100}%`, top: `${(st.pill[1] / H) * 100}%` }}
              className={`absolute inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs whitespace-nowrap transition-colors ${
                lit === st.id ? 'border-[#2563EB] bg-[#2563EB]/20 text-white' : 'border-white/15 bg-[#121214] text-zinc-300'
              }`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {s.stems[st.id]}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.08] bg-[#121214]/80 px-3 py-2">
        <p aria-live="polite" className={`min-w-0 flex-1 font-mono text-[11px] break-words ${info ? 'text-blue-200' : 'text-zinc-500'}`}>
          {info
            ? `${playing === info.id ? `▶ ${s.playing} · ` : ''}STEM ${info.no} · ${s.stems[info.id].toUpperCase()} · ${info.format} · SHA-256: ${info.hash} · ${s.stemCheck[info.id]}`
            : s.stemHint}
        </p>
        <button
          type="button"
          onClick={() => play(hover ?? last)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:border-[#2563EB] hover:text-white"
        >
          <Play className="size-3" aria-hidden="true" />
          {s.audition} · {s.stems[hover ?? last]}
        </button>
      </div>
    </div>
  );
}

function ModuleDialog({ id, onClose, onOpen }: { id: ModuleId; onClose: () => void; onOpen: () => void }) {
  const { t } = useLang();
  const s = t.lp;
  const ref = useRef<HTMLDialogElement>(null);
  const m = MODULES.find((x) => x.id === id)!;
  const info = s.modules[id];
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={s.nav[id]}
      className="m-auto w-full max-w-lg rounded-2xl border border-white/[0.08] bg-[#15171E] text-zinc-100 backdrop:bg-black/70"
    >
      <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-6 py-4">
        <div>
          <p className="text-[11px] font-semibold tracking-wider text-blue-300 uppercase">{s.moduleTag}</p>
          <h2 className="mt-1 text-lg font-bold text-white">{s.nav[id]}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label={s.close} className="grid size-8 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white">
          <X className="size-4" />
        </button>
      </div>
      <div className="p-6">
        <p className="text-sm leading-relaxed text-zinc-300">{info.body}</p>
        <ul className="mt-4 space-y-2">
          {info.caps.map((c) => (
            <li key={c} className="flex items-start gap-2 text-sm text-zinc-300">
              <BadgeCheck className="mt-0.5 size-4 shrink-0 text-blue-400" aria-hidden="true" />
              {c}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-xs text-zinc-500">
          {s.opensAs}: <span className="font-medium text-zinc-300">{m.role === 'LABEL_AR' ? s.roleLabel : m.role ? s.roleArtist : s.fullDemo}</span>
        </p>
        <button
          type="button"
          onClick={onOpen}
          className="mt-5 w-full rounded-lg bg-[#2563EB] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8]"
        >
          {s.open}
        </button>
      </div>
    </dialog>
  );
}
