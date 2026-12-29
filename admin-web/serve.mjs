// Local development server for the admin panel:  node admin-web/serve.mjs
// The API must allow this origin: CORS_ORIGINS=http://localhost:8082
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'],
  '/dataset.js': ['dataset.js', 'text/javascript'],
  '/config.js': ['config.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/sw.js': ['sw.js', 'text/javascript'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  ...Object.fromEntries(['icon-192', 'icon-512', 'icon-maskable-512', 'apple-touch-icon'].map((n) => [`/icons/${n}.png`, [`icons/${n}.png`, 'image/png']])) };

createServer(async (req, res) => {
  const file = files[(req.url ?? '/').split('?')[0]];
  if (!file) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': file[1] === 'image/png' ? file[1] : `${file[1]}; charset=utf-8`, 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' });
  res.end(await readFile(new URL(file[0], import.meta.url)));
}).listen(8082, '127.0.0.1', () => console.log('Admin panel: http://localhost:8082'));
