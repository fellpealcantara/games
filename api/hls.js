export const config = {
  runtime: 'edge',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Type, Content-Range, Accept-Ranges',
};

function findMpegTsOffset(bytes) {
  // Check for fake image header (PNG 89 50 4E 47, JPEG FF D8, GIF 47 49 46) before 0x47 TS sync bytes
  if (bytes.length >= 377 && bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47) {
    return 0;
  }
  const limit = Math.min(bytes.length - 377, 16384);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47) {
      return i;
    }
  }
  return 0;
}

function rewritePlaylist(playlistText, baseUrl, refOrigin) {
  const refParam = refOrigin ? `&ref=${encodeURIComponent(refOrigin)}` : '';
  const toProxy = (rawUri) => {
    try {
      const abs = new URL(rawUri.trim(), baseUrl).href;
      return `/api/hls?url=${encodeURIComponent(abs)}${refParam}`;
    } catch {
      return rawUri;
    }
  };

  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside tags like #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
        return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${toProxy(uri)}"`);
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const reqUrl = new URL(req.url);
    const targetUrl = reqUrl.searchParams.get('url');
    const refOrigin = reqUrl.searchParams.get('ref') || 'https://vidrock.net';

    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return new Response(JSON.stringify({ error: 'Invalid or missing url parameter' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const cleanOrigin = refOrigin.replace(/\/+$/, '');
    const upstreamHeaders = new Headers({
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Referer': `${cleanOrigin}/`,
      'Origin': cleanOrigin,
      'Accept': '*/*',
    });

    const range = req.headers.get('range');
    if (range) upstreamHeaders.set('Range', range);

    const upstreamRes = await fetch(targetUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
    });

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      return new Response(`Upstream error: ${upstreamRes.status}`, {
        status: upstreamRes.status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain' },
      });
    }

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      targetUrl.toLowerCase().includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('m3u8');

    if (isPlaylist && req.method !== 'HEAD') {
      const text = await upstreamRes.text();
      if (text.includes('#EXTM3U')) {
        const rewritten = rewritePlaylist(text, upstreamRes.url || targetUrl, cleanOrigin);
        return new Response(rewritten, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
          },
        });
      }
      // Some endpoints serve sub-playlists without .m3u8 extension - handle below
      return new Response(text, {
        status: upstreamRes.status,
        headers: { ...CORS_HEADERS, 'Content-Type': contentType || 'text/plain' },
      });
    }

    // Check if body is actually a sub-playlist (e.g. /seg/... returning #EXTM3U without .m3u8 extension)
    if (req.method !== 'HEAD') {
      const buf = new Uint8Array(await upstreamRes.arrayBuffer());

      // Check for "#EXTM3U" magic bytes (23 45 58 54 4D 33 55)
      if (
        buf.length >= 7 &&
        buf[0] === 0x23 &&
        buf[1] === 0x45 &&
        buf[2] === 0x58 &&
        buf[3] === 0x54 &&
        buf[4] === 0x4d &&
        buf[5] === 0x33 &&
        buf[6] === 0x55
      ) {
        const text = new TextDecoder('utf-8').decode(buf);
        const rewritten = rewritePlaylist(text, upstreamRes.url || targetUrl, cleanOrigin);
        return new Response(rewritten, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
          },
        });
      }

      // Check for PNG-masked MPEG-TS segment (89 50 4E 47 ... then 0x47 TS sync)
      const isFakePng =
        buf.length > 564 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47;

      if (isFakePng || contentType.startsWith('image/')) {
        const offset = findMpegTsOffset(buf);
        const cleanSegment = offset > 0 ? buf.subarray(offset) : buf;
        return new Response(cleanSegment, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'video/mp2t',
            'Content-Length': String(cleanSegment.byteLength),
            'Cache-Control': 'public, max-age=3600',
          },
        });
      }

      const outHeaders = new Headers(CORS_HEADERS);
      outHeaders.set('Content-Type', contentType || 'video/mp2t');
      outHeaders.set('Content-Length', String(buf.byteLength));
      const contentRange = upstreamRes.headers.get('content-range');
      if (contentRange) outHeaders.set('Content-Range', contentRange);
      const acceptRanges = upstreamRes.headers.get('accept-ranges');
      if (acceptRanges) outHeaders.set('Accept-Ranges', acceptRanges);
      outHeaders.set('Cache-Control', 'public, max-age=3600');

      return new Response(buf, {
        status: upstreamRes.status,
        headers: outHeaders,
      });
    }

    const headHeaders = new Headers(CORS_HEADERS);
    if (contentType) headHeaders.set('Content-Type', contentType);
    const cl = upstreamRes.headers.get('content-length');
    if (cl) headHeaders.set('Content-Length', cl);
    return new Response(null, { status: upstreamRes.status, headers: headHeaders });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'HLS proxy error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
}
