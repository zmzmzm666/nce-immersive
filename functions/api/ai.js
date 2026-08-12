/**
 * Cloudflare Pages Function：AI 请求转发（解决 OpenCode 等服务的 CORS 限制）
 * 部署到 Cloudflare Pages 后，前端会自动通过 /api/ai 使用本函数。
 * 说明：Pages Functions 目录为项目根目录下的 functions/。
 */

import { handleRelay } from '../../api/relay-core.js';

export async function onRequestGet(context) {
  const params = new URL(context.request.url).searchParams;
  if (params.get('probe') === '1') {
    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ error: 'method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function onRequestPost(context) {
  let payload;
  try {
    payload = await context.request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const result = await handleRelay(payload);
  return new Response(result.body, {
    status: result.status,
    headers: { 'Content-Type': result.contentType || 'application/json' },
  });
}
