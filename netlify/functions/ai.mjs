/**
 * Netlify Function：AI 请求转发（解决浏览器 CORS 限制）
 * 部署到 Netlify 后，前端会自动通过 /.netlify/functions/ai 转发。
 */

import { handleRelay } from '../../api/relay-core.mjs';

export default async function handler(event) {
  const params = event.queryStringParameters || {};

  if (event.httpMethod === 'GET' && params.probe === '1') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: '{"error":"method not allowed"}',
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: '{"error":"invalid JSON body"}',
    };
  }

  const result = await handleRelay(payload);
  return {
    statusCode: result.status,
    headers: { 'Content-Type': result.contentType || 'application/json' },
    body: result.body,
  };
}
