import CryptoJS from 'crypto-js';
import type {
  Episode,
  StreamingAudioOption,
  StreamingCategory,
  StreamingSeason,
  StreamingTitle,
} from '../types/streaming';

// Streaming API endpoints - always use relative '/api/filmbr' in browser so both Vite dev and Vercel serverless handle CORS and headers cleanly.
const IS_BROWSER = typeof window !== 'undefined';
const API_BASE_URL = IS_BROWSER ? '/api/filmbr' : 'https://filmbr.i2s1n.com';
export const OFFICIAL_IMAGE_CDN = 'https://79b2d.9ljp.com';

const APP_CLIENT_ID = 'filmbr';
const PACKAGE_IDENTIFIER = 'com.starshort.minishort';
const CLIENT_VERSION = '40000';
const SECRET_SIGN_KEY = '47Q8tBqO4YqrMHf4';
const AES_KEY_STRING = '0123456789123456';
const AES_IV_STRING = '2015030120123456';
const CLIENT_DEVICE_ID = '3f9a72b85e2ba4740a36bdd234b08a20';

const AES_KEY = CryptoJS.enc.Utf8.parse(AES_KEY_STRING);
const AES_IV = CryptoJS.enc.Utf8.parse(AES_IV_STRING);

let activeSessionToken = '';

export interface StreamServerOption {
  name: string;
  language: string;
  type: string;
  url: string;
}

export interface StreamSubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

export interface StreamEmbedOption {
  name: string;
  url: string;
  dubbed?: boolean;
  audioLabel?: string;
}

/**
 * Unified series detector so Seasons & Episodes appear consistently across
 * Movies, Series, Animes, TV-Shows, Novelas, Doramas, and every playback server.
 */
export function isStreamingSeries(
  title: {
    title?: string;
    type?: string;
    isSeries?: boolean;
    seasonsCount?: number;
    seasons?: unknown[];
    episodes?: unknown[];
  } | null | undefined,
  apiIsTv?: boolean | null
): boolean {
  if (!title) return false;
  // When TMDB has explicitly verified movie vs TV, trust it unconditionally
  if (typeof apiIsTv === 'boolean') return apiIsTv;
  if (title.isSeries) return true;
  if (title.title && /(?:temporada|season|temp\.?)\s*\d+/i.test(title.title)) return true;
  if (Array.isArray(title.episodes) && title.episodes.length > 1) return true;
  if (Array.isArray(title.seasons) && title.seasons.length > 1) return true;
  if (typeof title.seasonsCount === 'number' && title.seasonsCount > 1) return true;
  if (title.type === 'Movies') return false;
  if (title.type && ['Series', 'TV-Shows', 'Animes'].includes(title.type)) return true;
  return false;
}

export interface EnrichedTmdbDetails {
  tmdbId: number;
  imdbId: string;
  isTv: boolean;
  title: string;
  synopsis: string;
  rating: number;
  runtimeMinutes: number;
  genres: string[];
  backdrop: string;
  cast: string[];
  director: string;
  seasons: Array<{
    seasonNumber: number;
    title: string;
    episodeCount: number;
    isDefault: boolean;
  }>;
  episodes: Array<{
    season: number;
    number: number;
    title: string;
    synopsis: string;
    durationMinutes: number;
    thumbnail: string;
  }>;
}

export interface ResolvedPlaybackResult {
  success: boolean;
  tmdbId: number | null;
  imdbId: string;
  isTv: boolean;
  season: number;
  episode: number;
  streamUrl: string;
  hasPortugueseAudio?: boolean;
  servers: StreamServerOption[];
  subtitles: StreamSubtitleTrack[];
  embedUrls: StreamEmbedOption[];
  details: EnrichedTmdbDetails | null;
}

const playbackCache = new Map<string, ResolvedPlaybackResult>();
const detailCache = new Map<string, EnrichedTmdbDetails | null>();

function buildHeaderSignature(deviceId: string, curTime: string): string {
  return CryptoJS.MD5(SECRET_SIGN_KEY + deviceId + curTime).toString().toUpperCase();
}

function decryptPayload(ciphertextBase64: string): string {
  try {
    const decrypted = CryptoJS.AES.decrypt(ciphertextBase64.trim(), AES_KEY, {
      iv: AES_IV,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    });
    const str = decrypted.toString(CryptoJS.enc.Utf8);
    return str || ciphertextBase64;
  } catch {
    return ciphertextBase64;
  }
}

function parseServerResponse(rawText: string): any {
  if (!rawText || rawText.trim().length === 0) return null;
  try {
    return JSON.parse(rawText);
  } catch {
    try {
      const decrypted = decryptPayload(rawText);
      return JSON.parse(decrypted);
    } catch {
      return null;
    }
  }
}

function makeStableSlugId(title: string, year?: number): string {
  const slug = (title || 'item')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `stream-${slug || 'media'}${year ? `-${year}` : ''}`;
}

/**
 * Resolves media artwork to working HTTPS CDN domains.
 */
export function resolveMediaImageUrl(raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) return `${OFFICIAL_IMAGE_CDN}/default.jpg`;
  const clean = raw.trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  const cleanPath = clean.startsWith('/') ? clean : `/${clean}`;
  return `${OFFICIAL_IMAGE_CDN}${cleanPath}`;
}

/**
 * Resolves real HLS 1080p stream + subtitles + TMDB metadata via our server-side API (/api/stream).
 * Runs server-side (Vercel Serverless / Vite middleware), avoiding browser CORS blocks completely.
 */
export async function resolveStreamingPlayback(params: {
  title: string;
  isTv: boolean;
  year?: number;
  tmdbId?: number;
  season?: number;
  episode?: number;
  pwaFilmbrEndpoint?: string;
}): Promise<ResolvedPlaybackResult | null> {
  const cleanCustomEndpoint = (params.pwaFilmbrEndpoint || '').trim().replace(/\/+$/, '');
  const cacheKey = `${params.title}|${params.tmdbId || ''}|${params.isTv}|${params.season || 1}|${params.episode || 1}|${cleanCustomEndpoint}`;
  const cached = playbackCache.get(cacheKey);
  if (cached && (cached.streamUrl || cached.embedUrls.length > 0)) {
    return cached;
  }

  try {
    const qs = new URLSearchParams({
      mode: 'play',
      title: params.title,
      isTv: String(Boolean(params.isTv)),
      episode: String(params.episode || 1),
    });
    // Only send season when known, so the server can auto-detect "Temporada N" from the title
    if (params.season) qs.set('season', String(params.season));
    if (params.year) qs.set('year', String(params.year));
    if (params.tmdbId) qs.set('tmdbId', String(params.tmdbId));

    // Optional PWA-only official/custom FilmBR endpoint when configured by user
    if (cleanCustomEndpoint && /^https?:\/\//i.test(cleanCustomEndpoint)) {
      try {
        const customRes = await fetch(`${cleanCustomEndpoint}?${qs.toString()}`, {
          signal: AbortSignal.timeout(7000),
        });
        if (customRes.ok) {
          const customData = (await customRes.json()) as ResolvedPlaybackResult;
          if (customData && (customData.streamUrl || customData.servers?.length)) {
            playbackCache.set(cacheKey, customData);
            return customData;
          }
        }
      } catch {
        // Fall through silently to standard playback servers
      }
    }

    const res = await fetch(`/api/stream?${qs.toString()}`, {
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as ResolvedPlaybackResult;
    if (data && (data.streamUrl || (data.embedUrls && data.embedUrls.length > 0))) {
      playbackCache.set(cacheKey, data);
    }
    return data;
  } catch (err) {
    console.warn('resolveStreamingPlayback error:', err);
    return null;
  }
}

/**
 * Fetches enriched metadata, real seasons, and real episodes via /api/stream?mode=detail.
 */
export async function fetchStreamingDetails(params: {
  title: string;
  isTv: boolean;
  year?: number;
  tmdbId?: number;
  season?: number;
}): Promise<EnrichedTmdbDetails | null> {
  const cacheKey = `detail|${params.title}|${params.tmdbId || ''}|${params.isTv}|${params.season || 1}`;
  if (detailCache.has(cacheKey)) {
    return detailCache.get(cacheKey) ?? null;
  }

  try {
    const qs = new URLSearchParams({
      mode: 'detail',
      title: params.title,
      isTv: String(Boolean(params.isTv)),
      season: String(params.season || 1),
    });
    if (params.year) qs.set('year', String(params.year));
    if (params.tmdbId) qs.set('tmdbId', String(params.tmdbId));

    const res = await fetch(`/api/stream?${qs.toString()}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const details = (data?.details as EnrichedTmdbDetails) || null;
    detailCache.set(cacheKey, details);
    return details;
  } catch {
    return null;
  }
}

/**
 * Legacy helper kept for compatibility - routes through our server-side /api/stream endpoint.
 */
export async function resolveStreamViaEngine(
  mediaId: number,
  isTv: boolean,
  season: number = 1,
  episode: number = 1,
  titleName: string = ''
): Promise<string | null> {
  const res = await resolveStreamingPlayback({
    title: titleName,
    isTv,
    tmdbId: mediaId > 0 ? mediaId : undefined,
    season,
    episode,
  });
  return res?.streamUrl || null;
}

/**
 * Initializes session token with the catalog backend.
 */
export async function initStreamingSession(): Promise<string> {
  if (activeSessionToken) return activeSessionToken;
  try {
    const curTime = Date.now().toString();
    const sign = buildHeaderSignature(CLIENT_DEVICE_ID, curTime);

    const res = await fetch(`${API_BASE_URL}/api/public/init`, {
      method: 'POST',
      signal: AbortSignal.timeout(3000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'app_id': APP_CLIENT_ID,
        'package_name': PACKAGE_IDENTIFIER,
        'version': CLIENT_VERSION,
        'sys_platform': '2',
        'mob_mfr': 'samsung',
        'mobmodel': 'SM-G998B',
        'sysrelease': '13',
        'device_id': CLIENT_DEVICE_ID,
        'cur_time': curTime,
        'sign': sign,
        'channel_code': 'filmbr_1001',
        'androidid': CLIENT_DEVICE_ID,
        'is_vvv': '0',
        'is_language': 'pt',
        'is_display': 'GMT-03:00',
      },
      body: 'is_install=0',
    });

    if (res.ok) {
      const rawText = await res.text();
      const data = parseServerResponse(rawText);
      const token = data?.result?.user_info?.token || data?.result?.token || '';
      if (token) {
        activeSessionToken = token;
        return token;
      }
    }
  } catch (e) {
    console.warn('Streaming session init warning:', e);
  }
  return '';
}

function buildApiHeaders(curTime: string, sign: string, token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'app_id': APP_CLIENT_ID,
    'package_name': PACKAGE_IDENTIFIER,
    'version': CLIENT_VERSION,
    'sys_platform': '2',
    'mob_mfr': 'samsung',
    'mobmodel': 'SM-G998B',
    'sysrelease': '13',
    'device_id': CLIENT_DEVICE_ID,
    'cur_time': curTime,
    'sign': sign,
    'channel_code': 'filmbr_1001',
    'androidid': CLIENT_DEVICE_ID,
    'is_vvv': '0',
    'is_language': 'pt',
    'is_display': 'GMT-03:00',
  };
  if (token) headers['token'] = token;
  return headers;
}

/**
 * Fetches VOD Details, Seasons, Episodes and Stream URLs from backend when available.
 */
export async function fetchVodInfo(
  vodId: string,
  audioType: number = 0
): Promise<{
  titleName: string;
  synopsis: string;
  year: number;
  rating: number;
  posterUrl: string;
  streamUrl: string;
  audioOptions: StreamingAudioOption[];
  seasons: StreamingSeason[];
  episodes: Episode[];
} | null> {
  const cleanId = vodId.replace(/^stream-/, '').replace(/^filmbr-/, '').trim();
  if (!cleanId || !/^\d+$/.test(cleanId)) return null;

  const token = await initStreamingSession();
  try {
    const curTime = Date.now().toString();
    const sign = buildHeaderSignature(CLIENT_DEVICE_ID, curTime);

    const bodyParams = new URLSearchParams({
      vod_id: cleanId,
      id: cleanId,
      audio_type: String(audioType),
      cur_time: curTime,
    });
    if (sign) bodyParams.append('sign', sign);
    if (token) bodyParams.append('token', token);

    const res = await fetch(`${API_BASE_URL}/api/vod/info_new`, {
      method: 'POST',
      signal: AbortSignal.timeout(2000),
      headers: buildApiHeaders(curTime, sign, token),
      body: bodyParams.toString(),
    });

    if (res.ok) {
      const raw = await res.text();
      const json = parseServerResponse(raw);
      if (json && (json.code === 10000 || json.result || json.data)) {
        const result = json.result || json.data || json;
        const vodInfo = result.vod_info || result;

        const titleName = vodInfo.vod_name || vodInfo.name || '';
        const synopsis = vodInfo.vod_content || vodInfo.vod_blurb || '';
        const year = parseInt(vodInfo.vod_year, 10) || 2026;
        const rating = parseFloat(vodInfo.vod_douban_score || '8.5');
        const posterUrl = resolveMediaImageUrl(vodInfo.vod_pic || vodInfo.coverUrl);

        const audioOptions: StreamingAudioOption[] = [];
        if (Array.isArray(vodInfo.audio_type_option)) {
          vodInfo.audio_type_option.forEach((opt: any) => {
            audioOptions.push({
              type: opt.type ?? 0,
              typeName: opt.type_name || opt.name || (opt.type === 1 ? 'Dublado' : 'Legendado'),
            });
          });
        }

        const seasons: StreamingSeason[] = [];
        if (Array.isArray(vodInfo.series_info)) {
          vodInfo.series_info.forEach((s: any, idx: number) => {
            seasons.push({
              title: s.series || `Temporada ${s.season || idx + 1}`,
              vodId: String(s.vod_id || cleanId),
              seasonNumber: s.season || s.season_num || idx + 1,
              isDefault: idx === 0,
            });
          });
        }

        const episodes: Episode[] = [];
        let directStream = vodInfo.orginal_url || vodInfo.vod_url || vodInfo.down_url || '';

        if (Array.isArray(vodInfo.vod_collection) && vodInfo.vod_collection.length > 0) {
          vodInfo.vod_collection.forEach((ep: any, idx: number) => {
            const epNum = ep.episodeNum || idx + 1;
            const epUrl = ep.orginal_url || ep.vod_url || ep.down_url || '';
            if (idx === 0 && !directStream) directStream = epUrl;

            episodes.push({
              id: `stream-${cleanId}-s1-e${epNum}`,
              season: 1,
              number: epNum,
              title: ep.title || ep.name || `Episodio ${epNum}`,
              durationSeconds: 2700,
              durationLabel: '45m',
              synopsis: `Episodio ${epNum} em qualidade Full HD.`,
              thumbnail: posterUrl,
              subtitles: [],
              streamUrl: epUrl,
              downUrl: ep.down_url,
              isP2p: ep.is_p2p === 1,
              audioType: ep.source_id,
            });
          });
        }

        return {
          titleName,
          synopsis,
          year,
          rating,
          posterUrl,
          streamUrl: directStream,
          audioOptions,
          seasons,
          episodes,
        };
      }
    }
  } catch {
    // Expected when native P2P daemon is absent in web environment; caller falls back to /api/stream
  }
  return null;
}

/**
 * Loads titles directly from the Neon Postgres cloud database (`play_streaming_catalog`).
 */
export async function fetchStreamingCatalogFromNeon(): Promise<StreamingTitle[]> {
  try {
    const neonUrl =
      (import.meta.env.VITE_NEON_SQL_URL as string) ||
      'https://ep-soft-band-bdimjp4k.c-8.us-east-2.aws.neon.tech/sql';
    const connStr =
      (import.meta.env.VITE_NEON_DATABASE_URL as string) ||
      'postgresql://neondb_owner:npg_W1lmtVg4qKnL@ep-soft-band-bdimjp4k.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require';

    const res = await fetch(neonUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': connStr,
      },
      body: JSON.stringify({
        query: `SELECT id, title, type, year, maturity, rating, quality, synopsis, hero_image, card_image, duration_label, is_hero_featured
                FROM play_streaming_catalog
                WHERE id NOT LIKE '%-ep%' AND id IS NOT NULL AND id != 'stream-undefined'
                ORDER BY is_hero_featured DESC, updated_at DESC
                LIMIT 200;`,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      const rows = data.rows || [];
      if (Array.isArray(rows) && rows.length > 0) {
        const seenIds = new Set<string>();
        const parsed: StreamingTitle[] = [];

        for (const r of rows) {
          if (!r?.title) continue;
          const isSeries =
            r.type === 'Series' ||
            r.type === 'Animes' ||
            (r.duration_label && r.duration_label.includes('Ep'));
          const year = parseInt(r.year, 10) || 2026;
          const rawIdClean = String(r.id || '')
            .replace(/^filmbr-/, '')
            .replace(/^stream-/, '')
            .trim();
          const id =
            rawIdClean && rawIdClean !== 'undefined'
              ? `stream-${rawIdClean}`
              : makeStableSlugId(r.title, year);
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          const cardImg = resolveMediaImageUrl(r.card_image);
          const heroImg = resolveMediaImageUrl(r.hero_image || r.card_image);
          const rating = parseFloat(r.rating) || 8.5;

          parsed.push({
            id,
            title: r.title,
            type: (r.type as StreamingCategory) || (isSeries ? 'Series' : 'Movies'),
            year,
            maturity: r.maturity || '14+',
            rating,
            quality: (r.quality as '4K HDR' | 'Full HD') || '4K HDR',
            genres: [r.type || 'Movies'],
            synopsis: r.synopsis || 'Disponivel em alta definicao.',
            heroImage: heroImg,
            cardImage: cardImg,
            durationLabel: r.duration_label || (isSeries ? '10 Eps' : '2h 10m'),
            durationSeconds: isSeries ? 2700 : 7200,
            isHeroFeatured: Boolean(r.is_hero_featured),
            isTrending: true,
            isSeries,
            seasonsCount: 1,
            seasons: isSeries
              ? [
                  {
                    title: 'Temporada 1',
                    vodId: rawIdClean,
                    seasonNumber: 1,
                    isDefault: true,
                  },
                ]
              : [],
            episodes: isSeries
              ? [
                  {
                    id: `${id}-s1-e1`,
                    season: 1,
                    number: 1,
                    title: 'Episodio 1',
                    durationSeconds: 2700,
                    durationLabel: '45m',
                    synopsis: `${r.title} - Episodio 1 em alta definicao.`,
                    thumbnail: cardImg,
                    subtitles: [],
                  },
                ]
              : [],
          });
        }
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Neon catalog fetch fallback:', err);
  }
  return [];
}

/**
 * Searches the live streaming catalog via /api/search/result.
 */
export async function searchStreamingCatalog(query: string): Promise<StreamingTitle[]> {
  if (!query || query.trim().length === 0) return [];
  const token = await initStreamingSession();
  try {
    const curTime = Date.now().toString();
    const sign = buildHeaderSignature(CLIENT_DEVICE_ID, curTime);

    const bodyParams = new URLSearchParams({
      keyword: query.trim(),
      kw: query.trim(),
      pn: '1',
    });
    if (token) bodyParams.append('token', token);

    const res = await fetch(`${API_BASE_URL}/api/search/result`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: buildApiHeaders(curTime, sign, token),
      body: bodyParams.toString(),
    });

    if (res.ok) {
      const rawText = await res.text();
      const data = parseServerResponse(rawText) || {};
      const list = Array.isArray(data.result)
        ? data.result
        : data.result?.list || data.data?.list || [];
      if (Array.isArray(list) && list.length > 0) {
        const seen = new Set<string>();
        const results: StreamingTitle[] = [];
        for (const item of list) {
          const title = item.vod_name || item.name;
          if (!title) continue;
          const isSeries =
            item.type_pid === 192 ||
            item.type_pid === 191 ||
            (item.vod_total && item.vod_total > 1);
          const pic = resolveMediaImageUrl(item.vod_pic || item.pic);
          const year = parseInt(item.vod_year, 10) || 2026;
          const rating = parseFloat(item.vod_douban_score || '8.5');
          const rawVodId = item.id || item.vod_id;
          const id = rawVodId ? `stream-${rawVodId}` : makeStableSlugId(title, year);
          if (seen.has(id)) continue;
          seen.add(id);

          results.push({
            id,
            title,
            type: (item.type_pid === 191 ? 'Animes' : isSeries ? 'Series' : 'Movies') as StreamingCategory,
            year,
            maturity: '14+',
            rating,
            quality: '4K HDR' as const,
            genres: [isSeries ? 'Series' : 'Movies'],
            synopsis:
              item.vod_blurb ||
              item.vod_content ||
              `Com ${item.vod_actor || 'Elenco Oficial'}. Direcao de ${item.vod_director || 'Oficial'}.`,
            heroImage: pic,
            cardImage: pic,
            durationLabel: isSeries ? `${item.vod_total || 10} Eps` : '2h 00m',
            durationSeconds: 7200,
            isSeries,
            seasonsCount: isSeries ? item.vod_total || 1 : 1,
            seasons: isSeries
              ? [
                  {
                    title: 'Temporada 1',
                    vodId: String(rawVodId || id),
                    seasonNumber: 1,
                    isDefault: true,
                  },
                ]
              : [],
            episodes: isSeries
              ? Array.from({ length: Math.min(item.vod_total || 8, 24) }, (_, i) => ({
                  id: `${id}-s1-e${i + 1}`,
                  season: 1,
                  number: i + 1,
                  title: `Episodio ${i + 1}`,
                  durationSeconds: 2700,
                  durationLabel: '45m',
                  synopsis: `Episodio ${i + 1} em alta definicao.`,
                  thumbnail: pic,
                  subtitles: [],
                }))
              : [],
          });
        }
        return results;
      }
    }
  } catch (e) {
    console.warn('Search error:', e);
  }
  return [];
}

/**
 * Loads sections from streaming channels (193=Home, 190=Filmes, 192=Series, 191=Animes).
 */
export async function getStreamingChannelTitles(channelId: number = 193): Promise<StreamingTitle[]> {
  const token = await initStreamingSession();
  try {
    const curTime = Date.now().toString();
    const sign = buildHeaderSignature(CLIENT_DEVICE_ID, curTime);

    const bodyParams = new URLSearchParams({
      channel_id: String(channelId),
      pn: '1',
    });
    if (token) bodyParams.append('token', token);

    const res = await fetch(`${API_BASE_URL}/api/channel/get_info`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: buildApiHeaders(curTime, sign, token),
      body: bodyParams.toString(),
    });

    if (res.ok) {
      const rawText = await res.text();
      const data = parseServerResponse(rawText) || {};
      const modules = data.result || [];
      const titles: StreamingTitle[] = [];
      const seen = new Set<string>();

      const pushVodObject = (info: any, bannerPic: string | undefined, isBannerMod: boolean, fallbackId?: any) => {
        if (!info || !info.vod_name) return;
        const isSeries =
          channelId === 192 ||
          channelId === 191 ||
          (info.vod_total && info.vod_total > 1) ||
          info.vod_name.toLowerCase().includes('temporada');

        const category: StreamingCategory =
          channelId === 191 ? 'Animes' : isSeries ? 'Series' : 'Movies';

        const year = parseInt(info.vod_year, 10) || 2026;
        const rawVodId = info.id || info.vod_id || fallbackId;
        const id = rawVodId && String(rawVodId) !== '0'
          ? `stream-${rawVodId}`
          : makeStableSlugId(info.vod_name, year);

        if (seen.has(id)) return;
        seen.add(id);

        const pic = resolveMediaImageUrl(info.vod_pic || bannerPic);
        const banner = resolveMediaImageUrl(bannerPic || info.vod_pic_slide || info.vod_pic);
        const score = parseFloat(info.vod_douban_score || '8.5') || 8.5;
        const totalEps = info.vod_total || (isSeries ? 8 : 1);

        titles.push({
          id,
          title: info.vod_name,
          type: category,
          year,
          maturity: '14+',
          rating: score,
          quality: '4K HDR',
          genres: info.vod_tag ? info.vod_tag.split(',').slice(0, 3) : [category],
          synopsis:
            info.vod_content ||
            info.vod_blurb ||
            `Com ${info.vod_actor || 'Elenco Oficial'}. Direcao de ${info.vod_director || 'Oficial'}.`,
          heroImage: banner,
          cardImage: pic,
          durationLabel: isSeries ? `${totalEps} Eps` : '2h 10m',
          durationSeconds: 7200,
          isHeroFeatured: isBannerMod,
          isTrending: true,
          seasonsCount: isSeries ? Math.max(1, Math.min(totalEps, 10)) : 1,
          isSeries,
          seasons: isSeries
            ? [
                {
                  title: 'Temporada 1',
                  vodId: String(rawVodId || id),
                  seasonNumber: 1,
                  isDefault: true,
                },
              ]
            : [],
          episodes: isSeries
            ? Array.from({ length: Math.min(totalEps, 24) }, (_, i) => ({
                id: `${id}-s1-e${i + 1}`,
                season: 1,
                number: i + 1,
                title: `Episodio ${i + 1}`,
                durationSeconds: 2700,
                durationLabel: '45m',
                synopsis: `Episodio ${i + 1} em qualidade 4K HDR.`,
                thumbnail: pic,
                subtitles: [],
              }))
            : [],
        });
      };

      if (Array.isArray(modules)) {
        for (const mod of modules) {
          const isBannerMod = String(mod.module_name || '').toLowerCase() === 'banner';
          const blocks = mod.block_list || [];
          for (const b of blocks) {
            // Skip external promo banners (jump_type === 3)
            if (b.jump_type === 3) continue;
            if (b.vod_info) {
              pushVodObject(b.vod_info, b.banner_pic, isBannerMod, b.data_id || b.id);
            }
            if (Array.isArray(b.vod_list)) {
              for (const item of b.vod_list) {
                pushVodObject(item, b.banner_pic, isBannerMod, item.id || item.vod_id);
              }
            }
          }
        }
      }

      if (titles.length > 0) {
        return titles;
      }
    }
  } catch (e) {
    console.warn('Channel fetch error:', e);
  }
  return [];
}

/**
 * Loads the complete streaming catalog by combining Neon cloud catalog with live channel feed.
 */
export async function loadFullStreamingCatalog(): Promise<StreamingTitle[]> {
  const neonTitles = await fetchStreamingCatalogFromNeon();
  if (neonTitles.length > 0) {
    return neonTitles;
  }

  const liveChannel = await getStreamingChannelTitles(193);
  if (liveChannel.length > 0) {
    return liveChannel;
  }

  return [];
}
