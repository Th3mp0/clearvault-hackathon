// ClearVault sample forensics: zero-dependency DSP on mono Float32Array PCM.
// Runs identically in the browser (decoded AudioBuffers) and in Node (scripts/forensics-selfcheck.ts).
//
// Law 1  STFT: Hann window, N = 2048, H = 512, radix-2 Cooley-Tukey FFT.
// Law 2  Constellation: per-frame peak in 5 bands above μ_b + 1.5σ_b, anchor/target hash pairs,
//        δ = t_stem − t_ref histogram for temporal alignment.
// Law 3  12-bin chroma, cosine similarity maximised over the 12 cyclic rotations → semitone shift.
// Law 4  Stem null test (stem sum vs master, RMS gain-matched) and per-stem verdict weighting.

// Decode everything to one rate so frame times are comparable. 22.05 kHz keeps the RFC's Δt ∈ [3, 25] frames at
// 70–580 ms, wide enough to pair note onsets; at 44.1 kHz the same window is 35–290 ms and sparse vocal loops stop
// pairing. Band 4 is therefore capped at Nyquist (11.025 kHz) instead of 12 kHz.
export const ANALYSIS_SR = 22050;
export const FRAME = 2048;
export const HOP = 512;

export const BANDS_HZ: readonly [number, number][] = [
  [30, 150], // sub / bass
  [150, 450], // low-mid
  [450, 1500], // mid / vocal core
  [1500, 4500], // presence / harmonics
  [4500, 12000], // air / transients
];
const PEAK_SIGMA = 1.5;
const SILENCE_RATIO = 0.01; // a peak 40 dB under the file's loudest bin is silence / dither, not a landmark
const DT_MIN = 3;
const DT_MAX = 25;
const MAX_PAIR_HZ = 1500;
const FANOUT = 6; // targets paired per anchor, keeps the hash count linear in landmarks
const MIN_ALIGNED = 6; // fewer aligned hashes than this is noise, not a match

export const FLAG_AT = 0.72; // melodic / vocal / harmonic stems
export const ADVISORY_AT = 0.75; // percussive stems: non-blocking advisory
export const NULL_PASS_DB = -18;

const HANN = Float32Array.from({ length: FRAME }, (_, n) => 0.5 * (1 - Math.cos((2 * Math.PI * n) / (FRAME - 1))));

/** x[n] = (1/C) Σ_c x_c[n] */
export function monoSum(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(Math.min(...channels.map((c) => c.length)));
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  return out;
}

/** In-place iterative radix-2 Cooley-Tukey FFT; length must be a power of two. */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** |X[k]| for k ∈ [0, N/2] per frame; bin k is k·fs/N Hz. */
export type Spectrogram = { frames: Float32Array[]; sampleRate: number; binHz: number };

export function stft(x: Float32Array, sampleRate = ANALYSIS_SR): Spectrogram {
  const frames: Float32Array[] = [];
  const re = new Float32Array(FRAME);
  const im = new Float32Array(FRAME);
  const count = Math.max(1, Math.floor((x.length - FRAME) / HOP) + 1);
  for (let m = 0; m < count; m++) {
    const at = m * HOP;
    for (let n = 0; n < FRAME; n++) re[n] = (x[at + n] ?? 0) * HANN[n];
    im.fill(0);
    fft(re, im);
    const mag = new Float32Array(FRAME / 2 + 1);
    for (let k = 0; k <= FRAME / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    frames.push(mag);
  }
  return { frames, sampleRate, binHz: sampleRate / FRAME };
}

export type Landmark = { t: number; hz: number };

/**
 * One landmark per (frame, band): the band's interior peak bin, when it clears μ_b + 1.5σ_b of that band's bins
 * in the same frame (a tonal peak, not a flat noise floor) and is not near-silent against the file's loudest bin.
 */
export function constellation(spec: Spectrogram): Landmark[] {
  const out: Landmark[] = [];
  const nyquistBin = FRAME / 2;
  let loudest = 0;
  for (const mag of spec.frames) for (const v of mag) loudest = Math.max(loudest, v);
  const floor = SILENCE_RATIO * loudest;
  for (const [lo, hi] of BANDS_HZ) {
    const kLo = Math.max(1, Math.ceil(lo / spec.binHz));
    const kHi = Math.min(nyquistBin, Math.floor(hi / spec.binHz));
    if (kLo > kHi) continue;
    const width = kHi - kLo + 1;
    const peakMag = new Float32Array(spec.frames.length);
    const peakBin = new Int32Array(spec.frames.length);
    const threshold = new Float32Array(spec.frames.length);
    spec.frames.forEach((mag, m) => {
      let sum = 0;
      let sq = 0;
      for (let k = kLo; k <= kHi; k++) {
        sum += mag[k];
        sq += mag[k] * mag[k];
        // Only true spectral peaks compete: a band's loudest bin may be the skirt of a partial just outside it.
        if (mag[k] > peakMag[m] && mag[k] >= mag[k - 1] && mag[k] > (mag[k + 1] ?? 0)) {
          peakMag[m] = mag[k];
          peakBin[m] = k;
        }
      }
      const mu = sum / width;
      threshold[m] = mu + PEAK_SIGMA * Math.sqrt(Math.max(0, sq / width - mu * mu));
    });
    let held = -1; // bin of the landmark this band emitted on the previous frame
    peakMag.forEach((v, m) => {
      const hit = v > threshold[m] && v > floor;
      // A sustained partial keeps only its onset: repeats would mint identical pitch-ambiguous (f, f, Δt) hashes.
      if (hit && Math.abs(peakBin[m] - held) > 1) {
        // Parabolic interpolation of the log-free peak: one bin is ~56 cents at 330 Hz, coarser than the quarter-tone
        // hash grid, so raw bins made transposed landmarks round to different hash fields and pitch shifts went unmatched.
        const mag = spec.frames[m];
        const [a, b, c] = [mag[peakBin[m] - 1], mag[peakBin[m]], mag[peakBin[m] + 1]];
        const d = a - 2 * b + c;
        const delta = d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
        out.push({ t: m, hz: (peakBin[m] + delta) * spec.binHz });
      }
      held = hit ? peakBin[m] : -1;
    });
  }
  return out.sort((a, b) => a.t - b.t || a.hz - b.hz);
}

// The hash's frequency fields hold a quarter-tone index instead of the raw FFT bin: a pitch shift of s
// semitones then moves every landmark by exactly 2s, so shifted samples can be re-hashed and matched.
const quarterTone = (hz: number) => Math.round(24 * Math.log2(hz / 27.5));

/** hash(f1, f2, Δt) = ((f1 & 0x3FF) << 20) | ((f2 & 0x3FF) << 10) | (Δt & 0x3FF) */
export const landmarkHash = (f1: number, f2: number, dt: number) => (((f1 & 0x3ff) << 20) | ((f2 & 0x3ff) << 10) | (dt & 0x3ff)) >>> 0;

export type HashedPair = { hash: number; t: number };

export function pairHashes(landmarks: Landmark[], shiftSemitones = 0): HashedPair[] {
  const ratio = 2 ** (shiftSemitones / 12);
  const pts = landmarks.map((l) => ({ t: l.t, hz: l.hz * ratio }));
  const out: HashedPair[] = [];
  for (let i = 0; i < pts.length; i++) {
    let paired = 0;
    for (let j = i + 1; j < pts.length && paired < FANOUT; j++) {
      const dt = pts[j].t - pts[i].t;
      if (dt > DT_MAX) break;
      if (dt < DT_MIN || Math.abs(pts[j].hz - pts[i].hz) >= MAX_PAIR_HZ) continue;
      out.push({ hash: landmarkHash(quarterTone(pts[i].hz), quarterTone(pts[j].hz), dt), t: pts[i].t });
      paired++;
    }
  }
  return out;
}

const indexHashes = (pairs: HashedPair[]) => {
  const index = new Map<number, number[]>();
  for (const p of pairs) {
    const list = index.get(p.hash);
    if (list) list.push(p.t);
    else index.set(p.hash, [p.t]);
  }
  return index;
};

export type Alignment = { offsetFrames: number; aligned: number; refHashes: number };

/** Histogram of δ = t_stem − t_ref over shared hashes; the peak bin (±1 frame) is the alignment. */
export function alignOffsets(stemIndex: Map<number, number[]>, refPairs: HashedPair[]): Alignment {
  const hist = new Map<number, number>();
  for (const { hash, t } of refPairs) {
    // Each reference hash votes once per offset, so a hash repeated in the stem cannot outvote real alignment.
    for (const d of new Set((stemIndex.get(hash) ?? []).map((ts) => ts - t))) hist.set(d, (hist.get(d) ?? 0) + 1);
  }
  let best = { offsetFrames: 0, aligned: 0, refHashes: refPairs.length };
  for (const [d, c] of hist) {
    const around = c + (hist.get(d - 1) ?? 0) + (hist.get(d + 1) ?? 0);
    if (around > best.aligned) best = { offsetFrames: d, aligned: around, refHashes: refPairs.length };
  }
  return best;
}

const CHROMA_LO = 65;
const CHROMA_HI = 4200;

/** L2-normalised 12-bin pitch-class profile of frames [from, to). p(k) = round(12·log2(f_k/440) + 69) mod 12. */
export function chroma(spec: Spectrogram, from = 0, to = spec.frames.length): Float32Array {
  const v = new Float32Array(12);
  const kLo = Math.ceil(CHROMA_LO / spec.binHz);
  const kHi = Math.min(FRAME / 2, Math.floor(CHROMA_HI / spec.binHz));
  for (let m = Math.max(0, from); m < Math.min(to, spec.frames.length); m++) {
    const mag = spec.frames[m];
    for (let k = kLo; k <= kHi; k++) {
      const p = (((Math.round(12 * Math.log2((k * spec.binHz) / 440) + 69) % 12) + 12) % 12);
      v[p] += mag[k] * mag[k];
    }
  }
  const norm = Math.hypot(...v) + 1e-12;
  return v.map((x) => x / norm);
}

/**
 * Pitch-invariant chroma similarity of a stem window against a reference:
 * S = max_s Σ_i ref_i · stem_{(i+s) mod 12}; the stem is the reference moved up by Δ semitones.
 */
export function chromaMatch(ref: Float32Array, stem: Float32Array) {
  let best = { similarity: 0, shift: 0 };
  for (let s = 0; s < 12; s++) {
    let dot = 0;
    for (let i = 0; i < 12; i++) dot += ref[i] * stem[(i + s) % 12];
    if (dot > best.similarity) best = { similarity: dot, shift: s };
  }
  return { similarity: best.similarity, semitones: best.shift <= 6 ? best.shift : best.shift - 12 };
}

const rms = (x: Float32Array, n = x.length) => {
  let s = 0;
  for (let i = 0; i < n; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, n));
};

/** NullResidual_dB = 20·log10( RMS(master − α·Σstems) / RMS(master) ), α = RMS(master)/RMS(Σstems). */
export function nullResidualDb(master: Float32Array, stems: Float32Array[]): number {
  const n = Math.min(master.length, ...stems.map((s) => s.length));
  const sum = new Float32Array(n);
  for (const s of stems) for (let i = 0; i < n; i++) sum[i] += s[i];
  const alpha = rms(master, n) / (rms(sum, n) + 1e-12);
  const residual = new Float32Array(n);
  for (let i = 0; i < n; i++) residual[i] = master[i] - alpha * sum[i];
  return 20 * Math.log10((rms(residual) + 1e-12) / (rms(master, n) + 1e-12));
}

export type StemKind = 'Drums' | 'Bass' | 'Vocals' | 'Synth';
export type Verdict = 'clear' | 'flag' | 'advisory';

export type Reference = {
  id: string;
  duration: number;
  pairsByShift: Map<number, HashedPair[]>; // hashes of the reference re-pitched by −6…+6 semitones
  chroma: Float32Array;
};

/** The spectrogram re-pitched by `ratio`: |X'[k]| = |X[k / ratio]|, linearly interpolated between bins. */
function scaleSpectrum(spec: Spectrogram, ratio: number): Spectrogram {
  const frames = spec.frames.map((mag) => {
    const out = new Float32Array(mag.length);
    for (let k = 0; k < mag.length; k++) {
      const src = k / ratio;
      const i = Math.floor(src);
      if (i + 1 < mag.length) out[k] = mag[i] + (mag[i + 1] - mag[i]) * (src - i);
    }
    return out;
  });
  return { ...spec, frames };
}

/**
 * Precomputes a reference's constellation hashes for every candidate pitch shift and its chroma. Each shift picks
 * its landmarks on the re-pitched spectrogram: a transposition moves partials across the fixed band edges, so
 * moving the unshifted landmarks would miss the peaks a transposed stem actually emits.
 */
export function prepareReference(id: string, samples: Float32Array, sampleRate = ANALYSIS_SR): Reference {
  const spec = stft(samples, sampleRate);
  const pairsByShift = new Map<number, HashedPair[]>();
  for (let s = -6; s <= 6; s++) pairsByShift.set(s, pairHashes(constellation(s === 0 ? spec : scaleSpectrum(spec, 2 ** (s / 12)))));
  return { id, duration: samples.length / sampleRate, pairsByShift, chroma: chroma(spec) };
}

export type StemMatch = {
  referenceId: string | null;
  constellation: number; // S_constellation ∈ [0, 1]
  chroma: number; // S_chroma ∈ [0, 1]
  total: number; // weighted S_total
  semitones: number;
  startSec: number | null;
  endSec: number | null;
  verdict: Verdict;
};

// shortcut: constellation score saturates at 35% of the reference's hashes aligned, calibrated on the bundled demo
// loops (a sample mixed under other parts keeps ~40–70% of its landmarks); re-calibrate against a real catalogue.
const CONSTELLATION_FULL = 0.35;

/** Melodic stems: S = 0.55·S_const + 0.45·S_chroma, flag ≥ 72%. Drums: same score, advisory ≥ 75%, never blocking. */
export function verdictFor(kind: StemKind, total: number): Verdict {
  if (kind === 'Drums') return total >= ADVISORY_AT ? 'advisory' : 'clear';
  return total >= FLAG_AT ? 'flag' : 'clear';
}

export function analyzeStem(kind: StemKind, samples: Float32Array, refs: Reference[], sampleRate = ANALYSIS_SR): StemMatch {
  const spec = stft(samples, sampleRate);
  // Δt is quantised to frames, so the same two notes land 21 or 22 frames apart depending on where the sample starts
  // against the STFT grid: the stem side is indexed at Δt ± 1 too (Δt is the hash's low field, 3…25, so ±1 stays in it).
  const index = indexHashes(pairHashes(constellation(spec)).flatMap((p) => [p, { hash: p.hash - 1, t: p.t }, { hash: p.hash + 1, t: p.t }]));
  const whole = chroma(spec);
  let best: StemMatch = { referenceId: null, constellation: 0, chroma: 0, total: 0, semitones: 0, startSec: null, endSec: null, verdict: 'clear' };
  for (const ref of refs) {
    let align: Alignment & { shift: number } = { offsetFrames: 0, aligned: 0, refHashes: 1, shift: 0 };
    for (const [shift, pairs] of ref.pairsByShift) {
      const a = alignOffsets(index, pairs);
      if (a.aligned > align.aligned) align = { ...a, shift };
    }
    const found = align.aligned >= MIN_ALIGNED;
    const sConst = found ? Math.min(1, align.aligned / Math.max(1, align.refHashes) / CONSTELLATION_FULL) : 0;
    const refFrames = Math.round((ref.duration * sampleRate) / HOP);
    const window = found ? chroma(spec, align.offsetFrames, align.offsetFrames + refFrames) : whole;
    const c = chromaMatch(ref.chroma, window);
    const total = 0.55 * sConst + 0.45 * c.similarity;
    if (total > best.total) {
      const start = found ? Math.max(0, (align.offsetFrames * HOP) / sampleRate) : null;
      best = {
        referenceId: ref.id,
        constellation: sConst,
        chroma: c.similarity,
        total,
        // Chroma cannot tell +6 from −6 (same rotation mod 12); an aligned constellation knows the signed shift.
        semitones: found ? align.shift : c.semitones,
        startSec: start,
        endSec: start === null ? null : Math.min(samples.length / sampleRate, start + ref.duration),
        verdict: verdictFor(kind, total),
      };
    }
  }
  return best;
}

/** Human Authorship & Clearance Score: −30 per unlicensed flag, −5 per advisory, −15 if stems do not null the master. */
export function clearanceScore(nullDb: number | null, stems: { verdict: Verdict; licensed: boolean }[]) {
  const flags = stems.filter((s) => s.verdict === 'flag' && !s.licensed).length;
  const advisories = stems.filter((s) => s.verdict === 'advisory').length;
  const nullPenalty = nullDb === null || nullDb > NULL_PASS_DB ? 15 : 0;
  return Math.max(0, Math.min(100, 100 - 30 * flags - 5 * advisories - nullPenalty));
}

export type FrameFeatures = { rmsDb: number; flux: number; zcr: number };

/**
 * Mean per-frame descriptors (Meyda-style): RMS in dBFS, spectral flux (L2 of the positive change of the
 * L1-normalised magnitude spectrum between frames) and zero-crossing rate (crossings per sample).
 */
export function frameFeatures(x: Float32Array, spec: Spectrogram = stft(x)): FrameFeatures {
  const count = spec.frames.length;
  let rmsSum = 0;
  let zcrSum = 0;
  for (let m = 0; m < count; m++) {
    const at = m * HOP;
    let sq = 0;
    let zc = 0;
    for (let n = 0; n < FRAME; n++) {
      const v = x[at + n] ?? 0;
      sq += v * v;
      if (n > 0 && (v >= 0) !== ((x[at + n - 1] ?? 0) >= 0)) zc++;
    }
    rmsSum += Math.sqrt(sq / FRAME);
    zcrSum += zc / (FRAME - 1);
  }
  let fluxSum = 0;
  let prev: Float32Array | null = null;
  for (const mag of spec.frames) {
    const total = mag.reduce((a, v) => a + v, 0) || 1;
    if (prev) {
      let d = 0;
      for (let k = 0; k < mag.length; k++) d += Math.max(0, mag[k] / total - prev[k]) ** 2;
      fluxSum += Math.sqrt(d);
    }
    prev = mag.map((v) => v / total);
  }
  return { rmsDb: 20 * Math.log10(rmsSum / count + 1e-12), flux: fluxSum / Math.max(1, count - 1), zcr: zcrSum / count };
}

/** Peak envelope for drawing: `cols` columns of max |x|. */
export function peaks(x: Float32Array, cols: number): number[] {
  const per = Math.max(1, Math.floor(x.length / cols));
  return Array.from({ length: cols }, (_, c) => {
    let p = 0;
    for (let i = c * per; i < Math.min(x.length, (c + 1) * per); i++) p = Math.max(p, Math.abs(x[i]));
    return p;
  });
}
