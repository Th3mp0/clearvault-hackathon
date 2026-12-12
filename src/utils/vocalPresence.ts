// Tool 2 gate: decides from the audio itself whether a track carries a vocal line, so an instrumental
// never reaches the lyrics engine with invented text. Deterministic: same file, same verdict.
export type VocalVerdict = 'VOCALS' | 'NO_VOCALS';
export interface VocalPresence {
  verdict: VocalVerdict;
  source: 'vocals_stem' | 'master';
  rmsDb: number; // whole-signal level of what was analysed (band-passed for the master)
  vocalRatio: number; // share of active 0.5 s windows that look like a voice
  windows: number; // active windows
}

const SR = 16000;
const WIN = SR / 2; // 0.5 s analysis window
const ENV_FRAME = SR / 100; // 10 ms envelope frames; the modulation is read over 1 s (1 Hz bins)
const SUB = 1024; // pitch sub-frame (64 ms); 7 per window
const MAX_WINDOWS = 120; // long tracks are sampled evenly, so a 5-minute song stays well under a second
export const STEM_SILENT_DB = -42; // a Vocals stem quieter than this is empty
const ACTIVE_DB = -50; // windows below this are silence and do not count
const MIN_SYLLABIC = 0.2; // 2-8 Hz envelope modulation depth: steady tones sit near 0.05, syllables above 0.2
const MIN_CLARITY = 0.5; // normalised autocorrelation peak: below this a sub-frame has no clear pitch
const MIN_VOICED = 3; // of 7 sub-frames
const F0_MIN = 80;
const F0_MAX = 650; // sung/spoken fundamentals; synth leads and whistles sit above (Night Drive's lead: 698-1319 Hz)
const MIN_JITTER_CENTS = 5; // a human voice is never pitch-steady; synth notes measure 0-2.5 cents
export const MIN_VOCAL_RATIO = 0.15;

const meanSquare = (x: Float32Array, from = 0, to = x.length) => {
  let e = 0;
  for (let i = from; i < Math.min(to, x.length); i++) e += x[i] * x[i];
  return e / Math.max(1, Math.min(to, x.length) - from);
};
const db = (x: Float32Array, from?: number, to?: number) => 10 * Math.log10(meanSquare(x, from, to));

// Fundamental of a sub-frame: the shortest lag whose normalised autocorrelation is within 90% of the best
// (avoids octave-down errors), refined by parabolic interpolation. Returns 0 when unpitched.
function pitch(seg: Float32Array): number {
  const lo = Math.floor(SR / 2000);
  const hi = Math.ceil(SR / F0_MIN);
  const n = seg.length - hi - 1;
  const r = new Float64Array(hi + 2);
  let e0 = 0;
  for (let i = 0; i < n; i++) e0 += seg[i] * seg[i];
  let best = 0;
  for (let lag = lo; lag <= hi + 1; lag++) {
    let c = 0;
    let e1 = 0;
    for (let i = 0; i < n; i++) {
      c += seg[i] * seg[i + lag];
      e1 += seg[i + lag] * seg[i + lag];
    }
    r[lag] = e0 > 0 && e1 > 0 ? c / Math.sqrt(e0 * e1) : 0;
    if (lag <= hi) best = Math.max(best, r[lag]);
  }
  if (best < MIN_CLARITY) return 0;
  for (let lag = lo + 1; lag <= hi; lag++)
    if (r[lag] >= 0.9 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      const d = r[lag - 1] - 2 * r[lag] + r[lag + 1];
      return SR / (lag + (d ? (0.5 * (r[lag - 1] - r[lag + 1])) / d : 0));
    }
  return 0;
}

/** Features of the window starting at `s` (16 kHz mono): level, syllabic modulation, voiced sub-frames, pitch jitter. */
export function windowFeatures(x: Float32Array, s: number) {
  const env: number[] = [];
  for (let f = s; f + ENV_FRAME <= Math.min(x.length, s + SR); f += ENV_FRAME) env.push(Math.sqrt(meanSquare(x, f, f + ENV_FRAME)));
  const mean = env.reduce((a, v) => a + v, 0) / Math.max(1, env.length);
  let mod = 0;
  for (let k = 2; k <= 8; k++) {
    let re = 0;
    let im = 0;
    for (let f = 0; f < env.length; f++) {
      re += (env[f] - mean) * Math.cos((2 * Math.PI * k * f) / env.length);
      im -= (env[f] - mean) * Math.sin((2 * Math.PI * k * f) / env.length);
    }
    mod += ((2 / env.length) * Math.hypot(re, im)) ** 2;
  }
  const f0s: number[] = [];
  for (let q = s; q + SUB <= s + WIN && q + SUB <= x.length; q += SUB) {
    const f0 = pitch(x.subarray(q, q + SUB));
    f0s.push(f0 >= F0_MIN && f0 <= F0_MAX ? f0 : 0);
  }
  // Median pitch change between neighbouring voiced sub-frames, ignoring note jumps (>= 100 cents).
  const steps: number[] = [];
  for (let i = 1; i < f0s.length; i++)
    if (f0s[i] && f0s[i - 1]) {
      const c = Math.abs(1200 * Math.log2(f0s[i] / f0s[i - 1]));
      if (c < 100) steps.push(c);
    }
  steps.sort((a, b) => a - b);
  return {
    db: db(x, s, s + WIN),
    syllabic: mean > 0 ? Math.sqrt(mod) / mean : 0,
    voiced: f0s.filter(Boolean).length,
    jitter: steps.length ? steps[steps.length >> 1] : 0,
  };
}

/**
 * Classifies 16 kHz mono samples. `stem` = an isolated Vocals stem: it must reach -42 dBFS and carry
 * syllable-rate modulation at a voice pitch. The master (already band-passed 300-3400 Hz) also needs
 * human pitch micro-variation, since a mix of steady synth notes and drums is modulated and pitched too.
 */
export function classifyVocals(x: Float32Array, stem: boolean): Omit<VocalPresence, 'source'> {
  const rmsDb = db(x);
  const total = Math.floor(x.length / WIN);
  const stride = Math.max(1, total / MAX_WINDOWS);
  let active = 0;
  let vocal = 0;
  for (let w = 0; w < total; w += stride) {
    const f = windowFeatures(x, Math.floor(w) * WIN);
    if (f.db < ACTIVE_DB) continue;
    active++;
    if (f.syllabic >= MIN_SYLLABIC && f.voiced >= MIN_VOICED && (stem || f.jitter >= MIN_JITTER_CENTS)) vocal++;
  }
  const vocalRatio = active ? vocal / active : 0;
  const empty = stem && rmsDb < STEM_SILENT_DB;
  return { verdict: !empty && vocalRatio >= MIN_VOCAL_RATIO ? 'VOCALS' : 'NO_VOCALS', rmsDb, vocalRatio, windows: active };
}

// Decode with an AudioContext (closed right after), then resample to 16 kHz mono, optionally through
// the 300-3400 Hz vocal formant band (two BiquadFilterNodes).
async function render(audio: string | Blob, band: boolean): Promise<Float32Array> {
  const bytes = typeof audio === 'string' ? await (await fetch(audio)).arrayBuffer() : await audio.arrayBuffer();
  const ctx = new AudioContext();
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(bytes);
  } finally {
    void ctx.close();
  }
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * SR)), SR);
  const src = off.createBufferSource();
  src.buffer = buf;
  let node: AudioNode = src;
  if (band)
    for (const [type, hz] of [['highpass', 300], ['lowpass', 3400]] as const) {
      const f = off.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      node.connect(f);
      node = f;
    }
  node.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}

const cache = new Map<string, Promise<VocalPresence>>();

/** Analyses the Vocals stem when there is one, otherwise the band-passed master. URL results are cached. */
export function analyzeVocalPresence(master: string | Blob, vocalsStem?: string | Blob | null): Promise<VocalPresence> {
  const key = typeof master === 'string' && (vocalsStem == null || typeof vocalsStem === 'string') ? `${master}|${vocalsStem ?? ''}` : null;
  const hit = key ? cache.get(key) : undefined;
  if (hit) return hit;
  const run = (async (): Promise<VocalPresence> => {
    if (vocalsStem) return { ...classifyVocals(await render(vocalsStem, false), true), source: 'vocals_stem' };
    return { ...classifyVocals(await render(master, true), false), source: 'master' };
  })();
  if (key) {
    cache.set(key, run);
    run.catch(() => cache.delete(key));
  }
  return run;
}
