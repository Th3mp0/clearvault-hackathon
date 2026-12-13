import type { AudioFingerprint, FingerprintComparison, ProvenanceBundleInput, TimestampAttestation } from "./interfaces";

const FP_SAMPLE_RATE = 11025;
const FP_FRAME_SIZE = 4096;
const FP_HOP = 1024;
const FP_BANDS = 33;
const FP_MATCH_MAX_BER = 0.35;
const SIGNING_KEY_STORAGE = 'clearvault_signing_key_v1';
const CHAIN_STORAGE = 'clearvault_proof_chain_v1';

const toHex = (buf: ArrayBuffer): string =>
    Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

export const toBase64 = (buf: ArrayBuffer): string => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
};

export const fromBase64 = (b64: string): Uint8Array =>
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export const sha256Text = async (text: string): Promise<string> =>
    toHex(await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function createFft(size: number) {
    const levels = Math.log2(size);
    const cosT = new Float64Array(size / 2);
    const sinT = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
        cosT[i] = Math.cos((2 * Math.PI * i) / size);
        sinT[i] = Math.sin((2 * Math.PI * i) / size);
    }
    const rev = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
        let r = 0;
        for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
        rev[i] = r;
    }
    return (re: Float64Array, im: Float64Array) => {
        for (let i = 0; i < size; i++) {
            const j = rev[i];
            if (j > i) {
                const tr = re[i]; re[i] = re[j]; re[j] = tr;
                const ti = im[i]; im[i] = im[j]; im[j] = ti;
            }
        }
        for (let len = 2; len <= size; len <<= 1) {
            const half = len >> 1;
            const step = size / len;
            for (let i = 0; i < size; i += len) {
                for (let j = 0, k = 0; j < half; j++, k += step) {
                    const a = i + j;
                    const b = a + half;
                    const tr = re[b] * cosT[k] + im[b] * sinT[k];
                    const ti = im[b] * cosT[k] - re[b] * sinT[k];
                    re[b] = re[a] - tr; im[b] = im[a] - ti;
                    re[a] += tr; im[a] += ti;
                }
            }
        }
    };
}

async function decodeToMono(file: File): Promise<Float32Array> {
    const ctx = new OfflineAudioContext(1, 1, FP_SAMPLE_RATE);
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(decoded.length);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
        const data = decoded.getChannelData(c);
        for (let i = 0; i < data.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
    }
    return mono;
}

export async function computeAudioFingerprint(file: File): Promise<AudioFingerprint> {
    const samples = await decodeToMono(file);
    const fft = createFft(FP_FRAME_SIZE);
    const hann = new Float64Array(FP_FRAME_SIZE);
    for (let i = 0; i < FP_FRAME_SIZE; i++) {
        hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FP_FRAME_SIZE - 1));
    }
    const binHz = FP_SAMPLE_RATE / FP_FRAME_SIZE;
    const edges: number[] = [];
    for (let i = 0; i <= FP_BANDS; i++) {
        edges.push(Math.round((300 * Math.pow(2000 / 300, i / FP_BANDS)) / binHz));
    }

    const re = new Float64Array(FP_FRAME_SIZE);
    const im = new Float64Array(FP_FRAME_SIZE);
    const frames: number[] = [];
    let prevDiff: Float64Array | null = null;

    for (let start = 0; start + FP_FRAME_SIZE <= samples.length; start += FP_HOP) {
        for (let i = 0; i < FP_FRAME_SIZE; i++) {
            re[i] = samples[start + i] * hann[i];
            im[i] = 0;
        }
        fft(re, im);
        const energy = new Float64Array(FP_BANDS);
        for (let b = 0; b < FP_BANDS; b++) {
            for (let k = edges[b]; k < Math.max(edges[b + 1], edges[b] + 1); k++) {
                energy[b] += re[k] * re[k] + im[k] * im[k];
            }
        }
        const diff = new Float64Array(FP_BANDS - 1);
        for (let b = 0; b < FP_BANDS - 1; b++) diff[b] = energy[b] - energy[b + 1];
        if (prevDiff) {
            let word = 0;
            for (let b = 0; b < FP_BANDS - 1; b++) {
                if (diff[b] - prevDiff[b] > 0) word |= 1 << b;
            }
            frames.push(word >>> 0);
        }
        prevDiff = diff;
    }

    const frameArray = Uint32Array.from(frames);
    return {
        algorithm: 'clearvault-fp-v1',
        sampleRate: FP_SAMPLE_RATE,
        durationSec: samples.length / FP_SAMPLE_RATE,
        frames: frameArray,
        digest: toHex(await window.crypto.subtle.digest('SHA-256', frameArray.buffer as ArrayBuffer)),
    };
}

const popcount = (n: number): number => {
    let v = n - ((n >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export function compareFingerprints(
    a: AudioFingerprint,
    b: AudioFingerprint,
    maxOffsetFrames = 40
): FingerprintComparison {
    let best: FingerprintComparison = {
        bitErrorRate: 1, offsetFrames: 0, comparedFrames: 0, isSameRecording: false,
    };
    for (let off = -maxOffsetFrames; off <= maxOffsetFrames; off++) {
        const from = Math.max(0, -off);
        const to = Math.min(a.frames.length, b.frames.length - off);
        const count = to - from;
        if (count < 50) continue;
        let errors = 0;
        for (let i = from; i < to; i++) errors += popcount((a.frames[i] ^ b.frames[i + off]) >>> 0);
        const ber = errors / (count * 32);
        if (ber < best.bitErrorRate) {
            best = { bitErrorRate: ber, offsetFrames: off, comparedFrames: count, isSameRecording: ber < FP_MATCH_MAX_BER };
        }
    }
    return best;
}

export const fingerprintForManifest = (fp: AudioFingerprint) => ({
    algorithm: fp.algorithm,
    sample_rate_hz: fp.sampleRate,
    duration_sec: Number(fp.durationSec.toFixed(2)),
    frame_count: fp.frames.length,
    digest_sha256: fp.digest,
    frames_base64: toBase64(fp.frames.buffer as ArrayBuffer),
});

async function getSigningKeyPair(): Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }> {
    const algo = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    try {
        const stored = window.localStorage.getItem(SIGNING_KEY_STORAGE);
        if (stored) {
            const { privateJwk, publicJwk } = JSON.parse(stored) as { privateJwk: JsonWebKey; publicJwk: JsonWebKey };
            const privateKey = await window.crypto.subtle.importKey('jwk', privateJwk, algo, false, ['sign']);
            return { privateKey, publicJwk };
        }
    } catch {
        // Corrupt key or blocked storage: removeItem can throw too (SecurityError), so it is guarded as well.
        try {
            window.localStorage.removeItem(SIGNING_KEY_STORAGE);
        } catch {
            /* in-memory key below */
        }
    }
    const pair = await window.crypto.subtle.generateKey(algo, true, ['sign', 'verify']);
    const privateJwk = await window.crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicJwk = await window.crypto.subtle.exportKey('jwk', pair.publicKey);
    try {
        window.localStorage.setItem(SIGNING_KEY_STORAGE, JSON.stringify({ privateJwk, publicJwk }));
    } catch {
        // Fără persistență cheia rămâne valabilă doar pentru sesiunea curentă.
    }
    return { privateKey: pair.privateKey, publicJwk };
}

async function fetchServerTime(): Promise<string | null> {
    try {
        const res = await fetch(window.location.origin, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(3500) });
        const header = res.headers.get('Date');
        return header ? new Date(header).toISOString() : null;
    } catch {
        return null;
    }
}



const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const API_TOKEN = import.meta.env.VITE_API_TOKEN ?? '';

async function requestTsaToken(sha256Hex: string): Promise<{
    tsaUrl: string;
    tokenBase64: string;
    certifiedTime: string;
} | null> {
    try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (API_TOKEN) headers['x-api-key'] = API_TOKEN;

        const res = await fetch(`${API_BASE}/api/timestamp`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ sha256Hex }),
            signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return null;
        return (await res.json()) as { tsaUrl: string; tokenBase64: string; certifiedTime: string };
    } catch {
        return null;
    }
}

export async function createTimestampAttestation(bundle: ProvenanceBundleInput): Promise<TimestampAttestation> {
    const bundleDigest = await sha256Text(stableStringify(bundle));
    let previousEntryDigest: string | null = null;
    try {
        previousEntryDigest = window.localStorage.getItem(CHAIN_STORAGE);
    } catch {
        previousEntryDigest = null;
    }

    const clientTime = new Date().toISOString();
    const serverTime = await fetchServerTime();
    const entryDigest = await sha256Text(
        stableStringify({ bundleDigest, clientTime, serverTime, previousEntryDigest }),
    );

    const { privateKey, publicJwk } = await getSigningKeyPair();
    const signature = toBase64(
        await window.crypto.subtle.sign(
            { name: 'ECDSA', hash: 'SHA-256' },
            privateKey,
            new TextEncoder().encode(entryDigest),
        ),
    );

    // Trimitem entryDigest (64 hex chars) către backend pentru semnătură RFC 3161 TSA
    const tsa = await requestTsaToken(entryDigest);

    try {
        window.localStorage.setItem(CHAIN_STORAGE, entryDigest);
    } catch {
        // Lanțul rămâne valid pentru atestarea curentă chiar dacă nu se poate persista.
    }

    return {
        scheme: 'clearvault-signed-chain-v1',
        trustLevel: tsa ? 'rfc3161_tsa' : 'self_attested',
        bundleDigest,
        clientTime,
        serverTime: tsa?.certifiedTime ?? serverTime,
        previousEntryDigest,
        entryDigest,
        signature,
        publicKeyJwk: publicJwk,
        ...(tsa && {
            tsaAuthority: tsa.tsaUrl,
            tsaTokenBase64: tsa.tokenBase64,
            tsaCertifiedTime: tsa.certifiedTime,
        }),
    };
}

export async function verifyTimestampAttestation(att: TimestampAttestation): Promise<boolean> {
    const expectedDigest = await sha256Text(
        stableStringify({
            bundleDigest: att.bundleDigest,
            clientTime: att.clientTime,
            serverTime: att.serverTime,
            previousEntryDigest: att.previousEntryDigest,
        })
    );
    if (expectedDigest !== att.entryDigest) return false;
    const publicKey = await window.crypto.subtle.importKey(
        'jwk', att.publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    return window.crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        publicKey,
        new Uint8Array(fromBase64(att.signature)).buffer,
        new TextEncoder().encode(att.entryDigest)
    );
}