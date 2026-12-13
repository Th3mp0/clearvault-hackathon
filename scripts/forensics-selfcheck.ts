// Assert-based check of the forensics engine on the bundled demo audio. Run: node scripts/forensics-selfcheck.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeStem, chromaMatch, fft, frameFeatures, nullResidualDb, prepareReference, type StemKind } from '../src/utils/sampleForensicsEngine.ts';
import { DEMO_LYRICS, LYRICS_REFERENCES, compareLyrics, cosineTf, jaccard, sharedSpans, shingles } from '../src/utils/lyricsSimilarity.ts';
import { lrclibLookup } from '../src/services/lyricsOsint.ts';
import { classifyVocals } from '../src/utils/vocalPresence.ts';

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
// Lyrics math: identical text scores 1, disjoint text 0; Night Drive's borrowed chorus is found in the vault reference.
const w = 'hold on to the night we were made of'.split(' ');
assert.equal(jaccard(shingles(w), shingles(w)), 1);
assert.ok(Math.abs(cosineTf(w, w) - 1) < 1e-9);
assert.equal(compareLyrics('zebra quartz violin', LYRICS_REFERENCES).score, 0);
const nd = compareLyrics(DEMO_LYRICS['sub-001'], LYRICS_REFERENCES);
assert.equal(nd.reference?.id, 'GR-L-204');
assert.equal(nd.lines.filter((l) => l.score === 1).length, 3, 'three chorus lines copied verbatim');
assert.ok(nd.lines[0].score < 0.5 && nd.lines[0].stanza === 1 && nd.lines[2].stanza === 2);
assert.equal(nd.tier, 'high');
// Tier A: original lyrics share no words with the catalogue, so cadence alone must not name a reference (was Static Bloom).
const orig = compareLyrics('Mama mea gătește sarmale duminica\nBunicul taie lemne lângă poartă\n\nCopiii aleargă prin grădina verde\nCâinele latră la poștașul nou', LYRICS_REFERENCES);
assert.equal(orig.tier, 'none');
assert.equal(orig.reference, null);
assert.equal(orig.score, 0);
assert.equal(orig.cadence, 0);
assert.ok(orig.lines.every((l) => l.refLine === null && l.score === 0), 'no aligned lines without a reference');
assert.equal(orig.verdict, 'CLEARED');
// Tier B: one shared phrase names the reference as partial, and only the shared words are marked.
const part = compareLyrics('Static in the radio, I am waiting for your call\nThe kitchen light is broken and the paint is on the wall\n\nMy brother sold his car and moved away from here\nNobody remembers what we did last year', LYRICS_REFERENCES);
assert.equal(part.tier, 'partial');
assert.equal(part.reference?.id, 'SPL-L-118');
assert.notEqual(part.verdict, 'FLAGGED');
const marked = sharedSpans(part.lines[0].line, part.reference?.text ?? '').filter((x) => x.hit).map((x) => x.text).join(' ');
assert.equal(marked, 'Static in the radio,');
assert.ok(part.lines.slice(1).every((l) => !sharedSpans(l.line, part.reference?.text ?? '').some((x) => x.hit)));
// LRCLIB: returned lyrics are aligned locally; an unrelated song is dropped, a broken endpoint is null (offline), never a throw.
const lrc = (rows: unknown) => async () => new Response(JSON.stringify(rows), { status: 200 });
const hit = await lrclibLookup(DEMO_LYRICS['sub-001'], 'A', 'B', lrc([{ id: 7, trackName: 'Neon Harbour', artistName: 'X', plainLyrics: LYRICS_REFERENCES[0].text }, { id: 8, trackName: 'Other', artistName: 'Y', plainLyrics: 'zebra quartz violin cello under green lamps' }]));
assert.deepEqual(hit?.map((m) => m.id), [7]);
assert.equal(await lrclibLookup('a b c d', '', 'T', async () => new Response('err', { status: 500 })), null);
console.log(`lyrics: Night Drive vs ${nd.reference?.id} containment ${(nd.containment * 100).toFixed(0)}%  jaccard ${(nd.jaccard * 100).toFixed(0)}%  cosine ${(nd.cosine * 100).toFixed(0)}%`);
console.log('forensics self-check passed');

// Vocal presence (Tool 2 gate), on 16 kHz synthetic signals: a sung line = voice-range pitch with vibrato
// and a 4 Hz syllable envelope; a synth note = steady pitch; silence and a -50 dBFS "stem" are empty.
const VSR = 16000;
const sig = (sec: number, fn: (t: number) => number) => Float32Array.from({ length: VSR * sec }, (_, i) => fn(i / VSR));
const sung = (gain: number) => {
  let ph = 0;
  return sig(6, (t) => {
    ph += (220 * 2 ** ((25 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200)) / VSR;
    const syl = Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 0.5; // 4 syllables per second
    return gain * syl * [1, 0.6, 0.4, 0.25].reduce((s, a, h) => s + a * Math.sin(2 * Math.PI * (h + 1) * ph), 0);
  });
};
assert.equal(classifyVocals(sung(0.2), false).verdict, 'VOCALS', 'sung line on the master');
assert.equal(classifyVocals(sung(0.2), true).verdict, 'VOCALS', 'sung line on a Vocals stem');
assert.equal(classifyVocals(sung(0.2 * 10 ** (-30 / 20)), true).verdict, 'NO_VOCALS', 'Vocals stem under -42 dBFS');
assert.equal(classifyVocals(sig(6, (t) => 0.3 * Math.sin(2 * Math.PI * 330 * t)), false).verdict, 'NO_VOCALS', 'continuous tone');
assert.equal(classifyVocals(sig(6, (t) => 0.3 * Math.sin(2 * Math.PI * 330 * t) * (t % 0.5 < 0.4 ? 1 : 0)), false).verdict, 'NO_VOCALS', 'gated synth note: modulated but pitch-steady');
assert.equal(classifyVocals(new Float32Array(VSR * 6), true).verdict, 'NO_VOCALS', 'silent stem');
console.log('vocal presence: sung VOCALS, tone/synth/silence/quiet stem NO_VOCALS');
