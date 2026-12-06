export const config = {
  runtime: 'edge',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, Accept',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Type, Content-Range, Accept-Ranges, ETag',
};

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const reqUrl = new URL(req.url);
    const fileParam =
      reqUrl.searchParams.get('file') ||
      reqUrl.pathname.replace(/^\/api\/roms?\/?/, '');

    const cleanFile = String(fileParam || '').replace(/^\/+/, '');
    if (!cleanFile || cleanFile.includes('..')) {
      return new Response(JSON.stringify({ error: 'Invalid or missing file parameter' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const targetUrl = `https://github.com/fellpealcantara/games/releases/download/${cleanFile}`;
    const upstreamHeaders = new Headers({
      'User-Agent': 'PlayEntertainmentPlatform/2.0',
    });

    const rangeHeader = req.headers.get('range');
    if (rangeHeader) {
      upstreamHeaders.set('Range', rangeHeader);
    }

    const upstreamRes = await fetch(targetUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
    });

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      return new Response(
        JSON.stringify({ error: `Upstream returned status ${upstreamRes.status}` }),
        {
          status: upstreamRes.status,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        }
      );
    }

    const outHeaders = new Headers(CORS_HEADERS);
    const copyKeys = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ];
    for (const key of copyKeys) {
      const val = upstreamRes.headers.get(key);
      if (val) outHeaders.set(key, val);
    }
    if (!outHeaders.has('content-type')) {
      outHeaders.set('content-type', 'application/octet-stream');
    }
    if (!outHeaders.has('accept-ranges')) {
      outHeaders.set('accept-ranges', 'bytes');
    }
    outHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');

    return new Response(req.method === 'HEAD' ? null : upstreamRes.body, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'ROM proxy error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
}
