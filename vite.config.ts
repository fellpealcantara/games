import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

function importApiModule(relPath: string) {
  const abs = path.resolve(process.cwd(), relPath);
  return import(pathToFileURL(abs).href);
}

function localVercelApiPlugin(): Plugin {
  const attachApiMiddleware = (middlewares: any) => {
    middlewares.use(async (req: any, res: any, next: any) => {
      const urlStr: string = req.url || '';

      // 1. Node-style Vercel handlers: /api/stream, /api/user
      const nodeRouteMap: Array<[RegExp, string]> = [
        [/^\/api\/stream(\?|$)/, 'api/stream.js'],
        [/^\/api\/user(\?|$)/, 'api/user.js'],
      ];

      for (const [regex, modulePath] of nodeRouteMap) {
        if (regex.test(urlStr)) {
          try {
            const mod = await importApiModule(modulePath);
            const fakeRes = {
              statusCode: 200,
              setHeader: (k: string, v: string) => res.setHeader(k, v),
              status(code: number) {
                this.statusCode = code;
                res.statusCode = code;
                return this;
              },
              json(obj: any) {
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify(obj));
              },
              send(body: any) {
                res.end(body);
              },
              end(body?: any) {
                res.end(body);
              },
            };
            await mod.default(req, fakeRes);
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err?.message || 'Local API error' }));
          }
          return;
        }
      }

      // 2. Edge-style Vercel handlers: /api/hls, /api/sub, /api/roms/*, /api/rom
      const edgeRouteMap: Array<[RegExp, string]> = [
        [/^\/api\/hls(\?|$)/, 'api/hls.js'],
        [/^\/api\/sub(\?|$)/, 'api/sub.js'],
        [/^\/api\/roms?\//, 'api/rom.js'],
        [/^\/api\/rom(\?|$)/, 'api/rom.js'],
      ];

      for (const [regex, modulePath] of edgeRouteMap) {
        if (regex.test(urlStr)) {
          try {
            const mod = await importApiModule(modulePath);
            const fullUrl = `http://${req.headers.host || 'localhost:3000'}${urlStr}`;
            const webHeaders = new Headers();
            for (const [k, v] of Object.entries(req.headers || {})) {
              if (typeof v === 'string') webHeaders.set(k, v);
              else if (Array.isArray(v)) webHeaders.set(k, v.join(', '));
            }
            const webReq = new Request(fullUrl, {
              method: req.method || 'GET',
              headers: webHeaders,
            });
            const webRes: Response = await mod.default(webReq);
            res.statusCode = webRes.status;
            webRes.headers.forEach((value, key) => {
              res.setHeader(key, value);
            });
            if (req.method === 'HEAD' || !webRes.body) {
              res.end();
              return;
            }
            const nodeStream = Readable.fromWeb(webRes.body as any);
            nodeStream.on('error', () => {
              if (!res.writableEnded) res.end();
            });
            nodeStream.pipe(res);
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err?.message || 'Local Edge API error' }));
          }
          return;
        }
      }

      next();
    });
  };

  return {
    name: 'local-vercel-api-handlers',
    configureServer(server) {
      attachApiMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachApiMiddleware(server.middlewares);
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load .env variables into process.env so local /api/user connects directly to Neon PostgreSQL
  const env = loadEnv(mode, process.cwd(), '');
  for (const [k, v] of Object.entries(env)) {
    if (!process.env[k]) process.env[k] = v;
  }
  return {
    plugins: [
      tailwindcss(),
      react(),
      localVercelApiPlugin(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 650,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom)[\\/]/ },
              { name: 'vendor-motion', test: /node_modules[\\/](motion|framer-motion)[\\/]/ },
              { name: 'vendor-hls', test: /node_modules[\\/]hls\.js[\\/]/ },
              { name: 'vendor-icons', test: /node_modules[\\/]lucide-react[\\/]/ },
            ],
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      proxy: {
        '/api/filmbr': {
          target: 'https://filmbr.i2s1n.com',
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/api\/filmbr/, ''),
          secure: false,
          headers: {
            'User-Agent': 'okhttp/3.14.9',
            'app_id': 'filmbr',
            'package_name': 'com.starshort.minishort',
            'version': '40000',
            'sys_platform': '2',
            'mob_mfr': 'samsung',
            'mobmodel': 'SM-G998B',
            'sysrelease': '13',
            'channel_code': 'filmbr_1001',
            'is_vvv': '0',
            'is_language': 'pt',
            'is_display': 'GMT-03:00',
          },
        },
      },
    },
  };
});
