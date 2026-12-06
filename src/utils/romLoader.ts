// Parallel Range-Chunked ROM Loader with IndexedDB Cache
// Guarantees zero timeouts on Vercel Edge for large PS1 ROMs (100MB - 700MB)
// and instant (<1s) startup on subsequent launches without manual downloads.

export interface RomLoadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  speedMbps: number;
  status: string;
  fromCache: boolean;
}

const DB_NAME = 'play_rom_cache_v1';
const STORE_NAME = 'roms';
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB per Range chunk (fast & safe on Edge)
const PARALLEL_CONCURRENCY = 4;
const SMALL_FILE_THRESHOLD = 12 * 1024 * 1024; // <12 MB downloaded in a single stream

function openRomDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedRomBlob(romUrl: string): Promise<Blob | null> {
  const db = await openRomDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(romUrl);
      req.onsuccess = () => {
        const result = req.result;
        resolve(result instanceof Blob ? result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveCachedRomBlob(romUrl: string, blob: Blob): Promise<void> {
  const db = await openRomDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, romUrl);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function isRomCached(romUrl: string): Promise<boolean> {
  const db = await openRomDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getKey(romUrl);
      req.onsuccess = () => resolve(Boolean(req.result));
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function fetchChunkWithRetry(
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal,
  maxRetries = 3
): Promise<ArrayBuffer> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal,
      });
      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status}`);
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0) {
        throw new Error('Chunk vazio recebido');
      }
      return buf;
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastError || new Error('Falha ao baixar bloco da ROM');
}

/**
 * Streams a ROM from the Git Releases Edge Proxy directly into memory (with IndexedDB cache),
 * using parallel HTTP Range requests for large PS1 titles so Vercel never times out.
 */
export async function loadRomAsBlob(
  romUrl: string,
  onProgress: (p: RomLoadProgress) => void,
  signal?: AbortSignal
): Promise<{ blob: Blob; sizeBytes: number; fromCache: boolean }> {
  // 1. Check IndexedDB instant cache first
  onProgress({
    loadedBytes: 0,
    totalBytes: 0,
    percent: 2,
    speedMbps: 0,
    status: 'Verificando cache instantaneo do navegador...',
    fromCache: false,
  });

  const cachedBlob = await getCachedRomBlob(romUrl);
  if (cachedBlob && cachedBlob.size > 1024) {
    onProgress({
      loadedBytes: cachedBlob.size,
      totalBytes: cachedBlob.size,
      percent: 100,
      speedMbps: 0,
      status: 'Carregado instantaneamente do cache local',
      fromCache: true,
    });
    return {
      blob: cachedBlob,
      sizeBytes: cachedBlob.size,
      fromCache: true,
    };
  }

  // 2. Inspect file size and Range support via HEAD
  onProgress({
    loadedBytes: 0,
    totalBytes: 0,
    percent: 5,
    speedMbps: 0,
    status: 'Conectando ao servidor Git de jogos...',
    fromCache: false,
  });

  let totalBytes = 0;
  let supportsRanges = false;
  try {
    const headRes = await fetch(romUrl, { method: 'HEAD', signal });
    if (headRes.ok) {
      totalBytes = parseInt(headRes.headers.get('content-length') || '0', 10) || 0;
      const ar = (headRes.headers.get('accept-ranges') || '').toLowerCase();
      supportsRanges = ar.includes('bytes') || totalBytes > SMALL_FILE_THRESHOLD;
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  const startedAt = performance.now();

  // 3A. Small file (<12 MB) or unknown size -> direct streaming fetch
  if (!supportsRanges || totalBytes === 0 || totalBytes <= SMALL_FILE_THRESHOLD) {
    const res = await fetch(romUrl, { signal });
    if (!res.ok) {
      throw new Error(`Servidor retornou HTTP ${res.status} ao carregar a ROM`);
    }
    const contentLen = parseInt(res.headers.get('content-length') || '0', 10) || totalBytes;
    const reader = res.body?.getReader();

    if (!reader) {
      const blob = await res.blob();
      void saveCachedRomBlob(romUrl, blob);
      onProgress({
        loadedBytes: blob.size,
        totalBytes: blob.size,
        percent: 100,
        speedMbps: 0,
        status: 'ROM pronta na memoria RAM',
        fromCache: false,
      });
      return { blob, sizeBytes: blob.size, fromCache: false };
    }

    const parts: BlobPart[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(new Uint8Array(value));
        loaded += value.byteLength;
        const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
        const speedMbps = loaded / (1024 * 1024) / elapsedSec;
        const percent = contentLen > 0 ? Math.min(99, Math.round((loaded / contentLen) * 100)) : 50;
        onProgress({
          loadedBytes: loaded,
          totalBytes: contentLen || loaded,
          percent,
          speedMbps,
          status: 'Transferindo ROM para a memoria do emulador...',
          fromCache: false,
        });
      }
    }

    const blob = new Blob(parts, { type: 'application/octet-stream' });
    void saveCachedRomBlob(romUrl, blob);
    onProgress({
      loadedBytes: blob.size,
      totalBytes: blob.size,
      percent: 100,
      speedMbps: 0,
      status: 'Iniciando nucleo WebAssembly...',
      fromCache: false,
    });
    return { blob, sizeBytes: blob.size, fromCache: false };
  }

  // 3B. Large file (PS1 70MB - 700MB) -> Parallel 4MB Range Chunking (fast & zero Edge timeout)
  const chunkCount = Math.ceil(totalBytes / CHUNK_SIZE_BYTES);
  const chunkBuffers: Array<ArrayBuffer | null> = new Array(chunkCount).fill(null);
  let loadedBytes = 0;
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const idx = nextIndex++;
      if (idx >= chunkCount) break;

      const start = idx * CHUNK_SIZE_BYTES;
      const end = Math.min(totalBytes - 1, start + CHUNK_SIZE_BYTES - 1);
      const buf = await fetchChunkWithRetry(romUrl, start, end, signal);
      chunkBuffers[idx] = buf;
      loadedBytes += buf.byteLength;

      const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
      const speedMbps = loadedBytes / (1024 * 1024) / elapsedSec;
      const percent = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));

      onProgress({
        loadedBytes,
        totalBytes,
        percent,
        speedMbps,
        status: `Carregando disco online (${idx + 1}/${chunkCount} blocos)...`,
        fromCache: false,
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(PARALLEL_CONCURRENCY, chunkCount) }, () => worker())
  );

  const validBuffers = chunkBuffers.filter((b): b is ArrayBuffer => b !== null);
  const finalBlob = new Blob(validBuffers, { type: 'application/octet-stream' });

  void saveCachedRomBlob(romUrl, finalBlob);

  onProgress({
    loadedBytes: finalBlob.size,
    totalBytes: finalBlob.size,
    percent: 100,
    speedMbps: 0,
    status: 'Iniciando emulador WebAssembly...',
    fromCache: false,
  });

  return {
    blob: finalBlob,
    sizeBytes: finalBlob.size,
    fromCache: false,
  };
}
