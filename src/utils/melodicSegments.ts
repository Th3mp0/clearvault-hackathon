import { ANALYSIS_SR, HOP, chroma, stft, type Spectrogram } from './sampleForensicsEngine.ts';

// Melodic-contour segment matching between two full mixes. A whole-song chroma profile scores ~95% for any two
// pop songs, so this compares the time-ordered sequence of z-scored chroma blocks instead: only parts whose
// harmony/melody moves the same way over several seconds score high.

export type SegmentMatch = { aStart: number; bStart: number; seconds: number; score: number; semitones: number };
export type SegmentReport = { top: SegmentMatch[]; median: number; p95: number; pairs: number };

const zscore = (v: Float32Array) => {
  const mean = v.reduce((s, x) => s + x, 0) / 12;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / 12) || 1;
  return v.map((x) => (x - mean) / sd);
};

/** One z-scored 12-bin chroma vector per block of `blockSec` seconds. */
export function chromaBlocks(spec: Spectrogram, blockSec: number): Float32Array[] {
  const n = Math.max(1, Math.round((blockSec * spec.sampleRate) / HOP));
  const out: Float32Array[] = [];
  for (let m = 0; m + n <= spec.frames.length; m += n) out.push(zscore(chroma(spec, m, m + n)));
  return out;
}

/**
 * S(i, j, s) = (1/L) Σ_l max(0, corr(A_{i+l}, rot_s(B_{j+l}))), L blocks per window, s ∈ 0…11 (key-shift invariant).
 * corr of two z-scored vectors = their dot product / 12. Returns the best non-overlapping window pairs and the
 * distribution over all pairs, so a "top" score can be read against the song pair's own noise floor.
 */
export function segmentMatches(a: Float32Array, b: Float32Array, { winSec = 8, hopSec = 2, blockSec = 0.5, keep = 3 } = {}): SegmentReport {
  const A = chromaBlocks(stft(a, ANALYSIS_SR), blockSec);
  const B = chromaBlocks(stft(b, ANALYSIS_SR), blockSec);
  const L = Math.round(winSec / blockSec);
  const step = Math.max(1, Math.round(hopSec / blockSec));
  const all: SegmentMatch[] = [];
  for (let i = 0; i + L <= A.length; i += step) {
    for (let j = 0; j + L <= B.length; j += step) {
      let best = { score: -1, s: 0 };
      for (let s = 0; s < 12; s++) {
        let sum = 0;
        for (let l = 0; l < L; l++) {
          const x = A[i + l];
          const y = B[j + l];
          let dot = 0;
          for (let k = 0; k < 12; k++) dot += x[k] * y[(k + s) % 12];
          sum += Math.max(0, dot / 12);
        }
        if (sum / L > best.score) best = { score: sum / L, s };
      }
      // B moved by s pitch classes matches A, so A sits s semitones above B (folded to −5…+6).
      all.push({ aStart: i * blockSec, bStart: j * blockSec, seconds: winSec, score: best.score, semitones: best.s > 6 ? best.s - 12 : best.s });
    }
  }
  const scores = all.map((m) => m.score).sort((x, y) => x - y);
  const q = (p: number) => scores[Math.min(scores.length - 1, Math.floor(p * scores.length))] ?? 0;
  const top: SegmentMatch[] = [];
  for (const m of [...all].sort((x, y) => y.score - x.score)) {
    if (top.length >= keep) break;
    if (top.every((t) => Math.abs(t.aStart - m.aStart) >= winSec && Math.abs(t.bStart - m.bStart) >= winSec)) top.push(m);
  }
  return { top, median: q(0.5), p95: q(0.95), pairs: all.length };
}
