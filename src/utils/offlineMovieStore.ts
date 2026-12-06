import type { StreamingTitle } from '../types/streaming';
import { resolveMediaImageUrl, resolveStreamingPlayback } from '../services/streamingService';

const DB_NAME = 'play_offline_movies_v1';
const STORE_NAME = 'movies';
const DB_VERSION = 1;

export interface OfflineSegmentMeta {
  duration: number;
  byteOffset: number;
  byteLength: number;
}

export interface OfflineMovieRecord {
  id: string;
  title: string;
  year: number;
  rating: number;
  maturity: string;
  durationLabel: string;
  durationSeconds: number;
  synopsis: string;
  genres: string[];
  poster: string;
  backdrop: string;
  qualityLabel: string;
  sizeBytes: number;
  downloadedAt: number;
  videoBlob: Blob;
  segments: OfflineSegmentMeta[];
  subtitleVttPt?: string;
  subtitleVttEn?: string;
  subtitleVttEs?: string;
}

export interface OfflineMovieSummary {
  id: string;
  title: string;
  year: number;
  rating: number;
  maturity: string;
  durationLabel: string;
  durationSeconds: number;
  synopsis: string;
  genres: string[];
  poster: string;
  backdrop: string;
  qualityLabel: string;
  sizeBytes: number;
  downloadedAt: number;
  hasPtSubtitle: boolean;
}

export interface MovieDownloadProgress {
  movieId: string;
  percent: number;
  downloadedBytes: number;
  completedSegments: number;
  totalSegments: number;
  speedMbps: number;
  status: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponivel neste navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro ao abrir armazenamento offline.'));
  });
}

function toSummary(rec: OfflineMovieRecord): OfflineMovieSummary {
  return {
    id: rec.id,
    title: rec.title,
    year: rec.year,
    rating: rec.rating,
    maturity: rec.maturity,
    durationLabel: rec.durationLabel,
    durationSeconds: rec.durationSeconds,
    synopsis: rec.synopsis,
    genres: rec.genres,
    poster: rec.poster,
    backdrop: rec.backdrop,
    qualityLabel: rec.qualityLabel,
    sizeBytes: rec.sizeBytes,
    downloadedAt: rec.downloadedAt,
    hasPtSubtitle: Boolean(rec.subtitleVttPt),
  };
}

export async function listOfflineMovies(): Promise<OfflineMovieSummary[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as OfflineMovieRecord[]) || [];
        resolve(items.map(toSummary).sort((a, b) => b.downloadedAt - a.downloadedAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getOfflineMovie(movieId: string): Promise<OfflineMovieRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(movieId);
      req.onsuccess = () => resolve((req.result as OfflineMovieRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineMovie(movieId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(movieId);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function saveOfflineMovie(record: OfflineMovieRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

interface ParsedVariant {
  bandwidth: number;
  resolution: string;
  url: string;
}

function parseMasterVariants(text: string, baseUrl: string): ParsedVariant[] {
  const lines = text.split(/\r?\n/);
  const variants: ParsedVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
    const resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
    const nextUrlLine = lines.slice(i + 1).find((l) => l.trim() && !l.trim().startsWith('#'));
    if (nextUrlLine) {
      try {
        variants.push({
          bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : 0,
          resolution: resMatch ? resMatch[1] : '',
          url: new URL(nextUrlLine.trim(), baseUrl).href,
        });
      } catch {}
    }
  }
  return variants;
}

function parseMediaSegments(text: string, baseUrl: string): Array<{ duration: number; url: string }> {
  const lines = text.split(/\r?\n/);
  const segments: Array<{ duration: number; url: string }> = [];
  let pendingDuration = 6;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const val = parseFloat(line.slice(8).split(',')[0]);
      if (Number.isFinite(val) && val > 0) pendingDuration = val;
      continue;
    }
    if (line.startsWith('#')) continue;
    try {
      segments.push({
        duration: pendingDuration,
        url: new URL(line, baseUrl).href,
      });
    } catch {}
  }
  return segments;
}

async function fetchWithRetry(url: string, signal?: AbortSignal, retries = 3): Promise<Uint8Array> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    if (signal?.aborted) throw new DOMException('Download cancelado', 'AbortError');
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 188) throw new Error('Segmento vazio');
      return new Uint8Array(buf);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('Falha ao baixar bloco do filme.');
}

/**
 * Downloads a full Movie (HLS segments + PT-BR/EN/ES subtitles) into IndexedDB
 * for 100% offline playback inside the mobile PWA. Strictly for Movies (not series).
 */
export async function downloadMovieOffline(
  movie: StreamingTitle,
  onProgress: (p: MovieDownloadProgress) => void,
  signal?: AbortSignal
): Promise<OfflineMovieSummary> {
  if (movie.isSeries) {
    throw new Error('Downloads offline estao disponiveis apenas para filmes no celular.');
  }

  onProgress({
    movieId: movie.id,
    percent: 1,
    downloadedBytes: 0,
    completedSegments: 0,
    totalSegments: 0,
    speedMbps: 0,
    status: 'Localizando arquivo do filme...',
  });

  const resolved = await resolveStreamingPlayback({
    title: movie.title,
    isTv: false,
    year: movie.year,
    tmdbId: movie.tmdbId,
  });

  const hlsUrl = resolved?.servers?.[0]?.url || resolved?.streamUrl;
  if (!hlsUrl) {
    throw new Error('Nenhum servidor de download direto disponivel para este filme no momento.');
  }

  const origin = window.location.origin;
  const masterAbs = new URL(hlsUrl, origin).href;
  const masterRes = await fetch(masterAbs, { signal });
  if (!masterRes.ok) throw new Error('Nao foi possivel ler a playlist do filme.');
  let mediaText = await masterRes.text();
  let mediaBaseUrl = masterRes.url || masterAbs;
  let qualityLabel = '720p HD';

  // Prefer 720p (or 480p) variant for mobile storage efficiency (smaller file, smooth mobile playback)
  if (mediaText.includes('#EXT-X-STREAM-INF')) {
    const variants = parseMasterVariants(mediaText, mediaBaseUrl);
    if (variants.length > 0) {
      const sorted = [...variants].sort((a, b) => a.bandwidth - b.bandwidth);
      const mobileIdeal =
        sorted.find((v) => /720/.test(v.resolution)) ||
        sorted.find((v) => /480/.test(v.resolution)) ||
        sorted[0];
      qualityLabel = mobileIdeal.resolution
        ? `${mobileIdeal.resolution.split('x')[1] || '720'}p`
        : 'HD Mobile';

      const varRes = await fetch(mobileIdeal.url, { signal });
      if (!varRes.ok) throw new Error('Nao foi possivel carregar a faixa mobile do filme.');
      mediaText = await varRes.text();
      mediaBaseUrl = varRes.url || mobileIdeal.url;
    }
  }

  const segmentEntries = parseMediaSegments(mediaText, mediaBaseUrl);
  if (segmentEntries.length === 0) {
    throw new Error('Lista de segmentos do filme vazia.');
  }

  // Fetch WebVTT subtitles in parallel while preparing segments
  const fetchSubText = async (lang: string): Promise<string | undefined> => {
    const track = resolved?.subtitles?.find((s) => s.lang === lang);
    if (!track) return undefined;
    try {
      const r = await fetch(track.url, { signal });
      if (!r.ok) return undefined;
      return await r.text();
    } catch {
      return undefined;
    }
  };

  const [subtitleVttPt, subtitleVttEn, subtitleVttEs] = await Promise.all([
    fetchSubText('pt'),
    fetchSubText('en'),
    fetchSubText('es'),
  ]);

  const totalSegments = segmentEntries.length;
  const buffers: Uint8Array[] = new Array(totalSegments);
  let completed = 0;
  let downloadedBytes = 0;
  let nextIndex = 0;
  const startedAt = performance.now();

  const WORKER_COUNT = 4;
  const workers = Array.from({ length: Math.min(WORKER_COUNT, totalSegments) }, async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException('Download cancelado', 'AbortError');
      const idx = nextIndex++;
      if (idx >= totalSegments) break;

      const bytes = await fetchWithRetry(segmentEntries[idx].url, signal, 3);
      buffers[idx] = bytes;
      completed += 1;
      downloadedBytes += bytes.byteLength;

      const elapsedSec = Math.max(0.2, (performance.now() - startedAt) / 1000);
      const speedMbps = downloadedBytes / (1024 * 1024) / elapsedSec;
      const percent = Math.min(99, Math.round((completed / totalSegments) * 100));

      onProgress({
        movieId: movie.id,
        percent,
        downloadedBytes,
        completedSegments: completed,
        totalSegments,
        speedMbps,
        status: `Baixando filme (${completed}/${totalSegments})...`,
      });
    }
  });

  await Promise.all(workers);

  onProgress({
    movieId: movie.id,
    percent: 99,
    downloadedBytes,
    completedSegments: totalSegments,
    totalSegments,
    speedMbps: 0,
    status: 'Salvando no armazenamento offline do celular...',
  });

  let byteOffset = 0;
  const segmentsMeta: OfflineSegmentMeta[] = [];
  const blobParts: BlobPart[] = [];
  let totalDurationSec = 0;

  for (let i = 0; i < totalSegments; i++) {
    const chunk = buffers[i];
    const dur = segmentEntries[i].duration;
    segmentsMeta.push({
      duration: dur,
      byteOffset,
      byteLength: chunk.byteLength,
    });
    byteOffset += chunk.byteLength;
    totalDurationSec += dur;
    blobParts.push(new Uint8Array(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength));
  }

  const videoBlob = new Blob(blobParts, { type: 'video/mp2t' });

  const record: OfflineMovieRecord = {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    rating: movie.rating,
    maturity: movie.maturity,
    durationLabel: movie.durationLabel,
    durationSeconds: Math.round(totalDurationSec) || movie.durationSeconds || 5400,
    synopsis: resolved?.details?.synopsis || movie.synopsis,
    genres: movie.genres,
    poster: resolveMediaImageUrl(movie.cardImage),
    backdrop: resolved?.details?.backdrop || resolveMediaImageUrl(movie.heroImage || movie.cardImage),
    qualityLabel,
    sizeBytes: videoBlob.size,
    downloadedAt: Date.now(),
    videoBlob,
    segments: segmentsMeta,
    subtitleVttPt,
    subtitleVttEn,
    subtitleVttEs,
  };

  await saveOfflineMovie(record);

  onProgress({
    movieId: movie.id,
    percent: 100,
    downloadedBytes: videoBlob.size,
    completedSegments: totalSegments,
    totalSegments,
    speedMbps: 0,
    status: 'Disponivel offline',
  });

  return toSummary(record);
}

/**
 * Generates an HLS.js custom loader class that serves a downloaded movie
 * 100% offline directly from its IndexedDB Blob without any network requests.
 */
export function createOfflineHlsLoader(movie: OfflineMovieRecord) {
  const maxDur = Math.ceil(
    movie.segments.reduce((acc, s) => Math.max(acc, s.duration), 6)
  );
  const playlistLines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${maxDur}`,
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-MEDIA-SEQUENCE:0',
  ];
  movie.segments.forEach((seg, idx) => {
    playlistLines.push(`#EXTINF:${seg.duration.toFixed(3)},`);
    playlistLines.push(`https://offline.play.local/seg/${idx}.ts`);
  });
  playlistLines.push('#EXT-X-ENDLIST');
  const manifestText = playlistLines.join('\n');

  return class OfflineIndexedDbLoader {
    stats: any = {
      aborted: false,
      loaded: 0,
      retry: 0,
      total: 0,
      chunkCount: 0,
      bwEstimate: 0,
      loading: { start: 0, first: 0, end: 0 },
      parsing: { start: 0, end: 0 },
      buffering: { start: 0, first: 0, end: 0 },
    };
    context: any = null;

    destroy() {}
    abort() {
      this.stats.aborted = true;
    }

    load(context: any, _config: any, callbacks: any) {
      this.context = context;
      const now = performance.now();
      this.stats.loading = { start: now, first: now, end: now };

      const url = String(context.url || '');
      if (url.includes('index.m3u8')) {
        const len = manifestText.length;
        this.stats.loaded = len;
        this.stats.total = len;
        this.stats.loading.end = performance.now();
        callbacks.onSuccess({ url, data: manifestText }, this.stats, context, null);
        return;
      }

      const match = url.match(/\/seg\/(\d+)\.ts/);
      const idx = match ? parseInt(match[1], 10) : -1;
      const seg = movie.segments[idx];
      if (!seg) {
        callbacks.onError({ code: 404, text: 'Segmento offline nao encontrado' }, context, null, this.stats);
        return;
      }

      movie.videoBlob
        .slice(seg.byteOffset, seg.byteOffset + seg.byteLength)
        .arrayBuffer()
        .then((buf) => {
          if (this.stats.aborted) return;
          this.stats.loaded = buf.byteLength;
          this.stats.total = buf.byteLength;
          this.stats.loading.first = performance.now();
          this.stats.loading.end = performance.now();
          callbacks.onSuccess({ url, data: buf }, this.stats, context, null);
        })
        .catch((err) => {
          callbacks.onError(
            { code: 500, text: err?.message || 'Erro ao ler filme offline' },
            context,
            null,
            this.stats
          );
        });
    }
  };
}
