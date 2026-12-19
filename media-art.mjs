// Cover art lookup for the Harbor now-playing widget.
//
// The browser never requests remote images. When a track changes, the local
// server searches YouTube Music (with an iTunes Search fallback), downloads the
// square cover artwork and returns it inline as a data: URL. Results are cached
// in memory so repeat polls and repeated tracks do not hit the network again.

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MISS_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 7000;
const MAX_ART_BYTES = 2_000_000;
const MAX_CACHE_ENTRIES = 200;
const IMAGE_TYPES = /^image\/(?:jpeg|jpg|png|webp|gif|avif)$/i;
const YOUTUBE_SEARCH_URL = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const YOUTUBE_CLIENT_VERSION = '1.20250101.01.00';

export function cleanLookupText(value, max = 200) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text.length > max ? text.slice(0, max) : text;
}

export function normalizeLookupText(value) {
  return cleanLookupText(value, 260)
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function upgradeYouTubeThumbnail(url) {
  const clean = typeof url === 'string' ? url.trim() : '';
  if (!/^https:\/\//i.test(clean)) return '';
  // YouTube Music song thumbnails end in a size preset such as
  // "=w120-h120-l90-rj"; request a 400px square for the widget instead.
  if (/=w\d+-h\d+[^/]*$/i.test(clean)) return clean.replace(/=w\d+-h\d+[^/]*$/i, '=w400-h400-l90-rj');
  return clean;
}

export function upgradeITunesArtwork(url) {
  const clean = typeof url === 'string' ? url.trim() : '';
  if (!/^https:\/\//i.test(clean)) return '';
  if (/\/\d+x\d+bb\.(?:jpg|jpeg|png)$/i.test(clean)) return clean.replace(/\/\d+x\d+bb\.(?:jpg|jpeg|png)$/i, '/400x400bb.jpg');
  return clean;
}

function columnText(column) {
  const runs = column && column.musicResponsiveListItemFlexColumnRenderer
    && column.musicResponsiveListItemFlexColumnRenderer.text
    && column.musicResponsiveListItemFlexColumnRenderer.text.runs;
  if (!Array.isArray(runs)) return '';
  return runs.map((run) => (run && typeof run.text === 'string' ? run.text : '')).join('');
}

function columnKind(column) {
  const runs = column && column.musicResponsiveListItemFlexColumnRenderer
    && column.musicResponsiveListItemFlexColumnRenderer.text
    && column.musicResponsiveListItemFlexColumnRenderer.text.runs;
  return Array.isArray(runs) && runs[0] && typeof runs[0].text === 'string' ? runs[0].text : '';
}

export function findYouTubeMusicArtwork(data, title, artist) {
  const wantedTitle = normalizeLookupText(title);
  if (!wantedTitle || !data || typeof data !== 'object') return '';
  const wantedArtist = normalizeLookupText(artist);
  const artistParts = wantedArtist.split(' ').filter((part) => part.length >= 2);
  let best = { score: 0, url: '' };
  const stack = [data];
  let visited = 0;
  while (stack.length && visited < 30000) {
    visited += 1;
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const renderer = node.musicResponsiveListItemRenderer;
    if (renderer && typeof renderer === 'object') {
      const columns = Array.isArray(renderer.flexColumns) ? renderer.flexColumns : [];
      const resultTitle = normalizeLookupText(columnText(columns[0]));
      const kind = normalizeLookupText(columnKind(columns[1]));
      let score = 0;
      if (resultTitle === wantedTitle) score = 6;
      else if (wantedTitle.length >= 4 && resultTitle.startsWith(wantedTitle + ' ')) score = 3;
      if (score > 0 && (kind === 'song' || kind === 'video' || kind === 'single' || kind === 'album' || kind === 'ep')) {
        // Album and single cards carry the same square cover as the song row and
        // are often the only result for a new or unreleased track.
        if (kind === 'song') score += 3;
        else if (kind === 'single' || kind === 'album' || kind === 'ep') score += 2;
        const subtitle = normalizeLookupText(columnText(columns[1]));
        let artistMatched = !wantedArtist;
        if (wantedArtist) {
          if (subtitle.includes(wantedArtist)) {
            score += 4;
            artistMatched = true;
          } else if (artistParts.length && artistParts.every((part) => subtitle.includes(part))) {
            score += 2;
            artistMatched = true;
          }
        }
        const thumbnails = renderer.thumbnail
          && renderer.thumbnail.musicThumbnailRenderer
          && renderer.thumbnail.musicThumbnailRenderer.thumbnail
          && renderer.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
        const url = Array.isArray(thumbnails) && thumbnails.length
          ? upgradeYouTubeThumbnail(thumbnails[thumbnails.length - 1] && thumbnails[thumbnails.length - 1].url)
          : '';
        if (artistMatched && score >= 9 && url && score > best.score) best = { score, url };
      }
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return best.url;
}

export function findITunesArtwork(data, title, artist) {
  const wantedTitle = normalizeLookupText(title);
  if (!wantedTitle || !data || typeof data !== 'object') return '';
  const wantedArtist = normalizeLookupText(artist);
  const results = Array.isArray(data.results) ? data.results : [];
  let best = { score: 0, url: '' };
  for (const result of results) {
    if (!result || typeof result !== 'object') continue;
    if (normalizeLookupText(result.trackName) !== wantedTitle) continue;
    let score = 6;
    if (wantedArtist) {
      const resultArtist = normalizeLookupText(result.artistName);
      const matched = Boolean(resultArtist && (resultArtist === wantedArtist || resultArtist.includes(wantedArtist) || wantedArtist.includes(resultArtist)));
      if (!matched) continue;
      score += 4;
    }
    const url = upgradeITunesArtwork(result.artworkUrl100 || result.artworkUrl60 || result.artworkUrl30);
    if (url && score > best.score) best = { score, url };
  }
  return best.url;
}

function cleanContentType(value) {
  const type = typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : '';
  return IMAGE_TYPES.test(type) ? type : '';
}

async function fetchImageDataUrl(url, fetchImpl, timeoutMs) {
  if (!url || !/^https:\/\//i.test(url)) return '';
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*;q=0.5' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return '';
  }
  if (!response || !response.ok) return '';
  const headers = response.headers;
  const mime = cleanContentType(headers && typeof headers.get === 'function' ? headers.get('content-type') : '');
  if (!mime) return '';
  const declared = Number(headers && typeof headers.get === 'function' ? headers.get('content-length') : 0);
  if (Number.isFinite(declared) && declared > MAX_ART_BYTES) return '';
  let buffer;
  try {
    buffer = Buffer.from(await response.arrayBuffer());
  } catch {
    return '';
  }
  if (!buffer.length || buffer.length > MAX_ART_BYTES) return '';
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

async function searchYouTubeMusic(query, title, artist, fetchImpl, timeoutMs) {
  const response = await fetchImpl(YOUTUBE_SEARCH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
    },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: YOUTUBE_CLIENT_VERSION, hl: 'en', gl: 'US' } },
      query,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response || !response.ok) return '';
  let data = null;
  try {
    data = await response.json();
  } catch {
    return '';
  }
  return findYouTubeMusicArtwork(data, title, artist);
}

async function searchITunes(query, title, artist, fetchImpl, timeoutMs) {
  const url = ITUNES_SEARCH_URL + '?media=music&entity=song&limit=5&term=' + encodeURIComponent(query);
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response || !response.ok) return '';
  let data = null;
  try {
    data = await response.json();
  } catch {
    return '';
  }
  return findITunesArtwork(data, title, artist);
}

export function createArtworkResolver(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
  const missTtlMs = Number.isFinite(options.missTtlMs) && options.missTtlMs > 0 ? options.missTtlMs : DEFAULT_MISS_TTL_MS;
  const maxEntries = Number.isFinite(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : MAX_CACHE_ENTRIES;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const cache = new Map();
  const pending = new Map();

  async function lookup(query, title, artist) {
    let artwork = '';
    let source = '';
    try {
      const youtubeUrl = await searchYouTubeMusic(query, title, artist, fetchImpl, timeoutMs);
      if (youtubeUrl) {
        artwork = await fetchImageDataUrl(youtubeUrl, fetchImpl, timeoutMs);
        if (artwork) source = 'YouTube Music';
      }
    } catch { /* try the next source */ }
    if (!artwork) {
      try {
        const itunesUrl = await searchITunes(query, title, artist, fetchImpl, timeoutMs);
        if (itunesUrl) {
          artwork = await fetchImageDataUrl(itunesUrl, fetchImpl, timeoutMs);
          if (artwork) source = 'iTunes';
        }
      } catch { /* no artwork available */ }
    }
    return { artwork, source };
  }

  function remember(key, entry) {
    cache.set(key, entry);
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  async function resolve(input) {
    const title = cleanLookupText(input && input.title);
    const artist = cleanLookupText(input && input.artist);
    if (!title) return { artwork: '', source: '' };
    const key = normalizeLookupText(title) + '\u0001' + normalizeLookupText(artist);
    const cached = cache.get(key);
    if (cached && now() - cached.at < cached.ttl) return { artwork: cached.artwork, source: cached.source };
    if (pending.has(key)) return pending.get(key);
    const task = (async () => {
      const query = [title, artist].filter(Boolean).join(' ').trim();
      const result = await lookup(query, title, artist);
      remember(key, {
        artwork: result.artwork,
        source: result.source,
        at: now(),
        ttl: result.artwork ? ttlMs : missTtlMs,
      });
      return result;
    })().finally(() => {
      pending.delete(key);
    });
    pending.set(key, task);
    return task;
  }

  return {
    resolve,
    cacheSize: () => cache.size,
  };
}
