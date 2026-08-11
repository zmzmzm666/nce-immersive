/**
 * 查词服务
 * 优先使用用户配置的 AI（释义质量最高，可返回固定搭配），
 * 否则调用免费在线词典接口兜底（dictionaryapi.dev / 有道 / Google 翻译）。
 *
 * @module dictionary
 */

import { hasApiKey, lookupWordWithAI } from './ai.js';

async function fetchJSON(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function lookupFromDictionaryAPI(word) {
  const data = await fetchJSON(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`
  );
  const entry = Array.isArray(data) ? data[0] : null;
  if (!entry) return null;

  const phonetic =
    entry.phonetic ||
    entry.phonetics?.find((item) => item.text)?.text ||
    '';
  const meaning = entry.meanings?.[0] || null;
  return {
    phonetic,
    pos: meaning?.partOfSpeech || '',
    definition: meaning?.definitions?.[0]?.definition || '',
  };
}

async function lookupFromYoudao(word) {
  const data = await fetchJSON(
    `https://dict.youdao.com/suggest?num=5&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(word)}`
  );
  const entry = data?.data?.entries?.[0];
  if (!entry?.explain) return null;

  const explain = String(entry.explain);
  const match = explain.match(/^([a-z]+)\.\s*(.+)$/i);
  return {
    pos: match ? `${match[1]}.` : '',
    explain: match ? match[2] : explain,
  };
}

async function lookupFromGoogleTranslate(word) {
  const data = await fetchJSON(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(word)}`
  );
  const text = data?.[0]?.[0]?.[0];
  return text ? { translated: String(text) } : null;
}

/**
 * 在线查词（无 AI Key 时的兜底方案）
 * @returns {Promise<Object|null>}
 */
export async function lookupWordOnline(word) {
  const results = await Promise.allSettled([
    lookupFromDictionaryAPI(word),
    lookupFromYoudao(word),
    lookupFromGoogleTranslate(word),
  ]);

  const [dictResult, youdaoResult, googleResult] = results.map((r) =>
    r.status === 'fulfilled' ? r.value : null
  );

  const meaningParts = [];
  if (youdaoResult?.explain) meaningParts.push(youdaoResult.explain);
  if (googleResult?.translated) {
    const t = googleResult.translated.trim().toLowerCase();
    if (!meaningParts.some((item) => item.toLowerCase().includes(t))) {
      meaningParts.push(t);
    }
  }

  const result = {
    word,
    phonetic: dictResult?.phonetic || '',
    pos: youdaoResult?.pos || dictResult?.pos || '',
    meaning: meaningParts.join('；') || dictResult?.definition || '',
    phrases: [],
  };

  return result.meaning || result.phonetic ? result : null;
}

/**
 * 统一查词入口
 * @returns {Promise<{word, phonetic, pos, meaning, phrases, source}>}
 */
export async function lookupWord(word) {
  const normalized = String(word || '').trim().replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, '');
  if (!normalized) throw new Error('无效的单词');

  if (hasApiKey()) {
    try {
      const result = await lookupWordWithAI(normalized);
      return { ...result, source: 'ai' };
    } catch (error) {
      // AI 失败时回退到在线词典
      console.warn('AI lookup failed, fallback to online dictionary:', error);
    }
  }

  const online = await lookupWordOnline(normalized);
  if (online) {
    return { ...online, source: 'online' };
  }

  return {
    word: normalized,
    phonetic: '',
    pos: '',
    meaning: '',
    phrases: [],
    source: 'none',
  };
}
