// Lyrics OSINT: public lyrics.ovh endpoints (CORS-open, no key) plus exact-phrase search dorks for the lyric sites
// that have no open API (Genius, Musixmatch, versuri.ro). Every request has an AbortController timeout and every
// failure resolves to an 'offline' status, so a slow or blocked network can never throw into the UI.
import { compareLyrics, normalizeWords, type LyricsReference } from '../utils/lyricsSimilarity.ts';

export const OSINT_TIMEOUT_MS = 3500;
type Fetch = typeof fetch;

export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = OSINT_TIMEOUT_MS, fetchImpl: Fetch = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export type OsintDork = { site: string; url: string };
export type OsintCandidate = { title: string; artist: string; url: string; confidence: number };
export type LrclibMatch = { id: number; title: string; artist: string; url: string; score: number; stanza: number | null };
export type OsintReport = {
  status: 'online' | 'offline';
  ms: number;
  candidates: OsintCandidate[];
  dorks: OsintDork[];
  lyricsMatch: number | null;
  lrclib: LrclibMatch[] | null; // null = LRCLIB unreachable
};

/** The most distinctive line (most words) is the exact phrase searched for. */
export function hookPhrase(text: string) {
  return (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .reduce((a, b) => (b.split(/\s+/).length > a.split(/\s+/).length ? b : a), '');
}

export function osintDorks(text: string, artist = '', title = ''): OsintDork[] {
  const phrase = hookPhrase(text);
  const q = (s: string) => `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  const subject = phrase ? `"${phrase}"` : `"${title}" "${artist}"`.trim();
  if (subject === '""' || subject === '"" ""') return [];
  return [
    ...['genius.com', 'musixmatch.com', 'versuri.ro'].map((site) => ({ site, url: q(`site:${site} ${subject}`) })),
    { site: 'web', url: q(`${subject} lyrics OR versuri`) },
  ];
}

/**
 * LRCLIB's search matches title, artist and album, not lyric text: so the queries are the track's own title/artist
 * and its most repeated lines (a chorus usually carries the title). Every lyric it returns is aligned locally and
 * kept only when the engine finds real word overlap.
 */
export function lrclibQueries(text: string, artist = '', title = '') {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const count = new Map<string, number>();
  for (const l of lines) count.set(l, (count.get(l) ?? 0) + 1);
  const hooks = [...count].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).map(([l]) => l);
  return [...new Set([`${title} ${artist}`.trim(), ...hooks.slice(0, 2)])].filter(Boolean).slice(0, 3);
}

type LrclibRow = { id: number; trackName?: string; artistName?: string; plainLyrics?: string | null };
export async function lrclibLookup(text: string, artist = '', title = '', fetchImpl: Fetch = fetch): Promise<LrclibMatch[] | null> {
  try {
    const lists = await Promise.all(
      lrclibQueries(text, artist, title).map(async (q) => {
        const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {}, OSINT_TIMEOUT_MS, fetchImpl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as unknown;
        return (Array.isArray(body) ? body : []).slice(0, 10) as LrclibRow[];
      }),
    );
    const seen = new Set<number>();
    const out: LrclibMatch[] = [];
    for (const row of lists.flat()) {
      if (typeof row?.id !== 'number' || seen.has(row.id) || !row.plainLyrics) continue;
      seen.add(row.id);
      const r = compareLyrics(text, [{ id: `LRCLIB-${row.id}`, title: row.trackName ?? '', author: row.artistName ?? '', text: row.plainLyrics }]);
      if (r.reference) out.push({ id: row.id, title: row.trackName ?? '', artist: row.artistName ?? '', url: `https://lrclib.net/api/get/${row.id}`, score: r.score, stanza: r.matchedStanza });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 5);
  } catch {
    return null;
  }
}

const sameWords = (a: string, b: string) => {
  const [x, y] = [new Set(normalizeWords(a)), new Set(normalizeWords(b))];
  const inter = [...x].filter((w) => y.has(w)).length;
  return x.size + y.size ? (2 * inter) / (x.size + y.size) : 0;
};

/**
 * Candidates from lyrics.ovh's catalogue search (title/artist Dice similarity as confidence). With `fetchLyrics`,
 * the top candidate's lyrics are fetched and aligned against the submitted text.
 */
export async function osintLookup(
  { text, artist = '', title = '', fetchLyrics = false }: { text: string; artist?: string; title?: string; fetchLyrics?: boolean },
  fetchImpl: Fetch = fetch,
): Promise<OsintReport> {
  const t0 = Date.now();
  const dorks = osintDorks(text, artist, title);
  const term = `${title} ${artist}`.trim() || hookPhrase(text);
  const lrclib = lrclibLookup(text, artist, title, fetchImpl);
  if (!term) return { status: 'offline', ms: 0, candidates: [], dorks, lyricsMatch: null, lrclib: await lrclib };
  try {
    const res = await fetchWithTimeout(`https://api.lyrics.ovh/suggest/${encodeURIComponent(term)}`, {}, OSINT_TIMEOUT_MS, fetchImpl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { data?: { title?: string; link?: string; artist?: { name?: string } }[] };
    const candidates = (Array.isArray(body.data) ? body.data : [])
      .slice(0, 5)
      .map((d) => ({ title: d.title ?? '', artist: d.artist?.name ?? '', url: d.link ?? '', confidence: sameWords(`${d.title ?? ''} ${d.artist?.name ?? ''}`, term) }))
      .filter((c) => c.title && /^https?:\/\//.test(c.url));
    let lyricsMatch: number | null = null;
    const top = candidates[0];
    if (fetchLyrics && top) {
      const lr = await fetchWithTimeout(`https://api.lyrics.ovh/v1/${encodeURIComponent(top.artist)}/${encodeURIComponent(top.title)}`, {}, OSINT_TIMEOUT_MS, fetchImpl);
      const lyrics = lr.ok ? ((await lr.json()) as { lyrics?: string }).lyrics : undefined;
      if (lyrics) {
        const ref: LyricsReference = { id: 'lyrics.ovh', title: top.title, author: top.artist, text: lyrics };
        lyricsMatch = compareLyrics(text, [ref]).score;
      }
    }
    return { status: 'online', ms: Date.now() - t0, candidates, dorks, lyricsMatch, lrclib: await lrclib };
  } catch {
    return { status: 'offline', ms: Date.now() - t0, candidates: [], dorks, lyricsMatch: null, lrclib: await lrclib };
  }
}
