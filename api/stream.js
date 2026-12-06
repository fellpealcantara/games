import crypto from 'node:crypto';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_KEY = process.env.TMDB_API_KEY || '10116fa302c8fe0c2cbc38be17aa65a5';
const VIDROCK_BASE = 'https://vidrock.net';
const VIDROCK_KEY = Buffer.from([
  0x7f, 0x3e, 0x9c, 0x2a,
  0x8b, 0x5d, 0x1f, 0x4e,
  0x6a, 0x9c, 0x3b, 0x7d,
  0x2e, 0x5f, 0x8a, 0x1c,
  0x4b, 0x6d, 0x9e, 0x2f,
  0x5a, 0x8c, 0x1b, 0x4d,
  0x7e, 0x9f, 0x2a, 0x5c,
  0x8b, 0x1d, 0x4e, 0x7f,
]);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function decryptVidrockUrl(payload) {
  try {
    let clean = String(payload || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4;
    if (pad > 0) clean += '='.repeat(4 - pad);
    const packed = Buffer.from(clean, 'base64');
    if (packed.length < 28) return null;

    const nonce = packed.subarray(0, 12);
    const authTag = packed.subarray(packed.length - 16);
    const ciphertext = packed.subarray(12, packed.length - 16);

    const decipher = crypto.createDecipheriv('aes-256-gcm', VIDROCK_KEY, nonce);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim();
    return /^https?:\/\//i.test(decrypted) ? decrypted : null;
  } catch {
    return null;
  }
}

function cleanTitleForSearch(rawTitle) {
  const seasonMatch = String(rawTitle || '').match(/(?:temporada|season|temp\.?|parte)\s*(\d+)/i);
  const detectedSeason = seasonMatch ? parseInt(seasonMatch[1], 10) : null;
  const cleaned = String(rawTitle || '')
    .replace(/[-–:|]?\s*(?:temporada|season|temp\.?)\s*\d+.*$/i, '')
    .replace(/\(\d{4}\)/g, '')
    .replace(/\b(?:dublado|legendado|dual audio|4k|hd|full hd)\b/gi, '')
    .replace(/\s+[-–:|]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { cleaned: cleaned || String(rawTitle || '').trim(), detectedSeason };
}

async function fetchJson(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchTmdb(title, isTvHint, yearHint) {
  const { cleaned, detectedSeason } = cleanTitleForSearch(title);
  if (!cleaned) return { tmdbId: null, isTv: isTvHint, detectedSeason };

  // Search multi in pt-BR first
  const multi = await fetchJson(
    `${TMDB_BASE}/search/multi?api_key=${TMDB_KEY}&language=pt-BR&query=${encodeURIComponent(cleaned)}`
  );
  const results = (multi?.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv');

  if (results.length > 0) {
    // Score candidates by type match, year match, and popularity
    let best = results[0];
    let bestScore = -1;
    for (const item of results.slice(0, 8)) {
      let score = 0;
      const itemIsTv = item.media_type === 'tv';
      if (itemIsTv === isTvHint) score += 10;
      const dateStr = itemIsTv ? item.first_air_date : item.release_date;
      const itemYear = dateStr ? parseInt(dateStr.slice(0, 4), 10) : 0;
      if (yearHint && itemYear && Math.abs(itemYear - yearHint) <= 1) score += 6;
      const itemName = (item.title || item.name || item.original_title || item.original_name || '').toLowerCase();
      if (itemName === cleaned.toLowerCase()) score += 12;
      else if (itemName.includes(cleaned.toLowerCase()) || cleaned.toLowerCase().includes(itemName)) score += 5;
      score += Math.min((item.popularity || 0) / 50, 4);
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    return {
      tmdbId: best.id,
      isTv: best.media_type === 'tv',
      detectedSeason,
      tmdbTitle: best.title || best.name,
      tmdbOverview: best.overview || '',
      tmdbScore: best.vote_average || 0,
      tmdbBackdrop: best.backdrop_path ? `https://image.tmdb.org/t/p/w1280${best.backdrop_path}` : '',
    };
  }

  // Fallback dedicated search
  const endpoint = isTvHint ? 'tv' : 'movie';
  const dedicated = await fetchJson(
    `${TMDB_BASE}/search/${endpoint}?api_key=${TMDB_KEY}&language=pt-BR&query=${encodeURIComponent(cleaned)}`
  );
  const first = dedicated?.results?.[0];
  if (first) {
    return {
      tmdbId: first.id,
      isTv: isTvHint,
      detectedSeason,
      tmdbTitle: first.title || first.name,
      tmdbOverview: first.overview || '',
      tmdbScore: first.vote_average || 0,
      tmdbBackdrop: first.backdrop_path ? `https://image.tmdb.org/t/p/w1280${first.backdrop_path}` : '',
    };
  }

  return { tmdbId: null, isTv: isTvHint, detectedSeason };
}

async function fetchTmdbDetails(tmdbId, isTv, seasonNum = 1) {
  if (!tmdbId) return null;
  const media = isTv ? 'tv' : 'movie';
  const detail = await fetchJson(
    `${TMDB_BASE}/${media}/${tmdbId}?api_key=${TMDB_KEY}&language=pt-BR&append_to_response=external_ids,credits`
  );
  if (!detail) return null;

  const imdbId = detail.external_ids?.imdb_id || detail.imdb_id || '';
  const cast = (detail.credits?.cast || []).slice(0, 6).map((c) => c.name);
  const director =
    (detail.credits?.crew || []).find((c) => c.job === 'Director')?.name ||
    (detail.created_by || [])[0]?.name ||
    '';

  let seasons = [];
  let episodes = [];

  if (isTv && Array.isArray(detail.seasons)) {
    seasons = detail.seasons
      .filter((s) => s.season_number > 0)
      .map((s, idx) => ({
        seasonNumber: s.season_number,
        title: s.name || `Temporada ${s.season_number}`,
        episodeCount: s.episode_count || 0,
        isDefault: idx === 0,
      }));

    const targetSeason = seasons.some((s) => s.seasonNumber === seasonNum)
      ? seasonNum
      : seasons[0]?.seasonNumber || 1;

    const seasonData = await fetchJson(
      `${TMDB_BASE}/tv/${tmdbId}/season/${targetSeason}?api_key=${TMDB_KEY}&language=pt-BR`
    );
    if (seasonData && Array.isArray(seasonData.episodes)) {
      episodes = seasonData.episodes.map((ep) => ({
        season: targetSeason,
        number: ep.episode_number,
        title: ep.name || `Episodio ${ep.episode_number}`,
        synopsis: ep.overview || `Episodio ${ep.episode_number} da Temporada ${targetSeason}.`,
        durationMinutes: ep.runtime || 45,
        thumbnail: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : '',
      }));
    }
  }

  return {
    tmdbId,
    imdbId,
    isTv,
    title: detail.title || detail.name || '',
    synopsis: detail.overview || '',
    rating: typeof detail.vote_average === 'number' ? Number(detail.vote_average.toFixed(1)) : 0,
    runtimeMinutes: detail.runtime || (detail.episode_run_time?.[0] ?? 45),
    genres: (detail.genres || []).map((g) => g.name),
    backdrop: detail.backdrop_path ? `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}` : '',
    cast,
    director,
    seasons,
    episodes,
  };
}

async function fetchSubtitles(imdbId, isTv, season, episode) {
  if (!imdbId) return [];
  try {
    const subUrl = isTv
      ? `https://opensubtitles-v3.strem.io/subtitles/series/${imdbId}:${season}:${episode}.json`
      : `https://opensubtitles-v3.strem.io/subtitles/movie/${imdbId}.json`;
    const data = await fetchJson(subUrl, {}, 3500);
    const list = Array.isArray(data?.subtitles) ? data.subtitles : [];

    const pickByLang = (codes, label, code) => {
      const match = list.find((s) => codes.includes(String(s.lang || '').toLowerCase()) && s.url);
      if (!match) return null;
      return {
        lang: code,
        label,
        url: `/api/sub?url=${encodeURIComponent(match.url)}`,
      };
    };

    const tracks = [
      pickByLang(['pob', 'pt-br', 'por', 'pt'], 'Portugues (BR)', 'pt'),
      pickByLang(['eng', 'en'], 'English', 'en'),
      pickByLang(['spa', 'es'], 'Espanol', 'es'),
    ].filter(Boolean);

    return tracks;
  } catch {
    return [];
  }
}

function extractFirstPlaylistUri(playlistText, baseUrl) {
  const lines = String(playlistText || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).href;
    } catch {
      return null;
    }
  }
  return null;
}

function hasValidMpegTsSync(bytes) {
  if (!bytes || bytes.length < 377) return false;
  const limit = Math.min(bytes.length - 377, 8192);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47) {
      return true;
    }
  }
  return false;
}

async function probeHlsUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  const headers = {
    'User-Agent': BROWSER_UA,
    'Referer': `${VIDROCK_BASE}/`,
    'Origin': VIDROCK_BASE,
    'Accept': '*/*',
  };

  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) return false;
    let mediaText = await res.text();
    let mediaBaseUrl = res.url || url;
    if (!mediaText.includes('#EXTM3U')) return false;

    // If master playlist, resolve the first variant media playlist
    if (mediaText.includes('#EXT-X-STREAM-INF')) {
      const variantUrl = extractFirstPlaylistUri(mediaText, mediaBaseUrl);
      if (!variantUrl) return false;
      const vRes = await fetch(variantUrl, { headers, signal: controller.signal });
      if (!vRes.ok) return false;
      mediaText = await vRes.text();
      mediaBaseUrl = vRes.url || variantUrl;
      if (!mediaText.includes('#EXTM3U')) return false;
    }

    // Deep check: verify the first media segment actually delivers real video bytes (not a dead 70-byte 1x1 PNG!)
    // Note: Do NOT send Range header because planetaryodyssey.xyz (Nova 1080p) rejects Range with HTTP 403!
    const firstSegUrl = extractFirstPlaylistUri(mediaText, mediaBaseUrl);
    if (!firstSegUrl) return false;

    const segRes = await fetch(firstSegUrl, {
      headers,
      signal: controller.signal,
    });
    if (!segRes.ok && segRes.status !== 206) return false;

    const totalSize = parseInt(segRes.headers.get('content-length') || '0', 10);

    // Dead placeholder 1x1 PNG segments (like blocked TikTok CDN) are ~70 bytes
    if (totalSize > 0 && totalSize < 2048) {
      try { await segRes.body?.cancel(); } catch {}
      return false;
    }

    // Large verified segment (>= 16 KB) from live origin -> accept immediately without stalling on body read
    if (totalSize >= 16384) {
      try { await segRes.body?.cancel(); } catch {}
      return true;
    }

    // Read only the first ~4 KB to confirm MPEG-TS 0x47 sync bytes when total size is unknown/small
    const reader = segRes.body?.getReader();
    if (!reader) return false;
    const chunks = [];
    let total = 0;
    try {
      while (total < 4096) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
    } finally {
      try { await reader.cancel(); } catch {}
    }

    if (total < 564) return false;
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }

    return hasValidMpegTsSync(merged);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function getLanguageRank(lang) {
  const l = String(lang || '').toLowerCase();
  if (l.includes('portug') || l.includes('pt') || l.includes('dub')) return 0;
  if (l.includes('english') || l.includes('original') || l === 'en') return 1;
  if (l.includes('span') || l.includes('lat')) return 2;
  return 3;
}

async function resolveVidrockSources(tmdbId, isTv, season, episode) {
  if (!tmdbId) return [];
  const apiUrl = isTv
    ? `${VIDROCK_BASE}/api/tv/${tmdbId}/${season}/${episode}`
    : `${VIDROCK_BASE}/api/movie/${tmdbId}`;

  const data = await fetchJson(
    apiUrl,
    {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': `${VIDROCK_BASE}/`,
        'Origin': VIDROCK_BASE,
        'Accept': 'application/json, text/plain, */*',
        'X-Requested-With': 'XMLHttpRequest',
      },
    },
    5500
  );

  if (!data || typeof data !== 'object') return [];

  const priorityOrder = ['Nova', 'Lyra', 'Elara', 'Orion', 'Luna', 'Solara', 'Vega', 'Astra', 'Atlas'];
  const entries = Object.entries(data)
    .map(([name, obj]) => {
      if (!obj || typeof obj.url !== 'string') return null;
      const decrypted = decryptVidrockUrl(obj.url);
      if (!decrypted) return null;
      return {
        name,
        language: obj.language || 'Original',
        type: obj.type || 'hls',
        rawUrl: decrypted,
        langRank: getLanguageRank(obj.language),
        priority: priorityOrder.indexOf(name) === -1 ? 99 : priorityOrder.indexOf(name),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.langRank - b.langRank || a.priority - b.priority);

  // Deep-probe top 6 decrypted sources in parallel to guarantee returning ONLY live playable MPEG-TS HLS streams
  const candidatesToTest = entries.slice(0, 6);
  const tested = await Promise.all(
    candidatesToTest.map(async (src) => {
      const ok = await probeHlsUrl(src.rawUrl);
      if (!ok) return null;
      return {
        name: src.name,
        language: src.language,
        type: src.type,
        url: `/api/hls?url=${encodeURIComponent(src.rawUrl)}&ref=${encodeURIComponent(VIDROCK_BASE)}`,
      };
    })
  );

  const live = tested.filter(Boolean);
  // Drop foreign-dub servers (Hindi, Telugu, Tamil...) whenever a Portuguese/English/Spanish option exists
  const preferred = live.filter((s) => getLanguageRank(s.language) <= 2);
  return preferred.length > 0 ? preferred : live;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const title = reqUrl.searchParams.get('title') || '';
    const mode = reqUrl.searchParams.get('mode') || 'play';
    const isTvParam = reqUrl.searchParams.get('isTv') === 'true';
    const yearParam = parseInt(reqUrl.searchParams.get('year') || '0', 10) || 0;
    const tmdbParam = parseInt(reqUrl.searchParams.get('tmdbId') || '0', 10) || 0;
    const seasonParam = parseInt(reqUrl.searchParams.get('season') || '0', 10) || 0;
    const episodeParam = parseInt(reqUrl.searchParams.get('episode') || '1', 10) || 1;

    let tmdbId = tmdbParam || null;
    let isTv = isTvParam;
    let detectedSeason = null;

    if (!tmdbId && title) {
      const searchRes = await searchTmdb(title, isTvParam, yearParam);
      tmdbId = searchRes.tmdbId;
      isTv = searchRes.isTv;
      detectedSeason = searchRes.detectedSeason;
    }

    const season = seasonParam > 0 ? seasonParam : detectedSeason || 1;
    const episode = Math.max(1, episodeParam);

    // Mode upcoming: real upcoming movies & airing series from TMDB for Coming Soon (Em Breve)
    if (mode === 'upcoming') {
      const [upMovies, onAirTv] = await Promise.all([
        fetchJson(`${TMDB_BASE}/movie/upcoming?api_key=${TMDB_KEY}&language=pt-BR&region=BR&page=1`),
        fetchJson(`${TMDB_BASE}/tv/on_the_air?api_key=${TMDB_KEY}&language=pt-BR&page=1`),
      ]);
      const mapItem = (item, isTvItem) => ({
        id: `tmdb-upcoming-${isTvItem ? 'tv' : 'mv'}-${item.id}`,
        tmdbId: item.id,
        title: item.title || item.name || '',
        type: isTvItem ? 'Series' : 'Movies',
        isSeries: isTvItem,
        year: parseInt(String(item.release_date || item.first_air_date || '2026').slice(0, 4), 10) || 2026,
        releaseDate: item.release_date || item.first_air_date || 'Em Breve 2026',
        rating: typeof item.vote_average === 'number' && item.vote_average > 0 ? Number(item.vote_average.toFixed(1)) : 8.0,
        synopsis: item.overview || 'Estreia programada em breve no catalogo em alta definicao.',
        cardImage: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '',
        heroImage: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : '',
      });
      const movies = (upMovies?.results || []).filter((x) => x.poster_path).slice(0, 12).map((x) => mapItem(x, false));
      const tv = (onAirTv?.results || []).filter((x) => x.poster_path).slice(0, 8).map((x) => mapItem(x, true));
      return res.status(200).json({ success: true, items: [...movies, ...tv] });
    }

    // Mode upcoming: real upcoming movies & airing series from TMDB for Coming Soon (Em Breve)
    if (mode === 'upcoming') {
      const [upMovies, upTv] = await Promise.all([
        fetchJson(`${TMDB_BASE}/movie/upcoming?api_key=${TMDB_KEY}&language=pt-BR&region=BR&page=1`),
        fetchJson(`${TMDB_BASE}/tv/on_the_air?api_key=${TMDB_KEY}&language=pt-BR&page=1`),
      ]);
      const mapItem = (item, isTvItem) => ({
        id: `tmdb-${isTvItem ? 'tv' : 'movie'}-${item.id}`,
        tmdbId: item.id,
        title: item.title || item.name || 'Estreia',
        type: isTvItem ? 'Series' : 'Movies',
        isSeries: isTvItem,
        isComingSoon: true,
        year: parseInt(String(item.release_date || item.first_air_date || '2026').slice(0, 4), 10) || 2026,
        releaseNote: item.release_date || item.first_air_date || 'Em breve',
        maturity: item.adult ? '18+' : '14+',
        rating: typeof item.vote_average === 'number' && item.vote_average > 0 ? Number(item.vote_average.toFixed(1)) : 8.0,
        quality: '4K HDR',
        genres: isTvItem ? ['Serie', 'Estreia'] : ['Filme', 'Estreia'],
        synopsis: item.overview || 'Estreia em breve no catalogo PLAY em Full HD.',
        heroImage: item.backdrop_path
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}`
          : item.poster_path
            ? `https://image.tmdb.org/t/p/w780${item.poster_path}`
            : '',
        cardImage: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '',
        durationLabel: isTvItem ? 'Nova Temporada' : 'Lancamento',
        durationSeconds: isTvItem ? 2700 : 6600,
      });

      const items = [
        ...((upMovies?.results || []).filter((m) => m.poster_path).slice(0, 12).map((m) => mapItem(m, false))),
        ...((upTv?.results || []).filter((t) => t.poster_path).slice(0, 10).map((t) => mapItem(t, true))),
      ];

      return res.status(200).json({ success: true, items });
    }

    // Mode upcoming: return real upcoming cinema & TV premieres from TMDB in PT-BR
    if (mode === 'upcoming') {
      const [upMovies, upTv] = await Promise.all([
        fetchJson(`${TMDB_BASE}/movie/upcoming?api_key=${TMDB_KEY}&language=pt-BR&region=BR&page=1`),
        fetchJson(`${TMDB_BASE}/tv/on_the_air?api_key=${TMDB_KEY}&language=pt-BR&page=1`),
      ]);
      const items = [];
      for (const m of (upMovies?.results || []).slice(0, 12)) {
        if (!m.poster_path) continue;
        items.push({
          id: `upcoming-movie-${m.id}`,
          tmdbId: m.id,
          title: m.title || m.original_title || 'Estreia',
          type: 'Movies',
          isSeries: false,
          isComingSoon: true,
          year: m.release_date ? parseInt(m.release_date.slice(0, 4), 10) : 2026,
          releaseNote: m.release_date ? `Estreia prevista: ${m.release_date.split('-').reverse().join('/')}` : 'Em Breve',
          maturity: '14+',
          rating: typeof m.vote_average === 'number' && m.vote_average > 0 ? Number(m.vote_average.toFixed(1)) : 7.5,
          quality: '4K HDR',
          genres: ['Lancamento', 'Em Breve'],
          synopsis: m.overview || 'Proximo lancamento confirmado no catalogo em alta definicao.',
          heroImage: m.backdrop_path
            ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}`
            : `https://image.tmdb.org/t/p/w500${m.poster_path}`,
          cardImage: `https://image.tmdb.org/t/p/w500${m.poster_path}`,
          durationLabel: 'Em Breve',
          durationSeconds: 7200,
        });
      }
      for (const tv of (upTv?.results || []).slice(0, 10)) {
        if (!tv.poster_path) continue;
        items.push({
          id: `upcoming-tv-${tv.id}`,
          tmdbId: tv.id,
          title: tv.name || tv.original_name || 'Nova Serie',
          type: 'Series',
          isSeries: true,
          isComingSoon: true,
          year: tv.first_air_date ? parseInt(tv.first_air_date.slice(0, 4), 10) : 2026,
          releaseNote: tv.first_air_date ? `Novos episodios · ${tv.first_air_date.split('-').reverse().join('/')}` : 'Novos Episodios',
          maturity: '14+',
          rating: typeof tv.vote_average === 'number' && tv.vote_average > 0 ? Number(tv.vote_average.toFixed(1)) : 7.8,
          quality: '4K HDR',
          genres: ['Serie', 'Novos Episodios'],
          synopsis: tv.overview || 'Novos episodios chegando semanalmente com legendas PT-BR.',
          heroImage: tv.backdrop_path
            ? `https://image.tmdb.org/t/p/w1280${tv.backdrop_path}`
            : `https://image.tmdb.org/t/p/w500${tv.poster_path}`,
          cardImage: `https://image.tmdb.org/t/p/w500${tv.poster_path}`,
          durationLabel: 'Novos Eps',
          durationSeconds: 2700,
          seasonsCount: 1,
        });
      }
      return res.status(200).json({ success: true, items });
    }

    // Mode upcoming: real upcoming movies & airing series from TMDB for Coming Soon (Em Breve)
    if (mode === 'upcoming') {
      const [upMovies, upTv] = await Promise.all([
        fetchJson(`${TMDB_BASE}/movie/upcoming?api_key=${TMDB_KEY}&language=pt-BR&region=BR&page=1`),
        fetchJson(`${TMDB_BASE}/tv/on_the_air?api_key=${TMDB_KEY}&language=pt-BR&page=1`),
      ]);
      const mapItem = (item, isTvItem) => ({
        id: `tmdb-${isTvItem ? 'tv' : 'movie'}-${item.id}`,
        tmdbId: item.id,
        title: item.title || item.name || 'Estreia',
        type: isTvItem ? 'Series' : 'Movies',
        isSeries: isTvItem,
        isComingSoon: true,
        year: parseInt(String(item.release_date || item.first_air_date || '2026').slice(0, 4), 10) || 2026,
        releaseNote: item.release_date || item.first_air_date || 'Em breve',
        maturity: item.adult ? '18+' : '14+',
        rating: typeof item.vote_average === 'number' && item.vote_average > 0 ? Number(item.vote_average.toFixed(1)) : 8.0,
        quality: '4K HDR',
        genres: isTvItem ? ['Serie', 'Estreia'] : ['Filme', 'Estreia'],
        synopsis: item.overview || 'Estreia em breve no catalogo PLAY em Full HD.',
        heroImage: item.backdrop_path
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}`
          : item.poster_path
            ? `https://image.tmdb.org/t/p/w780${item.poster_path}`
            : '',
        cardImage: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '',
        durationLabel: isTvItem ? 'Nova Temporada' : 'Lancamento',
        durationSeconds: isTvItem ? 2700 : 6600,
      });

      const items = [
        ...((upMovies?.results || []).filter((m) => m.poster_path).slice(0, 12).map((m) => mapItem(m, false))),
        ...((upTv?.results || []).filter((t) => t.poster_path).slice(0, 10).map((t) => mapItem(t, true))),
      ];

      return res.status(200).json({ success: true, items });
    }

    // Mode detail: return real TMDB metadata, seasons, and episodes quickly
    if (mode === 'detail') {
      const details = await fetchTmdbDetails(tmdbId, isTv, season);
      return res.status(200).json({
        success: Boolean(details),
        tmdbId,
        isTv,
        season,
        details,
      });
    }

    // Mode play: fetch details (for imdbId/subtitles) + resolve live HLS streams in parallel
    const [details, servers] = await Promise.all([
      fetchTmdbDetails(tmdbId, isTv, season),
      resolveVidrockSources(tmdbId, isTv, season, episode),
    ]);

    const subtitles = await fetchSubtitles(details?.imdbId, isTv, season, episode);

    const imdbId = details?.imdbId || '';
    const dubbedEmbeds = imdbId
      ? [
          {
            name: 'Servidor BR - Dublado PT-BR',
            dubbed: true,
            audioLabel: 'Dublado / Legendado PT-BR',
            url: isTv
              ? `https://warezcdn.site/serie/${imdbId}/${season}/${episode}`
              : `https://warezcdn.site/filme/${imdbId}`,
          },
        ]
      : [];
    const hasPortugueseAudio = servers.some((s) => /portug|pt-br|dublado/i.test(String(s.language || '')));

    const embedUrls = tmdbId
      ? isTv
        ? [
            ...dubbedEmbeds,
            {
              name: 'Servidor Alternativo 1 (VidLink)',
              audioLabel: 'Original + Legendas PT-BR',
              url: `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?primaryColor=E5192B&secondaryColor=1A1A1A&title=false&poster=false&nextbutton=false&autoplay=true`,
            },
            {
              name: 'Servidor Alternativo 2 (VidRock)',
              audioLabel: 'Multi-Servidores',
              url: `https://vidrock.net/tv/${tmdbId}/${season}/${episode}`,
            },
          ]
        : [
            ...dubbedEmbeds,
            {
              name: 'Servidor Alternativo 1 (VidLink)',
              audioLabel: 'Original + Legendas PT-BR',
              url: `https://vidlink.pro/movie/${tmdbId}?primaryColor=E5192B&secondaryColor=1A1A1A&title=false&poster=false&nextbutton=false&autoplay=true`,
            },
            {
              name: 'Servidor Alternativo 2 (VidRock)',
              audioLabel: 'Multi-Servidores',
              url: `https://vidrock.net/movie/${tmdbId}`,
            },
          ]
      : [];

    const primaryStream = servers[0]?.url || '';

    return res.status(200).json({
      success: Boolean(primaryStream || embedUrls.length > 0),
      tmdbId,
      imdbId: details?.imdbId || '',
      isTv,
      season,
      episode,
      streamUrl: primaryStream,
      hasPortugueseAudio,
      servers,
      subtitles,
      embedUrls,
      details,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Stream resolver error',
    });
  }
}
