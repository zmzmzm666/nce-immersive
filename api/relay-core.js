/**
 * AI 请求转发核心逻辑
 * 用于解决部分 AI 服务商（如 OpenCode）不允许浏览器跨域直连（无 CORS 头）的问题。
 *
 * 安全说明：
 * - API Key 由浏览器在 Authorization 头中随请求发送，本服务只做转发、不落盘、不记录；
 * - 目标域名限制在允许列表内，防止被滥用为任意代理。
 */

const ALLOWED_HOSTS = [
  'opencode.ai',
  'api.openai.com',
  'api.deepseek.com',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.anthropic.com',
  'api.x.ai',
  'api.groq.com',
  'api.moonshot.cn',
  'api.minimax.chat',
  'dashscope.aliyuncs.com',
  'api.siliconflow.cn',
  'api.z.ai',
  'api.together.xyz',
  'api.mistral.ai',
  'api.cohere.ai',
];

export function isAllowedUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export function relayError(status, message) {
  return JSON.stringify({
    type: 'error',
    error: { type: 'RelayError', message },
  });
}

/**
 * 转发 AI 请求
 * @param {{url: string, method?: string, headers?: Object, body?: Object|string|null}} payload
 * @returns {Promise<{status: number, body: string, contentType: string}>}
 */
export async function handleRelay({ url, method = 'POST', headers = {}, body = null }) {
  if (!url || !isAllowedUrl(url)) {
    return {
      status: 400,
      body: relayError(400, '目标地址不在允许列表或不是 HTTPS 地址'),
      contentType: 'application/json',
    };
  }

  try {
    const response = await fetch(url, {
      method: String(method || 'POST').toUpperCase(),
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body:
        body === null || body === undefined
          ? undefined
          : typeof body === 'string'
            ? body
            : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text,
      contentType: response.headers.get('content-type') || 'application/json',
    };
  } catch (error) {
    return {
      status: 502,
      body: relayError(502, error.message || '转发请求失败'),
      contentType: 'application/json',
    };
  }
}
