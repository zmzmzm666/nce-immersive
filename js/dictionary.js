/**
 * 查词服务
 * 优先使用用户配置的 AI（释义质量最高，可返回固定搭配），
 * 否则调用免费在线词典接口兜底（dictionaryapi.dev / 有道 / Google 翻译）。
 *
 * @module dictionary
 */

import { hasApiKey, lookupWordWithAI } from './ai.js';

let localDictionaryPromise = null;

/**
 * 懒加载内置离线词典（data/dictionary.json）
 * 词典覆盖 NCE 四册课文出现的全部单词，加载失败时静默降级
 */
export function loadLocalDictionary() {
  if (!localDictionaryPromise) {
    localDictionaryPromise = fetch('data/dictionary.json')
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => (data && typeof data.words === 'object' ? data.words : {}))
      .catch((error) => {
        console.warn('Failed to load local dictionary:', error);
        localDictionaryPromise = null;
        return {};
      });
  }
  return localDictionaryPromise;
}

/**
 * 在本地词典中查找（含简单词形回退：-'s / -s 复数）
 */
function lookupLocal(dictionary, word) {
  if (!dictionary) return null;
  const candidates = [word, word.toLowerCase()];
  const lower = word.toLowerCase();
  if (lower.endsWith("'s") && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('s') && lower.length > 4) candidates.push(lower.slice(0, -1));
  if (lower.endsWith('ies') && lower.length > 5) candidates.push(`${lower.slice(0, -3)}y`);
  if (lower.endsWith('ed') && lower.length > 4) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('ing') && lower.length > 6) candidates.push(lower.slice(0, -3));

  for (const candidate of candidates) {
    const entry = dictionary[candidate];
    if (entry) {
      return {
        word,
        phonetic: entry[2] || '',
        pos: entry[0] || '',
        meaning: entry[1] || '',
        phrases: [],
        source: 'local',
      };
    }
  }
  return null;
}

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

  // 1) 已配置 AI：优先使用 AI（质量最高，可返回固定搭配）
  if (hasApiKey()) {
    try {
      const result = await lookupWordWithAI(normalized);
      if (result?.meaning) {
        return { ...result, source: 'ai' };
      }
    } catch (error) {
      // AI 失败时继续回退
      console.warn('AI lookup failed, fallback to online dictionary:', error);
    }
  }

  // 2) 内置离线词典（覆盖 NCE 四册全部课文单词，无网络也可用）
  const localResult = lookupLocal(await loadLocalDictionary(), normalized);
  if (localResult) {
    return localResult;
  }

  // 3) 在线词典兜底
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
