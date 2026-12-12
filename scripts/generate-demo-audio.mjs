// Synthesizes the bundled demo audio (CC0, made here): 4 stems, an unmastered demo, a master and an "AI clone" sample.
// Run: node scripts/generate-demo-audio.mjs  → writes public/audio/{stems,demos,refs}/*.wav and a REAPER project.
// Existing files render first and stay byte-identical; the forensics scenario only appends.
import { mkdirSync, writeFileSync } from 'node:fs';

const SR = 22050;
const BPM = 120;
const BEAT = 60 / BPM;
const LEN = Math.round(SR * BEAT * 16); // 4 bars = 8 s
const ROOTS = [57, 53, 48, 55]; // A, F, C, G (MIDI) — one chord per bar
const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);

let seed = 0x7a3f19;
const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 31) - 1;

function render(fn) {
  const out = new Float32Array(LEN);
  for (let i = 0; i < LEN; i++) out[i] = fn(i / SR, i);
  return out;
}

const drums = render((t) => {
  const b = t / BEAT;
  const inBeat = (b % 1) * BEAT;
  const kick = Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-inBeat * 30)) * inBeat) * Math.exp(-inBeat * 9);
  const half = Math.floor(b) % 2 === 1 ? Math.exp(-inBeat * 18) * noise() * 0.6 : 0;
  const hat = ((b * 2) % 1) * (BEAT / 2);
  return kick * 0.9 + half + Math.exp(-hat * 90) * noise() * 0.18;
});

const bass = render((t) => {
  const bar = Math.floor(t / (BEAT * 4)) % 4;
  const f = midiHz(ROOTS[bar] - 24);
  const ph = (t * f) % 1;
  const env = Math.exp(-((t / (BEAT / 2)) % 1) * 2.5);
  return (Math.sin(2 * Math.PI * ph) * 0.7 + (ph * 2 - 1) * 0.2) * env * 0.8;
});

const MELODY = [69, 72, 76, 74, 72, 69, 67, 69, 65, 69, 72, 69, 67, 71, 74, 71];
const lead = render((t) => {
  const step = Math.floor(t / BEAT) % 16;
  const inStep = t % BEAT;
  const f = midiHz(MELODY[step] + 12);
  const sq = Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.25 + Math.sin(2 * Math.PI * f * t) * 0.35;
  return sq * Math.min(1, inStep * 40) * Math.exp(-inStep * 3) * 0.6;
});

const pad = render((t) => {
  const bar = Math.floor(t / (BEAT * 4)) % 4;
  const r = ROOTS[bar];
  const chord = [r, r + (bar === 0 ? 3 : 4), r + 7];
  return chord.reduce((s, m) => s + Math.sin(2 * Math.PI * midiHz(m) * t) + 0.3 * Math.sin(2 * Math.PI * midiHz(m) * 1.003 * t), 0) * 0.12;
});

const STEMS = { drums, bass, lead, pad };
const mix = render((_, i) => drums[i] + bass[i] + lead[i] + pad[i]);
const peak = mix.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
const demo = mix.map((v) => (v / peak) * 0.7);
const master = demo.map((v) => v * 1.3); // gain-only "master": still nulls against the stem sum

// A different, pad-and-drone sample whose filename trips the simulated AI detector.
const aiClone = render((t) => {
  const vib = Math.sin(2 * Math.PI * 5.5 * t) * 4;
  return (Math.sin(2 * Math.PI * (330 + vib) * t) * 0.35 + pad[Math.floor(t * SR) % LEN] * 1.4) * (0.6 + 0.4 * Math.sin(t * 0.8));
});

// "Glass Horizon": a 95 BPM cinematic brass swell (sawtooth stack through a slow-opening one-pole filter) over a timpani pulse.
const CUE_BEAT = 60 / 95;
const CUE_ROOTS = [50, 46, 53, 48]; // D, Bb, F, C
let lp = 0;
const cue = render((t) => {
  const bar = Math.floor(t / (CUE_BEAT * 4)) % 4;
  const inBar = (t % (CUE_BEAT * 4)) / (CUE_BEAT * 4);
  const r = CUE_ROOTS[bar];
  const brass = [r, r + 7, r + 12, r + 16].reduce((sum, m) => sum + (((t * midiHz(m)) % 1) * 2 - 1), 0) / 4;
  const a = 0.02 + 0.25 * inBar; // filter opens across each bar: the "swell"
  lp += a * (brass - lp);
  const inBeat = t % CUE_BEAT;
  const timp = Math.sin(2 * Math.PI * midiHz(r - 12) * inBeat) * Math.exp(-inBeat * 6);
  return lp * (0.25 + 0.5 * inBar) + timp * 0.5;
});
const cuePeak = cue.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  return buf;
}

const root = new URL('../public/audio/', import.meta.url);
mkdirSync(new URL('stems/', root), { recursive: true });
mkdirSync(new URL('demos/', root), { recursive: true });
for (const [name, data] of Object.entries(STEMS)) writeFileSync(new URL(`stems/night-drive_${name}.wav`, root), wav(data.map((v) => (v / peak) * 0.7)));
writeFileSync(new URL('demos/night-drive_demo.wav', root), wav(demo));
writeFileSync(new URL('demos/night-drive_master.wav', root), wav(master));
writeFileSync(new URL('demos/glass-hearts_ai_voice.wav', root), wav(aiClone));
writeFileSync(new URL('demos/glass-horizon_cue.wav', root), wav(cue.map((v) => (v / cuePeak) * 0.8)));
writeFileSync(
  new URL('demos/night-drive.rpp', root),
  `<REAPER_PROJECT 0.1 "7.22/win64" 1765000000\n  TEMPO ${BPM} 4 4\n${Object.keys(STEMS)
    .map((n) => `  <TRACK\n    NAME ${n}\n    <ITEM\n      <SOURCE WAVE\n        FILE "night-drive_${n}.wav"\n      >\n    >\n  >`)
    .join('\n')}\n>\n`,
);

// ---- Sample-forensics scenario --------------------------------------------------------------
// Reference library (public/audio/refs) + "Velvet Static": its Vocals stem reuses the Splice vocal
// loop pitched +2 semitones at 4.6 s (blocking flag), its Drums stem loops the generic 808 bar (advisory).
let fseed = 0x5eed01;
const fnoise = () => ((fseed = (fseed * 1103515245 + 12345) >>> 0) / 2 ** 31) - 1;
const renderN = (len, fn) => Float32Array.from({ length: len }, (_, i) => fn(i / SR, i));
const VLEN = SR * 12;
const voice = (notes, transpose) => (t) => {
  const step = Math.floor(t / 0.5) % notes.length;
  const inStep = t % 0.5;
  const f = midiHz(notes[step] + transpose);
  const env = Math.min(1, inStep * 30) * Math.min(1, (0.5 - inStep) * 30);
  return [1, 0.6, 0.45, 0.3, 0.2, 0.12].reduce((sum, a, h) => sum + a * Math.sin(2 * Math.PI * f * (h + 1) * t), 0) * env * 0.25;
};
const LOOP_NOTES = [64, 67, 69, 71, 69, 67, 64, 62];
const refVox = renderN(SR * 4, voice(LOOP_NOTES, 0));

const hatNoise = renderN(SR * 2, () => fnoise());
const kick808 = (t, t0) => (t < t0 ? 0 : Math.sin(2 * Math.PI * (45 + 60 * Math.exp(-(t - t0) * 25)) * (t - t0)) * Math.exp(-(t - t0) * 2.2));
const ref808 = renderN(SR * 2, (t, i) => 0.8 * (kick808(t, 0) + kick808(t, 1.25)) + Math.exp(-(t % 0.25) * 120) * hatNoise[i] * 0.3);

const GR_ARP = [62, 65, 69, 72, 69, 65, 62, 57];
const refGr204 = renderN(SR * 4, (t) => {
  const f = midiHz(GR_ARP[Math.floor(t / 0.25) % GR_ARP.length]);
  const inStep = t % 0.25;
  return Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.3 * Math.exp(-inStep * 8);
});

const SAMPLE_AT = 4.6;
const OWN_NOTES = [57, 60, 62, 60, 57, 55, 57, 52];
const ownVox = voice(OWN_NOTES, 0);
const lifted = voice(LOOP_NOTES, 2);
const vsVocals = renderN(VLEN, (t) => (t >= SAMPLE_AT && t < SAMPLE_AT + 4 ? lifted(t - SAMPLE_AT) : ownVox(t) * 0.8));
const clapNoise = renderN(SR, () => fnoise());
const vsDrums = renderN(VLEN, (t, i) => {
  const beat = t % 1;
  const clap = Math.floor(t * 2) % 2 === 1 ? Math.exp(-(t % 0.5) * 25) * clapNoise[i % SR] * 0.5 : 0;
  return ref808[i % (SR * 2)] + (beat >= 0.5 ? clap : 0);
});
const VS_ROOTS = [45, 41, 43, 40];
const vsBass = renderN(VLEN, (t) => {
  const f = midiHz(VS_ROOTS[Math.floor(t / 2) % 4] - 12);
  return Math.sin(2 * Math.PI * f * t) * 0.6 * Math.exp(-((t % 0.5) * 3));
});
const vsSynth = renderN(VLEN, (t) => {
  const r = VS_ROOTS[Math.floor(t / 2) % 4] + 12;
  return [r, r + 3, r + 7, r + 10].reduce((sum, m) => sum + Math.sin(2 * Math.PI * midiHz(m) * t), 0) * 0.08;
});
const VS = { drums: vsDrums, bass: vsBass, vocals: vsVocals, synth: vsSynth };
const vsMix = renderN(VLEN, (_, i) => vsDrums[i] + vsBass[i] + vsVocals[i] + vsSynth[i]);
const vsPeak = vsMix.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const norm = (x, peakOf) => x.map((v) => (v / peakOf) * 0.75);

mkdirSync(new URL('refs/', root), { recursive: true });
writeFileSync(new URL('refs/splice_midnight-noir-vox_loop04.wav', root), wav(norm(refVox, refVox.reduce((m, v) => Math.max(m, Math.abs(v)), 0))));
writeFileSync(new URL('refs/tracklib_generic-808_loop12.wav', root), wav(norm(ref808, ref808.reduce((m, v) => Math.max(m, Math.abs(v)), 0))));
writeFileSync(new URL('refs/global-records_vault_gr-204.wav', root), wav(norm(refGr204, 1)));
for (const [name, data] of Object.entries(VS)) writeFileSync(new URL(`stems/velvet-static_${name}.wav`, root), wav(norm(data, vsPeak)));
writeFileSync(new URL('demos/velvet-static_master.wav', root), wav(norm(vsMix, vsPeak)));
console.log('demo audio written to public/audio/');
