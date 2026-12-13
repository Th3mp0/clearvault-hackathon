import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import type { AudioEngineProps, PitchSubmission, StemTrack } from '../types';

const BARS = 32;
const LEAD_S = 0.05;
// Semitone ratios for a I – bVII – V – bVI loop, one chord per bar.
const PROGRESSION = [1, 0.8909, 0.7492, 0.7937];
const VOICE: Record<StemTrack['name'], { wave: OscillatorType; cutoff: number; level: number }> = {
  Drums: { wave: 'sine', cutoff: 420, level: 0.55 },
  Bass: { wave: 'triangle', cutoff: 600, level: 0.32 },
  Vocals: { wave: 'sine', cutoff: 2400, level: 0.1 },
  Synth: { wave: 'sawtooth', cutoff: 1300, level: 0.05 },
};

/** Artist watermark preferences: pulse interval (s), pulse peak gain and the recipient the copy is issued to. */
export type WatermarkPrefs = { intervalS: number; level: number; recipient: string };
const DEFAULT_WATERMARK: WatermarkPrefs = { intervalS: 4, level: 0.12, recipient: '' };

type Synth = {
  nodes: AudioNode[];
  oscs: AudioScheduledSourceNode[];
  mix: Map<string, GainNode>;
  t0: number;
};

// Studio shortcuts: digit N solos (Shift: mutes) the Nth stem in this order.
const KEY_STEMS: StemTrack['name'][] = ['Drums', 'Bass', 'Vocals', 'Synth'];
const KBD = 'rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400';
// Typing fields keep their keys; an open dialog owns Space/Enter for its own buttons.
const ownsKeys = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('dialog') !== null);

export const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const seedOf = (seed: string) => [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7) >>> 0;

/** Local square cover art (no network): a cobalt gradient with seeded rings, stable per id. */
export function Artwork({ seed, className = 'size-14 rounded-lg' }: { seed: string; className?: string }) {
  const id = useId();
  const h = seedOf(seed);
  return (
    <svg aria-hidden="true" viewBox="0 0 56 56" className={`shrink-0 ring-1 ring-white/10 ${className}`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={['#1E3A8A', '#1E293B', '#172554', '#1D4ED8'][h % 4]} />
          <stop offset="1" stopColor="#0B0D12" />
        </linearGradient>
      </defs>
      <rect width="56" height="56" fill={`url(#${id})`} />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={12 + ((h >>> (i * 4)) % 32)} cy={12 + ((h >>> (i * 4 + 2)) % 32)} r={7 + i * 7} fill="none" stroke="#3B82F6" strokeOpacity={0.55 - i * 0.15} strokeWidth="1.5" />
      ))}
      <rect x="8" y={40 - (h % 9)} width="40" height="1.5" fill="#60A5FA" fillOpacity="0.35" />
    </svg>
  );
}

/** Stable per-track bar heights for seek waveforms, seeded from the track hash so rows never reshuffle. */
export const waveform = (seed: string, bars = 90) => {
  let x = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7) >>> 0 || 1;
  return Array.from({ length: bars }, (_, i) => {
    x = (x * 1103515245 + 12345) >>> 0;
    const swell = 0.55 + 0.45 * Math.sin((i / bars) * Math.PI * 3);
    return Math.round(20 + 80 * swell * (0.45 + ((x >>> 16) % 1000) / 1800));
  });
};

// Duration from the file's metadata, cached per URL, so every row shows it before it is played.
const durations = new Map<string, number>();
export function useDuration(url?: string) {
  const [d, setD] = useState(() => (url && durations.get(url)) || 0);
  useEffect(() => {
    if (!url || durations.has(url)) return;
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      if (!Number.isFinite(a.duration)) return;
      durations.set(url, a.duration);
      setD(a.duration);
    };
    a.src = url;
    return () => {
      a.onloadedmetadata = null;
    };
  }, [url]);
  return d;
}

const MINI_BARS = 20;
const miniWave = (seed: string) => {
  let x = seedOf(seed) || 1;
  return Array.from({ length: MINI_BARS }, () => {
    x = (x * 1103515245 + 12345) >>> 0;
    return 30 + ((x >>> 16) % 70);
  });
};

const isAudible = (stems: StemTrack[]) => {
  const solo = stems.some((s) => s.solo);
  // DAW rule: mute always wins; any solo silences every non-soloed stem.
  return (s: StemTrack) => !s.muted && (!solo || s.solo);
};

// Mixes that ship with real per-stem files (public/audio/stems): the deck plays those instead of filtering the mix.
const STEM_DIR = `${import.meta.env.BASE_URL}audio/stems/`;
const NIGHT_DRIVE_STEMS: Record<StemTrack['name'], string> = {
  Drums: `${STEM_DIR}night-drive_drums.wav`,
  Bass: `${STEM_DIR}night-drive_bass.wav`,
  Vocals: `${STEM_DIR}night-drive_lead.wav`,
  Synth: `${STEM_DIR}night-drive_pad.wav`,
};
const STEM_FILES: Record<string, Record<StemTrack['name'], string>> = {
  'night-drive_master.wav': NIGHT_DRIVE_STEMS,
  'night-drive_demo.wav': NIGHT_DRIVE_STEMS,
};
// Artist uploads: the app registers each master's object URL with its 4 stem object URLs.
const UPLOADED_STEMS = new Map<string, Record<StemTrack['name'], string>>();
export const registerStemFiles = (masterUrl: string, files: Record<StemTrack['name'], string>) => UPLOADED_STEMS.set(masterUrl, files);
export const stemFilesFor = (url?: string) =>
  url ? (UPLOADED_STEMS.get(url) ?? (url.startsWith('blob:') ? undefined : STEM_FILES[url.split('/').pop() ?? ''])) : undefined;

// A single mixed file is split into 4 parallel bands; each inner array is one serial filter chain.
type Band = { type: BiquadFilterType; f: number }[];
const BANDS: Record<StemTrack['name'], Band[]> = {
  Drums: [[{ type: 'lowpass', f: 140 }], [{ type: 'highpass', f: 5000 }]], // kick punch + transients
  Bass: [[{ type: 'highpass', f: 50 }, { type: 'lowpass', f: 180 }]],
  Vocals: [[{ type: 'highpass', f: 300 }, { type: 'lowpass', f: 3200 }]],
  Synth: [[{ type: 'highpass', f: 2500 }]],
};

// Catalog tracks without stem files: render the same 4-band split offline, so a catalog scan can send 4 stems.
export async function bandStemFiles(master: Blob, sampleRate = 22050): Promise<File[]> {
  const src = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await master.arrayBuffer());
  return Promise.all(
    (Object.entries(BANDS) as [StemTrack['name'], Band[]][]).map(async ([name, chains]) => {
      const ctx = new OfflineAudioContext(1, src.length, sampleRate);
      const node = ctx.createBufferSource();
      node.buffer = src;
      for (const chain of chains) {
        let tail: AudioNode = node;
        for (const { type, f } of chain) {
          const filter = ctx.createBiquadFilter();
          filter.type = type;
          filter.frequency.value = f;
          tail.connect(filter);
          tail = filter;
        }
        tail.connect(ctx.destination);
      }
      node.start();
      return new File([encodeWav(await ctx.startRendering())], `${name}.wav`, { type: 'audio/wav' });
    })
  );
}

type BandGraph = { nodes: AudioNode[]; dry: GainNode; gains: Map<string, GainNode> };

function buildBands(ctx: AudioContext, audio: HTMLAudioElement, stems: StemTrack[]): BandGraph {
  const src = ctx.createMediaElementSource(audio);
  const master = ctx.createGain();
  const dry = ctx.createGain();
  master.connect(ctx.destination);
  dry.gain.value = 0;
  src.connect(dry).connect(master);
  const graph: BandGraph = { nodes: [src, master, dry], dry, gains: new Map() };
  for (const stem of stems) {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(master);
    for (const chain of BANDS[stem.name]) {
      let prev: AudioNode = src;
      for (const { type, f } of chain) {
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = f;
        prev.connect(filter);
        prev = filter;
        graph.nodes.push(filter);
      }
      prev.connect(gain);
    }
    graph.nodes.push(gain);
    graph.gains.set(stem.id, gain);
  }
  return graph;
}

function startSynth(ctx: BaseAudioContext, stems: StemTrack[], bpm: number, offset: number, duration: number): Synth {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const t0 = ctx.currentTime + LEAD_S;
  const at = (songTime: number) => Math.max(t0, t0 + songTime - offset);
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  const synth: Synth = { nodes: [master], oscs: [], mix: new Map(), t0 };
  const on = isAudible(stems);

  for (const stem of stems) {
    const v = VOICE[stem.name];
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    const mix = ctx.createGain();
    osc.type = v.wave;
    filter.type = 'lowpass';
    filter.frequency.value = v.cutoff;
    filter.Q.value = 0.7;
    env.gain.value = 0;
    mix.gain.value = on(stem) ? 1 : 0;
    osc.connect(filter).connect(env).connect(mix).connect(master);

    if (stem.name === 'Drums') {
      // Kick on every beat: pitch drop + fast decay.
      for (let i = Math.ceil(offset / beat); i < BARS * 4; i++) {
        const t = at(i * beat);
        osc.frequency.setValueAtTime(stem.frequencyHz * 2.5, t);
        osc.frequency.exponentialRampToValueAtTime(stem.frequencyHz, t + 0.08);
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(v.level, t + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      }
    } else {
      // Pads follow the chord loop and swell within each bar.
      for (let b = Math.floor(offset / bar); b < BARS; b++) {
        const t = at(b * bar);
        osc.frequency.setValueAtTime(stem.frequencyHz * PROGRESSION[b % PROGRESSION.length], t);
        env.gain.setValueAtTime(v.level * 0.55, t);
        env.gain.linearRampToValueAtTime(v.level, t + bar * 0.5);
      }
    }

    osc.start(t0);
    osc.stop(t0 + Math.max(0, duration - offset));
    synth.oscs.push(osc);
    synth.nodes.push(osc, filter, env, mix);
    synth.mix.set(stem.id, mix);
  }
  return synth;
}

// Real stem files: one AudioBufferSourceNode → GainNode per stem, all started on the same clock.
function startStemBuffers(ctx: AudioContext, buffers: Map<StemTrack['name'], AudioBuffer>, stems: StemTrack[], offset: number): Synth {
  const t0 = ctx.currentTime + LEAD_S;
  const master = ctx.createGain();
  master.connect(ctx.destination);
  const synth: Synth = { nodes: [master], oscs: [], mix: new Map(), t0 };
  const on = isAudible(stems);
  for (const stem of stems) {
    const buffer = buffers.get(stem.name);
    if (!buffer) continue;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    gain.gain.value = on(stem) ? 1 : 0;
    src.connect(gain).connect(master);
    src.start(t0, Math.min(offset, buffer.duration));
    synth.oscs.push(src);
    synth.nodes.push(src, gain);
    synth.mix.set(stem.id, gain);
  }
  return synth;
}

function stopSynth(synth: Synth | null) {
  if (!synth) return;
  for (const o of synth.oscs) {
    try {
      o.stop();
    } catch {
      // Already stopped by its scheduled end.
    }
  }
  for (const n of synth.nodes) n.disconnect();
}

function firePulse(ctx: BaseAudioContext, t = ctx.currentTime, level = DEFAULT_WATERMARK.level) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.setValueAtTime(1320, t);
  osc.frequency.setValueAtTime(1760, t + 0.07);
  // Held flat across both tones so the tracer can find the 1320 → 1760 Hz pair; short fades avoid clicks.
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(level, t + 0.01);
  gain.gain.setValueAtTime(level, t + 0.125);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.145);
  osc.connect(gain).connect(ctx.destination);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };
  osc.start(t);
  osc.stop(t + 0.15);
}

const trackBpm = (t: PitchSubmission) => Math.max(t.bpm || 120, 40);

// ---- Forensic Leak Tracer -------------------------------------------------

const SR = 44100;
const WIN = 2048;
const COLS = 240;
const HOP = WIN / 2;
// Share of window energy on one pulse tone. A pulse is 1320 Hz then 1760 Hz within ~140 ms, so a single
// matching note in the music (E6 ≈ 1318 Hz) is not enough on its own.
const TONE_RATIO = 0.02;
const FOLLOW_HOPS = 5;
const SIM_SECONDS = 16;
// Demo distribution ledger: which audition copy carried which watermark.
const RECIPIENTS = ['Northbeam Records · A&R', 'Halcyon Sync Agency', 'Vantage Music Group · A&R', 'Copperline Publishing'];

type Scan = { source: string; duration: number; peaks: Float32Array; hits: number[] };

const goertzelPower = (x: Float32Array, start: number, f: number) => {
  const k = 2 * Math.cos((2 * Math.PI * f) / SR);
  let s1 = 0;
  let s2 = 0;
  for (let i = start; i < start + WIN; i++) {
    const s0 = x[i] + k * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - k * s1 * s2;
};

function scanBuffer(buf: AudioBuffer, source: string): Scan {
  const x = buf.getChannelData(0);
  const peaks = new Float32Array(COLS);
  const perCol = x.length / COLS;
  const lo: number[] = [];
  const hi: number[] = [];
  for (let start = 0; start + WIN <= x.length; start += HOP) {
    let ms = 0;
    let peak = 0;
    for (let i = start; i < start + WIN; i++) {
      ms += x[i] * x[i];
      peak = Math.max(peak, Math.abs(x[i]));
    }
    ms = Math.max(ms / WIN, 1e-9);
    const col = Math.min(COLS - 1, Math.floor(start / perCol));
    peaks[col] = Math.max(peaks[col], peak);
    // Tone power of a bin = 2|X|²/N²; compare to the window's mean square.
    lo.push((2 * goertzelPower(x, start, 1320)) / (WIN * WIN) / ms);
    hi.push((2 * goertzelPower(x, start, 1760)) / (WIN * WIN) / ms);
  }
  const hits: number[] = [];
  for (let i = 0; i < lo.length; i++) {
    if (lo[i] < TONE_RATIO || !hi.slice(i + 1, i + 1 + FOLLOW_HOPS).some((r) => r >= TONE_RATIO)) continue;
    const t = (i * HOP) / SR;
    if (hits.length === 0 || t - hits[hits.length - 1] > 0.5) hits.push(t);
  }
  return { source, duration: buf.duration, peaks, hits };
}

// Decoding only needs a context's sample rate; an offline one holds no device.
const decodeBytes = (bytes: ArrayBuffer) => new OfflineAudioContext(1, 1, SR).decodeAudioData(bytes);
const decodeUrl = async (url: string, signal?: AbortSignal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return decodeBytes(await res.arrayBuffer());
};

// The audition copy a recipient receives: the real mix (or the synth preview) with the artist's pulses baked in.
async function renderWatermarked(track: PitchSubmission, wm: WatermarkPrefs, maxSeconds = Infinity) {
  const source = track.audioUrl ? await decodeUrl(track.audioUrl) : null;
  const duration = Math.min(maxSeconds, source ? source.duration : (BARS * 4 * 60) / trackBpm(track));
  const ctx = new OfflineAudioContext(1, Math.ceil(SR * duration), SR);
  if (source) {
    const src = ctx.createBufferSource();
    src.buffer = source;
    src.connect(ctx.destination);
    src.start();
  } else {
    startSynth(ctx, track.stems, trackBpm(track), 0, duration);
  }
  for (let t = LEAD_S; t < duration; t += wm.intervalS) firePulse(ctx, t, wm.level);
  return ctx.startRendering();
}

function encodeWav(buf: AudioBuffer) {
  const x = buf.getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + x.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + x.length * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // PCM
  out.setUint16(22, 1, true); // mono
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, x.length * 2, true);
  x.forEach((s, i) => out.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return new Blob([out], { type: 'audio/wav' });
}

function ledgerEntry(hex: string, recipient: string) {
  const n = Number.parseInt(hex.replace(/^0x/i, ''), 16) || 0;
  return {
    recipient: recipient || RECIPIENTS[n % RECIPIENTS.length],
    sessionId: `SES-${hex.replace(/^0x/i, '').toUpperCase()}-${String(n % 9973).padStart(4, '0')}`,
    ip: `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`,
  };
}

function drawScan(canvas: HTMLCanvasElement, scan: Scan) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.scale(dpr, dpr);
  g.fillStyle = '#121214';
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255, 255, 255, 0.08)';
  g.fillRect(0, h / 2, w, 1);
  const max = Math.max(...scan.peaks, 1e-6);
  const colW = w / COLS;
  const wave = g.createLinearGradient(0, 0, 0, h);
  wave.addColorStop(0, '#60A5FA');
  wave.addColorStop(0.5, '#3B82F6');
  wave.addColorStop(1, '#60A5FA');
  g.fillStyle = wave;
  scan.peaks.forEach((p, i) => {
    const bar = Math.max(1, (p / max) * (h - 12));
    g.fillRect(i * colW + 0.5, (h - bar) / 2, Math.max(1, colW - 1), bar);
  });
  for (const t of scan.hits) {
    const x = (t / scan.duration) * w;
    g.fillStyle = 'rgba(245, 158, 11, 0.2)';
    g.fillRect(x - 4, 0, 8, h);
    g.fillStyle = '#F43F5E';
    g.fillRect(x - 0.5, 0, 1.5, h);
  }
}

function LeakTracer({ track, wm }: { track: PitchSubmission; wm: WatermarkPrefs }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [status, setStatus] = useState<'idle' | 'scanning' | 'error'>('idle');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runRef = useRef(0);

  useEffect(() => {
    if (scan && canvasRef.current) drawScan(canvasRef.current, scan);
  }, [scan]);
  // A scan finishing after unmount must not set state.
  useEffect(() => () => void runRef.current++, []);

  const run = async (source: string, load: () => Promise<AudioBuffer>) => {
    const id = ++runRef.current;
    setStatus('scanning');
    try {
      const result = scanBuffer(await load(), source);
      if (id !== runRef.current) return;
      setScan(result);
      setStatus('idle');
    } catch {
      if (id === runRef.current) setStatus('error');
    }
  };

  const scanFile = (file: File | undefined) => {
    if (!file) return;
    void run(file.name, async () => decodeBytes(await file.arrayBuffer()));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    scanFile(e.dataTransfer.files[0]);
  };

  const traced = scan && scan.hits.length > 0;
  const entry = ledgerEntry(track.watermarkHexId, wm.recipient);

  return (
    <section aria-label="Forensic leak tracer" className="flex gap-6 border-b border-white/[0.08] bg-zinc-900 px-6 py-5">
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="text-sm font-bold text-white">Forensic Leak Tracer</h2>
          <span className="break-words text-xs text-blue-400">
            {status === 'scanning'
              ? 'Scanning…'
              : status === 'error'
                ? 'Could not decode that file'
                : scan
                  ? `${scan.source} · ${fmt(scan.duration)}`
                  : 'Drop a suspect file or run a demo scan'}
          </span>
          <label className="ml-auto cursor-pointer rounded-full border border-white/15 px-4 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white focus-within:outline-2 focus-within:outline-[#2563EB]">
            Upload suspect file
            <input type="file" accept="audio/*" className="sr-only" onChange={(e) => scanFile(e.target.files?.[0])} />
          </label>
          <button
            type="button"
            disabled={status === 'scanning'}
            onClick={() => void run('Simulated leak', () => renderWatermarked(track, wm, SIM_SECONDS))}
            className="rounded-full bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            Simulate Leak Scan
          </button>
        </div>
        <div onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          {scan ? (
            <canvas ref={canvasRef} className="h-28 w-full rounded-xl border border-white/[0.08]" />
          ) : (
            <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#121214] text-xs text-zinc-400">
              Waveform and watermark pulses appear here
            </div>
          )}
        </div>
        {scan && (
          <div className="mt-2 flex justify-between text-[11px] text-zinc-400 tabular-nums">
            <span>0:00</span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-0.5 bg-[#F43F5E]" aria-hidden="true" />
              Watermark pulse · {scan.hits.map((t) => t.toFixed(2) + 's').join(' · ') || 'none'}
            </span>
            <span>{fmt(scan.duration)}</span>
          </div>
        )}
      </div>

      <div
        role={traced ? 'alert' : undefined}
        className={`w-80 shrink-0 rounded-xl border p-4 ${traced ? 'border-rose-500/20 bg-rose-500/10' : scan ? 'border-emerald-500/20 bg-emerald-500/10' : 'border-white/[0.08] bg-[#222226]'}`}
      >
        {traced ? (
          <>
            <p className="text-xs font-semibold tracking-widest text-rose-400 uppercase">Leak traced</p>
            <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">{track.watermarkHexId}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
              <dt className="text-rose-300/80">Recipient</dt>
              <dd className="font-medium text-zinc-100">{entry.recipient}</dd>
              <dt className="text-rose-300/80">Session ID</dt>
              <dd className="font-mono text-zinc-100 tabular-nums">{entry.sessionId}</dd>
              <dt className="text-rose-300/80">IP address</dt>
              <dd className="font-mono text-zinc-100 tabular-nums">{entry.ip}</dd>
              <dt className="text-rose-300/80">Pulses</dt>
              <dd className="text-zinc-100 tabular-nums">
                {scan.hits.length} detected · every {wm.intervalS}s
              </dd>
            </dl>
          </>
        ) : scan ? (
          <>
            <p className="text-xs font-semibold tracking-widest text-emerald-400 uppercase">No watermark found</p>
            <p className="mt-1 text-xs text-zinc-300">This file carries no ClearVault pulse, so it can't be tied to an audition copy.</p>
          </>
        ) : (
          <>
            <p className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">Awaiting scan</p>
            <p className="mt-1 text-xs text-zinc-300">
              Pulses are matched against <span className="font-mono tabular-nums">{track.watermarkHexId}</span>.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

// ---- Transport bridge -------------------------------------------------------
// One footer player per app: other views read its state and send play/seek requests here,
// without widening AudioEngineProps or re-rendering the whole app on every frame.

type TransportState = { trackId: string | null; playing: boolean; position: number; duration: number };
type PlaybackRequest = { at?: number; toggle?: boolean };

const IDLE: TransportState = { trackId: null, playing: false, position: 0, duration: 0 };
let transportState = IDLE;
const listeners = new Set<() => void>();
let deckHandle: { trackId: string; run: (req: PlaybackRequest) => void } | null = null;
let pendingRequest: (PlaybackRequest & { trackId: string }) | null = null;

const publish = (next: TransportState) => {
  transportState = next;
  for (const l of listeners) l();
};

export const transport = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => transportState,
  /** `at` is a 0–1 fraction of the track; the request waits for the deck if the track is still mounting. */
  request(trackId: string, req: PlaybackRequest) {
    if (deckHandle?.trackId === trackId) deckHandle.run(req);
    else pendingRequest = { trackId, ...req };
  },
};

// ---- Studio player ---------------------------------------------------------

type EngineProps = AudioEngineProps & { watermark?: WatermarkPrefs };

export default function AudioEngineAndTracer({ activeTrack, watermark = DEFAULT_WATERMARK, ...rest }: EngineProps) {
  if (!activeTrack) {
    return <div className="flex h-20 items-center px-6 text-sm text-zinc-400">No track loaded</div>;
  }
  // Remount per track: every audio resource is released by Deck's unmount cleanup.
  return <Deck key={`${activeTrack.id}:${activeTrack.audioUrl ?? ''}`} track={activeTrack} wm={watermark} {...rest} />;
}

type Mode = 'synth' | 'stems' | 'file';
const MODE_LABEL: Record<Mode, string> = { synth: 'Stem synth', stems: 'Stem files', file: 'Master file · band split' };

function Deck({
  track,
  wm,
  isUnlockedMaster,
  onToggleUnlock,
  onUpdateStems,
}: Omit<AudioEngineProps, 'activeTrack'> & { track: PitchSubmission; wm: WatermarkPrefs }) {
  const bpm = trackBpm(track);
  const [mode, setMode] = useState<Mode>(() => (stemFilesFor(track.audioUrl) ? 'stems' : track.audioUrl ? 'file' : 'synth'));
  const [tracerOpen, setTracerOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(track.audioUrl ? 0 : (BARS * 4 * 60) / bpm);
  const [exporting, setExporting] = useState<'idle' | 'busy' | 'error'>('idle');

  const ctxRef = useRef<AudioContext | null>(null);
  // Only set in 'file' mode: the element is the transport clock there; otherwise the AudioContext clock is.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const synthRef = useRef<Synth | null>(null);
  const bandsRef = useRef<BandGraph | null>(null);
  const buffersRef = useRef<Map<StemTrack['name'], AudioBuffer> | null>(null);
  const stemsLoadRef = useRef<Promise<void>>(Promise.resolve());
  const exportUrlRef = useRef<string | null>(null);
  const clockRef = useRef({ startedAt: 0, offset: 0 });
  const lastPulseRef = useRef(-1);
  const stemsRef = useRef(track.stems);
  // Set by the unmount cleanup: a play() still awaiting stems must not open a new context on a dead deck.
  const deadRef = useRef(false);

  const synthTime = (ctx: AudioContext) => clockRef.current.offset + Math.max(0, ctx.currentTime - clockRef.current.startedAt);

  const launchSynth = (ctx: AudioContext, from: number) => {
    stopSynth(synthRef.current);
    const buffers = buffersRef.current;
    synthRef.current = buffers ? startStemBuffers(ctx, buffers, stemsRef.current, from) : startSynth(ctx, stemsRef.current, bpm, from, duration);
    clockRef.current = { startedAt: synthRef.current.t0, offset: from };
  };

  // Live mute/solo on whichever graph is running, without a restart.
  const applyMix = (ctx: AudioContext, stems: StemTrack[]) => {
    const on = isAudible(stems);
    const set = (g: GainNode | undefined, v: number) => g?.gain.setTargetAtTime(v, ctx.currentTime, 0.03);
    const synth = synthRef.current;
    if (synth) for (const s of stems) set(synth.mix.get(s.id), on(s) ? 1 : 0);
    const bands = bandsRef.current;
    if (bands) {
      // Untouched mix plays dry (bit-transparent); any solo/mute crossfades to the band split.
      const allOn = stems.every(on);
      set(bands.dry, allOn ? 1 : 0);
      for (const s of stems) set(bands.gains.get(s.id), !allOn && on(s) ? 1 : 0);
    }
  };

  useEffect(() => {
    deadRef.current = false;
    const abort = new AbortController();
    const files = stemFilesFor(track.audioUrl);
    const audio = track.audioUrl ? new Audio(track.audioUrl) : null;
    const fallbackToFile = () => {
      audioRef.current = audio;
      setMode('file');
    };
    if (audio) {
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      audio.onended = () => {
        audio.currentTime = 0;
        lastPulseRef.current = -1;
        setPlaying(false);
        setPosition(0);
      };
      audio.onerror = () => setPlaying(false);
    }
    if (files) {
      stemsLoadRef.current = Promise.all(
        KEY_STEMS.map(async (name) => [name, await decodeUrl(files[name], abort.signal)] as const),
      ).then(
        (entries) => {
          if (abort.signal.aborted) return;
          buffersRef.current = new Map(entries);
          setDuration(Math.max(...entries.map(([, b]) => b.duration)));
        },
        // Stem files missing or undecodable: fall back to band-splitting the mix itself.
        () => {
          if (!abort.signal.aborted) fallbackToFile();
        },
      );
    } else if (audio) {
      audioRef.current = audio;
    }
    return () => {
      deadRef.current = true;
      abort.abort();
      stopSynth(synthRef.current);
      synthRef.current = null;
      buffersRef.current = null;
      bandsRef.current?.nodes.forEach((n) => n.disconnect());
      bandsRef.current = null;
      if (audio) {
        audio.onloadedmetadata = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      audioRef.current = null;
      if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
      exportUrlRef.current = null;
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx && ctx.state !== 'closed') void ctx.close();
    };
  }, [track.audioUrl]);

  // Playhead clock, end-of-song handling and the watermark pulse on the artist's interval.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const ctx = ctxRef.current;
      const audio = audioRef.current;
      if (!ctx) return;
      const t = audio ? audio.currentTime : synthTime(ctx);
      if (!audio && t >= duration) {
        stopSynth(synthRef.current);
        synthRef.current = null;
        clockRef.current.offset = 0;
        lastPulseRef.current = -1;
        setPosition(0);
        setPlaying(false);
        return;
      }
      const slot = Math.floor(t / wm.intervalS);
      if (!isUnlockedMaster && slot > lastPulseRef.current) firePulse(ctx, ctx.currentTime, wm.level);
      lastPulseRef.current = slot;
      setPosition(t);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // synthTime only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, duration, isUnlockedMaster, wm.intervalS, wm.level]);

  useEffect(() => {
    stemsRef.current = track.stems;
    if (ctxRef.current) applyMix(ctxRef.current, track.stems);
    // applyMix only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.stems]);

  const play = async () => {
    await stemsLoadRef.current;
    if (deadRef.current) return;
    const ctx = (ctxRef.current ??= new AudioContext());
    await ctx.resume();
    if (deadRef.current || ctx.state === 'closed') return;
    const audio = audioRef.current;
    if (audio) {
      // An element can feed only one MediaElementSource, so the band graph is built once per deck.
      if (!bandsRef.current) {
        bandsRef.current = buildBands(ctx, audio, stemsRef.current);
        applyMix(ctx, stemsRef.current);
      }
      try {
        await audio.play();
      } catch {
        return;
      }
    } else {
      launchSynth(ctx, clockRef.current.offset);
    }
    setPlaying(true);
  };

  const pause = () => {
    const ctx = ctxRef.current;
    const audio = audioRef.current;
    if (audio) audio.pause();
    else if (ctx) {
      clockRef.current.offset = synthTime(ctx);
      stopSynth(synthRef.current);
      synthRef.current = null;
    }
    setPosition(audio ? audio.currentTime : clockRef.current.offset);
    setPlaying(false);
  };

  const seek = (t: number) => {
    lastPulseRef.current = Math.floor(t / wm.intervalS);
    setPosition(t);
    const audio = audioRef.current;
    const ctx = ctxRef.current;
    if (audio) audio.currentTime = t;
    else if (playing && ctx) launchSynth(ctx, t);
    else clockRef.current.offset = t;
  };

  const exportWatermarked = async () => {
    setExporting('busy');
    try {
      const blob = encodeWav(await renderWatermarked(track, wm));
      if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
      const url = (exportUrlRef.current = URL.createObjectURL(blob));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${track.title.replace(/[^\w-]+/g, '_')}_${track.watermarkHexId}${wm.recipient ? `_${wm.recipient.replace(/[^\w-]+/g, '_')}` : ''}.wav`;
      a.click();
      setExporting('idle');
    } catch {
      setExporting('error');
    }
  };

  // Expose this deck to the transport bridge; re-registered each render so `run` sees fresh state.
  useEffect(() => {
    const run = ({ at, toggle }: PlaybackRequest) => {
      if (at !== undefined && duration) seek(Math.min(Math.max(at, 0), 1) * duration);
      if (toggle && playing) pause();
      else if (!playing) void play();
    };
    deckHandle = { trackId: track.id, run };
    // Deferred so a StrictMode mount/unmount/mount cycle can't consume the request on a deck that is torn down.
    const timer = window.setTimeout(() => {
      if (pendingRequest?.trackId !== track.id) return;
      const { at, toggle } = pendingRequest;
      pendingRequest = null;
      run({ at, toggle });
    });
    return () => {
      window.clearTimeout(timer);
      if (deckHandle?.run === run) deckHandle = null;
    };
  });

  useEffect(() => publish({ trackId: track.id, playing, position, duration }), [track.id, playing, position, duration]);
  useEffect(() => () => publish(IDLE), []);

  const toggleStem = (stemId: string, key: 'muted' | 'solo') =>
    onUpdateStems(
      track.id,
      track.stems.map((s) => (s.id === stemId ? { ...s, [key]: !s[key] } : s)),
    );
  const audible = isAudible(track.stems);

  // Re-bound each render so the handler sees the current play state and stems.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || ownsKeys(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (playing) pause();
        else void play();
        return;
      }
      const digit = /^Digit([1-4])$/.exec(e.code);
      const stem = digit && track.stems.find((s) => s.name === KEY_STEMS[Number(digit[1]) - 1]);
      if (stem) toggleStem(stem.id, e.shiftKey ? 'muted' : 'solo');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sinceLastPulse = position % wm.intervalS;
  const pulseHot = playing && sinceLastPulse < 0.3;

  return (
    <div className="select-none" onContextMenu={isUnlockedMaster ? undefined : (e) => e.preventDefault()}>
      {tracerOpen && <LeakTracer track={track} wm={wm} />}
      <div className="flex h-20 items-center gap-5 px-6">
        <button
          type="button"
          onClick={playing ? pause : () => void play()}
          aria-label={playing ? 'Pause' : 'Play'}
          aria-keyshortcuts="Space"
          className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-zinc-950 shadow-sm transition hover:scale-105 hover:bg-zinc-200 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
        >
          <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
            {playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M5 3l8 5-8 5z" />}
          </svg>
        </button>
        <kbd aria-hidden="true" className={KBD}>
          Space
        </kbd>

        <div className="flex w-64 min-w-0 shrink-0 items-center gap-2.5">
          <Artwork seed={track.id} className="size-9 rounded-md" />
          <div className="min-w-0">
            <p className="break-words text-sm font-bold text-white">{track.title}</p>
            <p className="break-words text-xs text-blue-400">
              {track.creatorName} · <span className="tabular-nums">{track.bpm} BPM</span> · {MODE_LABEL[mode]}
            </p>
          </div>
        </div>

        <div className="flex min-w-48 flex-1 items-center gap-3 text-xs text-zinc-400 tabular-nums">
          <span aria-hidden="true" className="hidden h-5 w-16 shrink-0 items-center gap-px lg:flex">
            {miniWave(track.sha256Hash).map((h, i) => (
              <span key={i} style={{ height: `${h}%` }} className={`flex-1 rounded-[1px] ${duration && i / MINI_BARS < position / duration ? 'bg-[#3B82F6]' : 'bg-white/20'}`} />
            ))}
          </span>
          <span className="w-10 text-right">{fmt(position)}</span>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.01}
            value={Math.min(position, duration)}
            disabled={!duration}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek"
            className="h-1 w-full cursor-pointer accent-[#2563EB] [color-scheme:dark] disabled:cursor-not-allowed"
          />
          <span className="w-10">{duration ? fmt(duration) : '--:--'}</span>
        </div>

        {isUnlockedMaster ? (
          <span className="shrink-0 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 font-mono text-[11px] text-emerald-400">
            CLEAN MASTER
          </span>
        ) : (
          <span
            role="status"
            title={wm.recipient ? `Issued to ${wm.recipient}` : undefined}
            className={`shrink-0 rounded-full border px-3 py-1 font-mono text-[11px] tabular-nums transition-colors ${pulseHot ? 'border-amber-400/40 bg-amber-500/25 text-amber-200' : 'border-amber-500/20 bg-amber-500/10 text-amber-300'}`}
          >
            WATERMARK PULSE · {track.watermarkHexId} · {(wm.intervalS - sinceLastPulse).toFixed(1)}s
          </span>
        )}

        <button
          type="button"
          onClick={() => void exportWatermarked()}
          disabled={exporting === 'busy'}
          title={exporting === 'error' ? 'Export failed: the audio could not be decoded' : `Pulse every ${wm.intervalS}s`}
          className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${exporting === 'error' ? 'border-rose-500/40 text-rose-300' : 'border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'}`}
        >
          {exporting === 'busy' ? 'Rendering…' : 'Export Watermarked WAV'}
        </button>

        <button
          type="button"
          onClick={() => setTracerOpen((v) => !v)}
          aria-expanded={tracerOpen}
          className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-medium transition-colors ${tracerOpen ? 'border-[#2563EB] bg-[#2563EB] text-white' : 'border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'}`}
        >
          Leak Tracer
        </button>

        <button
          type="button"
          onClick={onToggleUnlock}
          aria-pressed={isUnlockedMaster}
          className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${isUnlockedMaster ? 'border border-white/15 text-zinc-200 hover:border-white/30 hover:text-white' : 'bg-white text-zinc-950 hover:bg-zinc-200'}`}
        >
          {isUnlockedMaster ? 'Lock master' : 'Unlock master'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] bg-[#121214] px-6 py-2.5" aria-label="Stem inspector">
        <span className="mr-2 text-[11px] font-semibold tracking-widest text-zinc-500 uppercase">Stems</span>
        {track.stems.map((s) => {
          const key = KEY_STEMS.indexOf(s.name) + 1;
          return (
            <div
              key={s.id}
              className={`flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#222226] py-1 pr-1 pl-2 transition-opacity ${audible(s) ? '' : 'opacity-50'}`}
            >
              <kbd aria-hidden="true" className={KBD}>
                {key}
              </kbd>
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${s.muted ? 'bg-rose-400' : s.solo ? 'bg-amber-300' : audible(s) ? 'bg-emerald-400' : 'bg-zinc-600'}`}
              />
              <span className="text-xs font-semibold text-white">{s.name}</span>
              <span className="text-[11px] text-zinc-400 tabular-nums">{s.frequencyHz} Hz</span>
              <button
                type="button"
                aria-pressed={s.solo}
                aria-label={`Solo ${s.name}`}
                aria-keyshortcuts={String(key)}
                title={`Solo (${key})`}
                onClick={() => toggleStem(s.id, 'solo')}
                className={`size-7 rounded-full text-[11px] font-bold transition-all duration-150 active:scale-90 ${s.solo ? 'bg-amber-300 text-zinc-950' : 'text-zinc-400 ring-1 ring-white/15 hover:bg-white/10 hover:text-white'}`}
              >
                S
              </button>
              <button
                type="button"
                aria-pressed={s.muted}
                aria-label={`Mute ${s.name}`}
                aria-keyshortcuts={`Shift+${key}`}
                title={`Mute (Shift+${key})`}
                onClick={() => toggleStem(s.id, 'muted')}
                className={`size-7 rounded-full text-[11px] font-bold transition-all duration-150 active:scale-90 ${s.muted ? 'bg-rose-500 text-white' : 'text-zinc-400 ring-1 ring-white/15 hover:bg-white/10 hover:text-white'}`}
              >
                M
              </button>
            </div>
          );
        })}
        <span className="ml-auto text-[11px] text-zinc-400">
          {mode === 'stems' ? 'S/M on the real stem files' : mode === 'file' ? 'S/M via 4-band split of the master' : 'S/M on the synth preview'}
        </span>
      </div>
    </div>
  );
}
