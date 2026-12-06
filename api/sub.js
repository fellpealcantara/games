export const config = {
  runtime: 'edge',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

function srtToVtt(srtText) {
  const clean = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (clean.trim().startsWith('WEBVTT')) return clean;
  // Convert SRT timestamps (00:00:10,500 --> 00:00:14,200) to VTT (00:00:10.500 --> 00:00:14.200)
  const converted = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}`;
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const reqUrl = new URL(req.url);
    const targetUrl = reqUrl.searchParams.get('url');
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return new Response('WEBVTT\n\n', {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/vtt; charset=utf-8' },
      });
    }

    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    if (!upstream.ok) {
      return new Response('WEBVTT\n\n', {
        status: upstream.status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/vtt; charset=utf-8' },
      });
    }

    const rawText = await upstream.text();
    const vtt = srtToVtt(rawText);

    return new Response(vtt, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return new Response('WEBVTT\n\n', {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'text/vtt; charset=utf-8' },
    });
  }
}
