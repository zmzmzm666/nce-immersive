/**
 * 零依赖本地静态服务器
 * 用法：node serve.mjs [端口]
 */

import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRelay } from './api/relay-core.mjs';

const rootDir = resolve(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.argv[2] || process.env.PORT || 8787);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.lrc': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let pathname;
  let searchParams;
  try {
    const parsed = new URL(req.url, `http://${req.headers.host}`);
    pathname = decodeURIComponent(parsed.pathname);
    searchParams = parsed.searchParams;
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  // AI 转发接口（解决 OpenCode 等服务的 CORS 限制）
  if (pathname === '/api/ai') {
    if (req.method === 'GET' && searchParams.get('probe') === '1') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end('{"error":"method not allowed"}');
      return;
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) req.destroy();
    });
    req.on('end', async () => {
      let payload;
      try {
        payload = JSON.parse(raw || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid JSON body' }));
        return;
      }
      const result = await handleRelay(payload);
      res.writeHead(result.status, {
        'Content-Type': result.contentType || 'application/json',
      });
      res.end(result.body);
    });
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  let filePath = normalize(join(rootDir, pathname));
  if (!filePath.startsWith(rootDir + sep) && filePath !== rootDir) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  createReadStream(filePath).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`NCE server running at http://127.0.0.1:${port}`);
});
