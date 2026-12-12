// Synthesizes the bundled demo audio (CC0, made here): 4 stems, an unmastered demo, a master and an "AI clone" sample.
// Run: node scripts/generate-demo-audio.mjs  → writes public/audio/{stems,demos}/*.wav and a REAPER project.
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
writeFileSync(
  new URL('demos/night-drive.rpp', root),
  `<REAPER_PROJECT 0.1 "7.22/win64" 1765000000\n  TEMPO ${BPM} 4 4\n${Object.keys(STEMS)
    .map((n) => `  <TRACK\n    NAME ${n}\n    <ITEM\n      <SOURCE WAVE\n        FILE "night-drive_${n}.wav"\n      >\n    >\n  >`)
    .join('\n')}\n>\n`,
);
console.log('demo audio written to public/audio/');
