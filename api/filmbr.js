import https from 'node:https';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawPath = req.query.path || (req.url ? req.url.replace(/^\/api\/filmbr\/?/, '').split('?')[0] : '');
  const cleanPath = Array.isArray(rawPath) ? rawPath.join('/') : String(rawPath).replace(/^\/+/, '');
  const targetUrl = `https://filmbr.i2s1n.com/${cleanPath}`;

  try {
    const headers = {
      'User-Agent': 'okhttp/3.14.9',
      'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
      'app_id': req.headers['app_id'] || 'filmbr',
      'package_name': req.headers['package_name'] || 'com.starshort.minishort',
      'version': req.headers['version'] || '40000',
      'sys_platform': req.headers['sys_platform'] || '2',
      'mob_mfr': req.headers['mob_mfr'] || 'samsung',
      'mobmodel': req.headers['mobmodel'] || 'SM-G998B',
      'sysrelease': req.headers['sysrelease'] || '13',
      'device_id': req.headers['device_id'] || '3f9a72b85e2ba4740a36bdd234b08a20',
      'cur_time': req.headers['cur_time'] || Date.now().toString(),
      'sign': req.headers['sign'] || '',
      'channel_code': req.headers['channel_code'] || 'filmbr_1001',
      'androidid': req.headers['androidid'] || '3f9a72b85e2ba4740a36bdd234b08a20',
      'is_vvv': '0',
      'is_language': 'pt',
      'is_display': 'GMT-03:00',
    };

    if (req.headers['token']) {
      headers['token'] = req.headers['token'];
    }

    let bodyData = '';
    if (req.body) {
      if (typeof req.body === 'string') {
        bodyData = req.body;
      } else if (Buffer.isBuffer(req.body)) {
        bodyData = req.body.toString('utf8');
      } else {
        bodyData = new URLSearchParams(req.body).toString();
      }
    }

    const remoteReq = https.request(
      targetUrl,
      {
        method: req.method,
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(bodyData),
        },
        timeout: 6000,
      },
      (remoteRes) => {
        const chunks = [];
        remoteRes.on('data', (chunk) => chunks.push(chunk));
        remoteRes.on('end', () => {
          const buf = Buffer.concat(chunks);
          res.setHeader('Content-Type', remoteRes.headers['content-type'] || 'text/plain; charset=utf-8');
          res.status(remoteRes.statusCode || 200).send(buf);
        });
      }
    );

    remoteReq.on('timeout', () => {
      remoteReq.destroy();
      res.status(504).json({ error: 'Gateway timeout from upstream' });
    });

    remoteReq.on('error', (err) => {
      res.status(502).json({ error: err.message });
    });

    if (bodyData) {
      remoteReq.write(bodyData);
    }
    remoteReq.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
