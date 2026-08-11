/**
 * Vercel Serverless Function：AI 请求转发（解决浏览器 CORS 限制）
 * 部署到 Vercel 后，前端会自动通过 /api/ai 转发无法直连的服务商请求。
 */

import { handleRelay } from './relay-core.mjs';

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query?.probe === '1') {
    res.status(200).json({ ok: true });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse((await readBody(req)) || '{}');
  } catch {
    res.status(400).json({ error: 'invalid JSON body' });
    return;
  }

  const result = await handleRelay(payload);
  res
    .status(result.status)
    .setHeader('Content-Type', result.contentType || 'application/json')
    .send(result.body);
}
