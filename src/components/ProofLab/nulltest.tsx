import type { NullTestLevel, NullTestResult, NullTestStemInfo, NullTestTarget, NullTestTargetResult, NullTestWindow } from "./interfaces";


const NT_SAMPLE_RATE = 22050;
const NT_MAX_LAG = 2048;
const NT_SEGMENT = NT_SAMPLE_RATE * 5;
const NT_WINDOW = NT_SAMPLE_RATE * 10;
const NT_STRONG_DB = 20;
const NT_PARTIAL_DB = 8;
const NT_SILENT_DB = -60;
const NT_DURATION_TOLERANCE_SEC = 1.5;

const levelFor = (depthDb: number): NullTestLevel =>
  depthDb >= NT_STRONG_DB ? 'strong' : depthDb >= NT_PARTIAL_DB ? 'partial' : 'fail';

const depthDbOf = (signal: number, residual: number): number =>
  residual <= signal * 1e-10 ? 100 : 10 * Math.log10(signal / residual);

const round1 = (n: number): number => Number(n.toFixed(1));

async function decodeMono(file: File): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, NT_SAMPLE_RATE);
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  const mono = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
  }
  return mono;
}

// Caută decalajul (în eșantioane) la care suma stem-urilor se potrivește cel mai bine cu ținta.
// Convenție: target[i + lag] corespunde lui sum[i].
function findLag(sum: Float32Array, target: Float32Array): number {
  const minLen = Math.min(sum.length, target.length);
  if (minLen < NT_SEGMENT + 2 * NT_MAX_LAG + 1) return 0;

  const start = Math.floor((minLen - NT_SEGMENT) / 2);
  const half = NT_SEGMENT >> 1;
  const margin = NT_MAX_LAG >> 1;

  const a = new Float32Array(half);
  for (let i = 0; i < half; i++) a[i] = (sum[start + 2 * i] + sum[start + 2 * i + 1]) / 2;

  const b = new Float32Array(half + 2 * margin);
  for (let i = 0; i < b.length; i++) {
    const p = start - NT_MAX_LAG + 2 * i;
    b[i] = (target[p] + target[p + 1]) / 2;
  }

  let bestD = 0;
  let bestDot = -Infinity;
  for (let d = -(margin - 1); d < margin; d++) {
    const off = margin + d;
    let dot = 0;
    for (let i = 0; i < half; i++) dot += a[i] * b[i + off];
    if (dot > bestDot) {
      bestDot = dot;
      bestD = d;
    }
  }

  let bestLag = bestD * 2;
  bestDot = -Infinity;
  for (let lag = bestD * 2 - 2; lag <= bestD * 2 + 2; lag++) {
    let dot = 0;
    for (let i = 0; i < NT_SEGMENT; i++) dot += sum[start + i] * target[start + i + lag];
    if (dot > bestDot) {
      bestDot = dot;
      bestLag = lag;
    }
  }
  return bestLag;
}

function measureTarget(
  label: 'original' | 'master',
  sum: Float32Array,
  target: Float32Array
): NullTestTargetResult {
  const lag = findLag(sum, target);
  const from = Math.max(0, -lag);
  const to = Math.min(sum.length, target.length - lag);

  let tt = 0;
  let ss = 0;
  let st = 0;
  for (let i = from; i < to; i++) {
    const s = sum[i];
    const t = target[i + lag];
    tt += t * t;
    ss += s * s;
    st += s * t;
  }

  if (to <= from || ss <= 0 || tt <= 0) {
    return { label, lagSamples: lag, gain: 0, correlation: 0, nullDepthDb: 0, level: 'fail', windows: [] };
  }

  const gain = st / ss;
  const nullDepthDb = depthDbOf(tt, Math.max(0, tt - gain * st));
  const correlation = st / Math.sqrt(ss * tt);

  const windows: NullTestWindow[] = [];
  for (let w = from; w < to; w += NT_WINDOW) {
    const end = Math.min(to, w + NT_WINDOW);
    let wt = 0;
    let wr = 0;
    for (let i = w; i < end; i++) {
      const t = target[i + lag];
      const r = t - gain * sum[i];
      wt += t * t;
      wr += r * r;
    }
    if (wt > 1e-9) {
      windows.push({
        startSec: round1((w - from) / NT_SAMPLE_RATE),
        endSec: round1((end - from) / NT_SAMPLE_RATE),
        depthDb: round1(depthDbOf(wt, wr)),
      });
    }
  }

  return {
    label,
    lagSamples: lag,
    gain: Number(gain.toFixed(4)),
    correlation: Number(correlation.toFixed(4)),
    nullDepthDb: round1(nullDepthDb),
    level: levelFor(nullDepthDb),
    windows,
  };
}

export async function runStemNullTest(
  stemFiles: File[],
  targets: NullTestTarget[]
): Promise<NullTestResult> {
  const base = {
    algorithm: 'clearvault-nulltest-v1' as const,
    sampleRateHz: NT_SAMPLE_RATE,
  };

  if (stemFiles.length === 0 || targets.length === 0) {
    return { ...base, stems: [], targets: [], verdict: 'inconclusive', note: 'Nu au fost furnizate stem-uri.' };
  }

  try {
    const decodedTargets: { label: 'original' | 'master'; data: Float32Array }[] = [];
    for (const t of targets) decodedTargets.push({ label: t.label, data: await decodeMono(t.file) });
    const referenceDurationSec = decodedTargets[0].data.length / NT_SAMPLE_RATE;

    let sum = new Float32Array(0);
    const stems: NullTestStemInfo[] = [];

    for (const file of stemFiles) {
      const data = await decodeMono(file);
      if (data.length > sum.length) {
        const grown = new Float32Array(data.length);
        grown.set(sum);
        sum = grown;
      }
      let energy = 0;
      for (let i = 0; i < data.length; i++) {
        sum[i] += data[i];
        energy += data[i] * data[i];
      }
      const rmsDb = 20 * Math.log10(Math.sqrt(energy / Math.max(1, data.length)) || 1e-9);
      const durationSec = data.length / NT_SAMPLE_RATE;
      stems.push({
        filename: file.name,
        durationSec: round1(durationSec),
        rmsDb: round1(rmsDb),
        isSilent: rmsDb < NT_SILENT_DB,
        durationMatchesTarget: Math.abs(durationSec - referenceDurationSec) <= NT_DURATION_TOLERANCE_SEC,
      });
    }

    const results = decodedTargets.map((t) => measureTarget(t.label, sum, t.data));
    const bestDepth = Math.max(...results.map((r) => r.nullDepthDb));

    return { ...base, stems, targets: results, verdict: levelFor(bestDepth), note: null };
  } catch (err) {
    return {
      ...base,
      stems: [],
      targets: [],
      verdict: 'inconclusive',
      note: err instanceof Error ? err.message : 'Decodarea unuia dintre fișiere a eșuat.',
    };
  }
}