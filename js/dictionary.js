/**
 * 查词服务
 * 优先使用用户配置的 AI（释义质量最高，可返回固定搭配），
 * 否则调用免费在线词典接口兜底（dictionaryapi.dev / 有道 / Google 翻译）。
 *
 * @module dictionary
 */

import { hasApiKey, lookupWordWithAI } from './ai.js';

let localDictionaryPromise = null;
let wordFormsPromise = null;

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
 * 懒加载词形映射（变体 -> 原词，data/word-forms.json）
 */
export function loadWordForms() {
  if (!wordFormsPromise) {
    wordFormsPromise = fetch('data/word-forms.json')
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => (data && typeof data.forms === 'object' ? data.forms : {}))
      .catch((error) => {
        console.warn('Failed to load word forms:', error);
        wordFormsPromise = null;
        return {};
      });
  }
  return wordFormsPromise;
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

/**
 * 推导单词的原形（时态/复数/变体 -> 原词）
 * 优先词形映射表，其次常见后缀规则
 * @returns {string|null}
 */
export function findBaseWord(word, dictionary, forms) {
  const lower = String(word || '').toLowerCase();
  if (forms?.[lower] && forms[lower] !== lower) {
    return forms[lower];
  }

  const candidates = [];
  if (lower.endsWith("'s") && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('ies') && lower.length > 5) candidates.push(`${lower.slice(0, -3)}y`);
  if (lower.endsWith('es') && lower.length > 4) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('s') && lower.length > 4) candidates.push(lower.slice(0, -1));
  if (lower.endsWith('ing') && lower.length > 6) candidates.push(lower.slice(0, -3));
  if (lower.endsWith('ing') && lower.length > 6) candidates.push(`${lower.slice(0, -3)}e`);
  if (lower.endsWith('ed') && lower.length > 4) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('ed') && lower.length > 4) candidates.push(`${lower.slice(0, -2)}e`);
  if (lower.endsWith('ied') && lower.length > 5) candidates.push(`${lower.slice(0, -3)}y`);

  for (const candidate of candidates) {
    if (candidate !== lower && dictionary?.[candidate]) {
      return candidate;
    }
  }
  return null;
}

/** 从本地词典查询中文释义（供拼写生词入库使用） */
export async function lookupLocalMeaning(word) {
  const dictionary = await loadLocalDictionary();
  const lower = String(word || '').toLowerCase();
  const entry = dictionary[lower] || dictionary[word] || null;
  if (entry?.[1]) return entry[1];
  const base = findBaseWord(lower, dictionary, await loadWordForms());
  const baseEntry = base ? dictionary[base] : null;
  return baseEntry?.[1] || '';
}

/**
 * 把释义拆成逐义项的行。
 * 内置词典用字面量 \n 分隔不同词性的义项，AI/手动释义可能用真实换行。
 * @returns {string[]}
 */
export function splitMeaningLines(meaning) {
  return String(meaning || '')
    .split(/\\n|\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * 拼写题要展示的完整释义行：以词典全义项为准；
 * 生词本里存的释义（可能只有课文语境义）若词典里没有，补在最前面，避免丢信息。
 * @returns {string[]}
 */
export function fullMeaningLines(storedMeaning, dictionaryMeaning) {
  const lines = splitMeaningLines(dictionaryMeaning);
  const storedLines = splitMeaningLines(storedMeaning);
  if (!lines.length) return storedLines;
  const joined = lines.join(' ');
  const extra = storedLines.filter((line) => {
    // 存的释义常带词性前缀（如 "n. 银行"），去掉前缀再比对是否已被词典覆盖
    const core = line.replace(/^[a-z]+\.\s*/i, '').trim();
    return core && !joined.includes(core);
  });
  return [...extra, ...lines];
}

/** 编辑距离（Levenshtein） */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[m][n];
}

/**
 * 从本地词典找拼写相似词（编辑距离 <= maxDistance 或同首字母且长度差 <= 2）
 * @returns {Array<{word: string, meaning: string}>}
 */
export function findSpellingSimilarWords(dictionary, word, { limit = 8, maxDistance = 2 } = {}) {
  const target = String(word || '').toLowerCase();
  if (!dictionary || !target) return [];
  const scored = [];
  for (const [candidate, entry] of Object.entries(dictionary)) {
    if (candidate === target || !entry?.[1]) continue;
    const distance = levenshtein(target, candidate);
    const samePrefixAndLength = candidate[0] === target[0] && Math.abs(candidate.length - target.length) <= 2;
    if (distance <= maxDistance || samePrefixAndLength) {
      scored.push({ word: candidate, meaning: entry[1], distance });
    }
  }
  return scored
    .sort((a, b) => a.distance - b.distance || a.word.length - b.word.length)
    .slice(0, limit)
    .map(({ word, meaning }) => ({ word, meaning }));
}

/**
 * 从本地词典找释义关键词重合的词（近似近义词）
 * @returns {Array<{word: string, meaning: string}>}
 */
export function findMeaningOverlapWords(dictionary, meaning, { limit = 8 } = {}) {
  const target = String(meaning || '');
  if (!dictionary || !target) return [];

  const bigrams = new Set();
  const chars = target.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < chars.length - 1; i++) {
    bigrams.add(chars.slice(i, i + 2));
  }
  if (!bigrams.size) return [];

  const scored = [];
  for (const [word, entry] of Object.entries(dictionary)) {
    const candidateMeaning = entry?.[1];
    if (!candidateMeaning || candidateMeaning === target) continue;
    let score = 0;
    for (const bigram of bigrams) {
      if (candidateMeaning.includes(bigram)) score += 1;
    }
    if (score > 0) scored.push({ word, meaning: candidateMeaning, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.word.length - b.word.length)
    .slice(0, limit)
    .map(({ word, meaning }) => ({ word, meaning }));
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

  const [dictionary, forms] = await Promise.all([loadLocalDictionary(), loadWordForms()]);

  // 1) 已配置 AI：优先使用 AI（质量最高，可返回固定搭配）
  if (hasApiKey()) {
    try {
      const result = await lookupWordWithAI(normalized);
      if (result?.meaning) {
        return attachBaseWord({ ...result, source: 'ai' }, dictionary, forms);
      }
    } catch (error) {
      // AI 失败时继续回退
      console.warn('AI lookup failed, fallback to online dictionary:', error);
    }
  }

  // 2) 内置离线词典（覆盖 NCE 四册全部课文单词，无网络也可用）
  const localResult = lookupLocal(dictionary, normalized);
  if (localResult) {
    return attachBaseWord(localResult, dictionary, forms);
  }

  // 3) 在线词典兜底
  const online = await lookupWordOnline(normalized);
  if (online) {
    return attachBaseWord({ ...online, source: 'online' }, dictionary, forms);
  }

  const none = {
    word: normalized,
    phonetic: '',
    pos: '',
    meaning: '',
    phrases: [],
    source: 'none',
  };
  return attachBaseWord(none, dictionary, forms);
}

/** 给查词结果附加原词信息（时态/变体 -> 原词） */
function attachBaseWord(result, dictionary, forms) {
  const base = findBaseWord(result.word, dictionary, forms);
  if (!base || base === result.word.toLowerCase()) return result;
  const entry = dictionary[base];
  if (!entry?.[1]) return result;
  return {
    ...result,
    baseWord: {
      word: base,
      pos: entry[0] || '',
      meaning: entry[1] || '',
      phonetic: entry[2] || '',
      source: 'local',
    },
  };
}
