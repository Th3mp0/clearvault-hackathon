// Assert-based check of the forensics engine on the bundled demo audio. Run: node scripts/forensics-selfcheck.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeStem, chromaMatch, fft, frameFeatures, nullResidualDb, prepareReference, type StemKind } from '../src/utils/sampleForensicsEngine.ts';

const A = new URL('../public/audio/', import.meta.url);
// 16-bit PCM mono WAV at 22.05 kHz, as written by generate-demo-audio.mjs.
function wav(path: string) {
  const b = readFileSync(new URL(path, A));
  assert.equal(b.readUInt32LE(24), 22050, `${path}: sample rate`);
  const n = b.readUInt32LE(40) / 2;
  return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(44 + i * 2) / 32768);
}

// FFT: a pure tone at bin 64 peaks at bin 64.
const re = Float32Array.from({ length: 2048 }, (_, n) => Math.cos((2 * Math.PI * 64 * n) / 2048));
const im = new Float32Array(2048);
fft(re, im);
assert.equal(Math.round(Math.hypot(re[64], im[64])), 1024);
// Chroma rotation: a profile moved up 2 pitch classes reads as +2 semitones.
const c = Float32Array.from({ length: 12 }, (_, i) => [1, 0, 0.5, 0, 0.8, 0, 0, 0.6, 0, 0.2, 0, 0][i]);
const up2 = Float32Array.from({ length: 12 }, (_, i) => c[(i + 10) % 12]);
assert.equal(chromaMatch(c, up2).semitones, 2);
// Descriptors: a full-scale 1 kHz sine at 22.05 kHz has RMS ≈ −3 dBFS and ZCR ≈ 2·1000/22050; flux ≈ 0 when steady.
const sine = Float32Array.from({ length: 22050 }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / 22050));
const feat = frameFeatures(sine);
assert.ok(Math.abs(feat.rmsDb + 3.01) < 0.1, `rms ${feat.rmsDb}`);
assert.ok(Math.abs(feat.zcr - 2000 / 22050) < 0.002, `zcr ${feat.zcr}`);
assert.ok(feat.flux < 0.01, `flux ${feat.flux}`);

const refs = [
  prepareReference('SPL-94821', wav('refs/splice_midnight-noir-vox_loop04.wav')),
  prepareReference('TL-808-12', wav('refs/tracklib_generic-808_loop12.wav')),
  prepareReference('GR-204', wav('refs/global-records_vault_gr-204.wav')),
];
const KINDS: [StemKind, string][] = [['Drums', 'drums'], ['Bass', 'bass'], ['Vocals', 'vocals'], ['Synth', 'synth']];
const ND_FILES: Record<StemKind, string> = { Drums: 'drums', Bass: 'bass', Vocals: 'lead', Synth: 'pad' };

for (const [song, master, file] of [
  ['velvet-static', 'demos/velvet-static_master.wav', (k: string) => `stems/velvet-static_${k}.wav`],
  ['night-drive', 'demos/night-drive_master.wav', (_k: string, kind: StemKind) => `stems/night-drive_${ND_FILES[kind]}.wav`],
] as const) {
  const stems = KINDS.map(([kind, k]) => [kind, wav(file(k, kind))] as const);
  const nullDb = nullResidualDb(wav(master), stems.map(([, s]) => s));
  console.log(`${song}: null residual ${nullDb.toFixed(1)} dB`);
  assert.ok(nullDb < -18, `${song} stems must null the master`);
  const res = Object.fromEntries(stems.map(([kind, s]) => [kind, analyzeStem(kind, s, refs)]));
  for (const [kind, m] of Object.entries(res))
    console.log(`  ${kind.padEnd(6)} ${m.verdict.padEnd(8)} total ${(m.total * 100).toFixed(0)}%  const ${(m.constellation * 100).toFixed(0)}%  chroma ${(m.chroma * 100).toFixed(0)}%  ${m.semitones >= 0 ? '+' : ''}${m.semitones} st  ${m.referenceId}  ${m.startSec?.toFixed(1) ?? '—'}–${m.endSec?.toFixed(1) ?? '—'} s`);
  if (song === 'velvet-static') {
    assert.equal(res.Vocals.verdict, 'flag');
    assert.equal(res.Vocals.referenceId, 'SPL-94821');
    assert.equal(res.Vocals.semitones, 2);
    assert.ok(Math.abs((res.Vocals.startSec ?? 0) - 4.6) < 0.1, 'vocal sample starts at 4.6 s');
    assert.equal(res.Drums.verdict, 'advisory');
    assert.equal(res.Bass.verdict, 'clear');
    assert.equal(res.Synth.verdict, 'clear');
  } else {
    for (const m of Object.values(res)) assert.equal(m.verdict, 'clear');
  }
}
console.log('forensics self-check passed');
