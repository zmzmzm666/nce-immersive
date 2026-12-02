/**
 * AI 服务
 * 前端直接调用 OpenAI 兼容的 Chat Completions API（OpenAI / DeepSeek 等），
 * API Key 仅保存在用户浏览器 localStorage（混淆存储），不经过任何自建后端。
 *
 * @module ai
 */

const SETTINGS_KEY = 'nce.settings';

export const DEFAULT_SETTINGS = {
  apiKey: '',
  apiBaseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  consecutiveCorrectThreshold: 3,
  reviewIntervalHours: 24,
};

/**
 * 简单的可逆混淆（非加密）。
 * 纯前端应用无法真正“加密”密钥——任何存到浏览器的数据用户自己都能读取，
 * 这里用 XOR + Base64 避免明文直存，防止误触/截屏泄露。
 */
const OBFUSCATE_SALT = 'nce-immersive-2026';

export function obfuscate(value) {
  if (!value) return '';
  const text = String(value);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) ^ OBFUSCATE_SALT.charCodeAt(i % OBFUSCATE_SALT.length);
    out += String.fromCharCode(code);
  }
  try {
    return btoa(unescape(encodeURIComponent(out)));
  } catch (error) {
    return btoa(out);
  }
}

export function deobfuscate(value) {
  if (!value) return '';
  try {
    const decoded = decodeURIComponent(escape(atob(value)));
    let out = '';
    for (let i = 0; i < decoded.length; i++) {
      const code = decoded.charCodeAt(i) ^ OBFUSCATE_SALT.charCodeAt(i % OBFUSCATE_SALT.length);
      out += String.fromCharCode(code);
    }
    return out;
  } catch (error) {
    return '';
  }
}

export function getSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      apiKey: parsed.apiKey ? deobfuscate(parsed.apiKey) : '',
    };
  } catch (error) {
    console.error('Failed to load settings:', error);
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  const next = {
    ...DEFAULT_SETTINGS,
    ...settings,
    apiKey: settings.apiKey ? obfuscate(settings.apiKey) : '',
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return true;
  } catch (error) {
    console.error('Failed to save settings:', error);
    return false;
  }
}

export function hasApiKey() {
  return Boolean(getSettings().apiKey);
}

// =========================================================================
// 同源转发（解决 OpenCode 等服务商不允许浏览器跨域直连的问题）
// =========================================================================

const RELAY_CANDIDATES = [
  '/api/ai', // 本地 serve.mjs / Vercel
  '/.netlify/functions/ai', // Netlify Functions
];

let relayState = { path: null, checkedAt: 0, probing: null };

/**
 * 探测可用的同源转发接口（结果缓存，避免每次请求都探测）
 * @returns {Promise<string|null>}
 */
async function detectRelayPath() {
  if (relayState.path) return relayState.path;
  if (relayState.probing) return relayState.probing;

  // 探测失败后 5 秒内不重复探测，之后自动重试（避免偶发失败被永久缓存）
  if (relayState.checkedAt && Date.now() - relayState.checkedAt < 5000) {
    return null;
  }
  relayState.checkedAt = Date.now();

  relayState.probing = (async () => {
    for (const candidate of RELAY_CANDIDATES) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const response = await fetch(`${candidate}?probe=1`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timer);
        if (response.ok) {
          relayState.path = candidate;
          break;
        }
      } catch {
        // 尝试下一个候选地址
      }
    }
    return relayState.path;
  })();

  try {
    return await relayState.probing;
  } finally {
    relayState.probing = null;
  }
}

async function postViaRelay(path, payload) {
  const response = await fetchWithTimeout(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, 120000);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`AI 请求失败（${response.status}）：${text.slice(0, 300)}`);
  }
  return text;
}

/** 带超时的 fetch，避免某些服务商无响应时一直挂起 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseCompletion(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error('AI 返回内容不是有效的 JSON');
  }
  const choice = data?.choices?.[0];
  const message = choice?.message || {};
  let content = '';
  if (typeof message.content === 'string') {
    content = message.content;
  } else if (Array.isArray(message.content)) {
    // 兼容新版 OpenAI 格式：content 可能是文本片段数组
    content = message.content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('');
  }
  if (!content) {
    const details = {
      finish_reason: choice?.finish_reason ?? null,
      model: data?.model ?? null,
      usage: data?.usage ?? null,
      hasReasoning: Boolean(message.reasoning_content || message.reasoning),
    };
    throw new Error(`AI 返回内容为空（${JSON.stringify(details)}）`);
  }
  return content;
}

/** 规范化 base URL，并返回候选 API 端点 */
function buildEndpoints(baseUrl) {
  const base = String(baseUrl || DEFAULT_SETTINGS.apiBaseUrl).trim().replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) {
    return [base];
  }
  if (base.endsWith('/v1')) {
    return [`${base}/chat/completions`];
  }
  return [`${base}/v1/chat/completions`, `${base}/chat/completions`];
}

/** 根据 API Base URL 推断 /models 地址 */
function buildModelsUrl(baseUrl) {
  const base = String(baseUrl || DEFAULT_SETTINGS.apiBaseUrl).trim().replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) {
    return `${base.slice(0, -'/chat/completions'.length)}/models`;
  }
  if (base.endsWith('/v1')) return `${base}/models`;
  return `${base}/v1/models`;
}

/**
 * 调用 Chat Completions API
 * @param {Array} messages - [{role, content}]
 * @param {Object} [options]
 * @returns {Promise<string>} 模型回复文本
 */
function buildRequestBody(settings, messages, options) {
  return {
    model: settings.model || DEFAULT_SETTINGS.model,
    messages,
    temperature: options.temperature ?? 0.3,
    max_tokens: options.maxTokens ?? 2000,
  };
}

export async function chat(messages, options = {}) {
  const settings = getSettings();
  if (!settings.apiKey) {
    throw new Error('请先在设置中配置 API Key');
  }

  const endpoints = buildEndpoints(settings.apiBaseUrl);
  const body = buildRequestBody(settings, messages, options);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${settings.apiKey}`,
  };
  let lastError = null;
  let corsIssue = false;
  let lastEndpoint = null;

  const attemptDirect = async (endpoint) => {
    const response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const responseBody = await response.text().catch(() => '');
      const error = new Error(`AI 请求失败（${response.status}）：${responseBody.slice(0, 300)}`);
      // 401/403 是鉴权问题，其余非 404 错误直接终止；404 继续尝试下一个端点
      if (response.status !== 404) error.fatal = true;
      throw error;
    }
    return parseCompletion(await response.text());
  };

  for (const endpoint of endpoints) {
    lastEndpoint = endpoint;
    try {
      return await attemptDirect(endpoint);
    } catch (error) {
      lastError = error;
      // 网络层错误通常是 CORS 拦截（请求根本没到达服务端）
      if (error instanceof TypeError) corsIssue = true;
      if (error.fatal) break;
    }
  }

  // 直连被 CORS 拦截时，自动走同源转发（/api/ai）
  if (corsIssue) {
    const relayPath = await detectRelayPath();
    if (relayPath) {
      try {
        const text = await postViaRelay(relayPath, {
          url: lastEndpoint,
          method: 'POST',
          headers,
          body,
        });
        return parseCompletion(text);
      } catch (error) {
        throw error;
      }
    }

    throw new Error(
      '浏览器无法直接调用该 AI 接口（被 CORS 拦截），且未检测到本站转发服务。' +
        '本地请用 `node serve.mjs` 启动，线上请部署 Vercel/Netlify 函数；' +
        '或换用支持浏览器直连的服务商（如 OpenAI / DeepSeek）。'
    );
  }

  // 空内容偶发：自动重试一次（部分网关/模型会间歇性返回空 choices）
  if (lastError?.message?.includes('AI 返回内容为空')) {
    try {
      if (corsIssue) {
        const relayPath = await detectRelayPath();
        if (relayPath) {
          return parseCompletion(
            await postViaRelay(relayPath, { url: lastEndpoint, method: 'POST', headers, body })
          );
        }
      }
      return await attemptDirect(lastEndpoint);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('AI 请求失败');
}

/**
 * 获取服务商可用模型列表（用于设置面板填充模型名）
 * @returns {Promise<string[]>}
 */
export async function fetchModels() {
  const settings = getSettings();
  if (!settings.apiKey) throw new Error('请先配置 API Key');

  const url = buildModelsUrl(settings.apiBaseUrl);
  const headers = { Authorization: `Bearer ${settings.apiKey}` };

  async function parseModels(text) {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.data)) throw new Error('模型列表格式不正确');
    return data.data.map((item) => item?.id).filter(Boolean);
  }

  try {
    const response = await fetchWithTimeout(url, { headers });
    if (!response.ok) {
      throw new Error(`获取模型列表失败（${response.status}）：${(await response.text()).slice(0, 200)}`);
    }
    return await parseModels(await response.text());
  } catch (error) {
    // CORS 被拦截时走同源转发
    if (error instanceof TypeError) {
      const relayPath = await detectRelayPath();
      if (relayPath) {
        const text = await postViaRelay(relayPath, {
          url,
          method: 'GET',
          headers,
        });
        return await parseModels(text);
      }
    }
    throw error;
  }
}

/**
 * 测试 AI 连接：发送最小请求，返回模型回复
 * @returns {Promise<string>}
 */
export async function testConnection() {
  const content = await chat(
    [{ role: 'user', content: '请只回复两个字：正常' }],
    { temperature: 0, maxTokens: 20 }
  );
  return content;
}

/** 从模型输出中提取 JSON（兼容 ```json 代码块） */
export function extractJSON(text) {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch (error) {
    return null;
  }
}

/**
 * 从 AI 批改文本中提取拼写错误（优先解析末尾 JSON，失败回退正则）
 * @returns {Array<{wrong: string, correct: string, sentence: string, translation: string}>}
 */
export function extractSpellingErrors(text) {
  if (!text) return [];
  const errors = [];

  const push = (wrong, correct, sentence = '', translation = '') => {
    const w = String(wrong || '').trim().toLowerCase();
    const c = String(correct || '').trim().toLowerCase();
    if (
      w &&
      c &&
      w !== c &&
      /^[a-z''-]+$/.test(w) &&
      /^[a-z''-]+$/.test(c)
    ) {
      const existing = errors.find((entry) => entry.correct === c);
      if (existing) {
        if (!existing.sentence && sentence) existing.sentence = String(sentence).trim();
        if (!existing.translation && translation) {
          existing.translation = String(translation).trim();
        }
        return;
      }
      errors.push({
        wrong: w,
        correct: c,
        sentence: String(sentence || '').trim(),
        translation: String(translation || '').trim(),
      });
    }
  };

  const json = extractJSON(text);
  if (Array.isArray(json?.spelling_errors)) {
    for (const entry of json.spelling_errors) {
      push(entry?.wrong, entry?.correct, entry?.sentence, entry?.translation);
    }
  }

  if (!errors.length) {
    const regex = /拼写错误[:：]\s*([A-Za-z''-]+)\s*(?:→|->|=>)\s*([A-Za-z''-]+)/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
      push(match[1], match[2]);
    }
  }

  return errors;
}

// =========================================================================
// AI 批改
// =========================================================================

export const CORRECTION_SYSTEM_PROMPT = `你是一位严厉但专业的英语语法教练。用户正在通过"回译法"学习英语，即看着中文译文，自己翻译成英文。

现在给你三段内容：
1. 中文原文（逐句）
2. 用户回译的英文（逐句）
3. 标准英文原文（逐句）

请按以下格式逐句输出批改结果：
---
句子 1：
用户译文：xxx
标准原文：xxx
错误类型：[语法错误 / 用词不当 / 语序问题 / 介词搭配 / 时态错误 / 拼写错误]
错误分析：用中文说明为什么错，以及正确的写法为什么更地道
修改建议：给出正确的写法
---
句子 2：
...（以此类推）

最后，给出一个**总体评价**（50字以内），指出用户最需要加强的一个方面（如"注意过去时态"）。

注意：如果某句完全正确，请直接输出"✅ 完全正确"，不需要强行挑错。
句子编号以第 4 段提供的序号为准（序号可能不从 1 开始），输出"句子 N："时必须使用该序号。`;

// 拼写错误提取补充要求（追加到批改提示词末尾）
export const CORRECTION_SPELLING_EXTRACT_REQUIREMENT = `

补充要求（拼写错误提取）：
- 如果某个错误属于拼写错误，请在对应句子块中额外输出一行：拼写错误：错误单词 → 正确单词
- 在全部批改内容结束后，单独输出一个 JSON 代码块（不要放在批改块内）：
  {"spelling_errors":[{"wrong":"错误单词","correct":"正确单词","sentence":"包含该错误拼写的完整用户原句","translation":"该原句对应的中文原文"}]}
- sentence 必须逐字引用用户原句，不要改写；translation 必须使用第 1 段提供的中文原文，不要自行翻译。
- 没有拼写错误时输出 {"spelling_errors":[]}；JSON 只用于提取，不需要额外解释。`;

export async function generateCorrection({ chinese, userEnglish, standardEnglish, indices }) {
  const count = Math.max(chinese.length, userEnglish.length, standardEnglish.length);
  const sentenceIndices =
    Array.isArray(indices) && indices.length === count
      ? indices
      : Array.from({ length: count }, (_, i) => i + 1);

  const formatList = (arr) =>
    (arr || []).map((s, i) => `句子 ${sentenceIndices[i] ?? i + 1}：${s || '(未填写)'}`).join('\n');

  const userContent = [
    '1. 中文原文（逐句）：',
    formatList(chinese),
    '',
    '2. 用户回译的英文（逐句）：',
    formatList(userEnglish),
    '',
    '3. 标准英文原文（逐句）：',
    formatList(standardEnglish),
    '',
    '4. 句子序号（与上面每条一一对应，输出"句子 N："时必须使用该序号）：',
    sentenceIndices.join('、'),
  ].join('\n');

  const result = await chat(
    [
      {
        role: 'system',
        content: CORRECTION_SYSTEM_PROMPT + CORRECTION_SPELLING_EXTRACT_REQUIREMENT,
      },
      { role: 'user', content: userContent },
    ],
    { temperature: 0.3, maxTokens: 8000 }
  );
  return result;
}

/**
 * 合并分块批改结果：
 * - 提取所有"句子 N："块，按原始顺序拼接
 * - 保留最后的"总体评价"
 * - 汇总各块的拼写错误（去重），并从显示文本中剔除 JSON 附录
 * @returns {{text: string, spellingErrors: Array<{wrong: string, correct: string}>}}
 */
export function mergeCorrectionChunks(chunks) {
  const sentenceBlocks = [];
  const otherBlocks = [];
  let summary = '';
  const spellingErrors = [];

  for (const chunk of chunks) {
    const blocks = String(chunk || '').split(/\n?\s*---\s*\n?/);
    for (const block of blocks) {
      const text = block.trim();
      if (!text) continue;
      if (/^句子\s*\d+/.test(text)) {
        sentenceBlocks.push(text);
      } else if (/总体评价/.test(text)) {
        summary = text;
      } else if (!/^\s*\{.*\}\s*$/s.test(text)) {
        otherBlocks.push(text);
      }
    }
    spellingErrors.push(...extractSpellingErrors(chunk));
  }

  const seen = new Set();
  const uniqueErrors = spellingErrors.filter((error) => {
    if (seen.has(error.correct)) return false;
    seen.add(error.correct);
    return true;
  });
sentenceBlocks.sort((a, b) => {
      const na = Number(/^句子\s*(\d+)/.exec(a)?.[1]);
      const nb = Number(/^句子\s*(\d+)/.exec(b)?.[1]);
      return (Number.isFinite(na) ? na : 0) - (Number.isFinite(nb) ? nb : 0);
    });

  const text = [
    ...sentenceBlocks.map((block) => `---\n${stripJsonFragments(block)}`),
    ...otherBlocks.map((block) => `---\n${stripJsonFragments(block)}`),
    summary ? `---\n${stripJsonFragments(summary)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { text, spellingErrors: uniqueErrors };
}

function looksLikeJsonCandidate(text) {
  const trimmed = String(text || '').trim();
  return trimmed.startsWith('{') && trimmed.endsWith('}') && /"spelling_errors"\s*:/.test(trimmed);
}

/** 删除文本中独立的 JSON 对象（平衡花括号，避免正则误删嵌套对象） */
function removeStandaloneSpellingJson(text) {
  let result = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '{') {
      let depth = 0;
      let j = i;
      let inString = false;
      let escaped = false;
      for (; j < text.length; j++) {
        const ch = text[j];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
        } else {
          if (ch === '"') inString = true;
          else if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
              j += 1;
              break;
            }
          }
        }
      }
      if (depth === 0 && looksLikeJsonCandidate(text.slice(i, j))) {
        i = j;
        continue;
      }
    }
    result += text[i];
    i += 1;
  }
  return result;
}

/** 从批改文本中剔除内嵌的 JSON 代码块 / spelling_errors 对象 */
export function stripJsonFragments(text) {
  let result = String(text || '');
  result = result.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (match, code) => {
    const trimmed = code.trim();
    if (/"spelling_errors"\s*:/.test(trimmed)) {
      return '';
    }
    return match;
  });
  result = removeStandaloneSpellingJson(result);
  return result.replace(/\n{3,}/g, '\n\n').trim();
}

// =========================================================================
// AI 回译总结
// =========================================================================

export const SUMMARY_SYSTEM_PROMPT = `你是一位专业且严厉的英语学习教练，精通"回译法"教学（看着中文译文，自己翻译成英文，再与标准原文对照）。

用户会给你他/她近期完成的多次回译练习记录，每条记录包含：课文标题、练习时间、逐句内容（中文原文 / 用户英文回译 / 标准英文原文），以及已有的 AI 逐句批改结果（可能没有）。

请基于这些真实记录，从整体角度做一次总结，严格按照以下结构输出：

## 总体表现
用 2-3 句话概括用户的整体水平：完成度、准确率、语言流畅度、常见错误的严重程度。

## ✅ 做得好的地方
列出 3-5 个具体优点，必须引用用户实际写出的句子作为证据（格式：优点说明 + 用户原句 + 标准原文对照）。

## ⚠️ 常见问题与薄弱点
按错误类型归类（语法错误 / 用词不当 / 语序问题 / 介词搭配 / 时态错误 / 拼写错误），统计每类出现的次数，并给出最典型的 1-2 个例子（用户原句 → 标准原文 → 为什么错）。

## 🎯 改进方向
给出 3-5 条可执行的具体建议，每条都要能直接落到下一次练习中（例如：练习某个时态、积累某类搭配、先写短句再合并等）。

## 📅 学习建议
针对当前的练习数量和频率，给出下一步安排建议（如每周练习次数、复习重点、如何利用生词本）。

要求：
- 全部用中文输出（必要的英文例句保留）；
- 只能引用用户实际写出的句子，禁止编造；
- 语气要鼓励但具体，指出问题要给出证据；
- 如果练习记录很少，就基于现有少量内容给出诚实的初步判断，不要强行套模板。`;

const MAX_SUMMARY_EXERCISES = 10;
const MAX_SUMMARY_SENTENCE_LENGTH = 200;
const MAX_SUMMARY_FEEDBACK_LENGTH = 800;

/**
 * 生成回译练习整体总结
 * @param {Array<Object>} exercises - 回译练习记录（dataService.listTranslations 的结果）
 * @param {Object} [options]
 * @param {number} [options.maxExercises] - 最多取最近多少条练习，避免请求体过大
 * @returns {Promise<string>} AI 总结文本
 */
export async function generateSummary(exercises, options = {}) {
  const maxExercises = options.maxExercises || MAX_SUMMARY_EXERCISES;
  const payload = (Array.isArray(exercises) ? exercises : [])
    .slice(0, maxExercises)
    .map((exercise) => ({
      lesson: exercise.lesson_title || exercise.lesson_id || '未知课文',
      time: exercise.completed_at || '',
      sentences: (Array.isArray(exercise.user_translations) ? exercise.user_translations : [])
        .filter((sentence) => sentence.userEnglish && String(sentence.userEnglish).trim())
        .map((sentence) => ({
          chinese: String(sentence.chinese || '').slice(0, MAX_SUMMARY_SENTENCE_LENGTH),
          userEnglish: String(sentence.userEnglish || '').slice(0, MAX_SUMMARY_SENTENCE_LENGTH),
          standardEnglish: String(sentence.standardEnglish || '').slice(0, MAX_SUMMARY_SENTENCE_LENGTH),
        })),
      aiFeedback: exercise.ai_feedback?.result
        ? stripJsonFragments(String(exercise.ai_feedback.result)).slice(0, MAX_SUMMARY_FEEDBACK_LENGTH)
        : '',
    }));

  const result = await chat(
    [
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      { role: 'user', content: `以下是用户的回译练习记录（JSON）：\n${JSON.stringify(payload)}` },
    ],
    { temperature: 0.3, maxTokens: 4000 }
  );
  return result;
}

// =========================================================================
// AI 查词
// =========================================================================

const LOOKUP_SYSTEM_PROMPT = `你是一本严谨的英汉词典。用户会给出一个英文单词，请返回严格的 JSON，不要输出任何其他内容。格式如下：
{
  "word": "英文单词",
  "phonetic": "音标（可空字符串）",
  "pos": "词性，如 n. / v. / adj. / adv. 等",
  "meaning": "中文释义，1-3 条，用分号分隔",
  "phrases": [
    { "phrase": "固定搭配或短语", "meaning": "中文释义", "example": "英文例句" }
  ]
}
如果单词不存在，返回 {"word":"...","phonetic":"","pos":"","meaning":"未找到该单词","phrases":[]}`;

export async function lookupWordWithAI(word) {
  const result = await chat(
    [
      { role: 'system', content: LOOKUP_SYSTEM_PROMPT },
      { role: 'user', content: `请查词：${word}` },
    ],
    { temperature: 0.2, maxTokens: 800 }
  );
  const parsed = extractJSON(result);
  if (!parsed) {
    throw new Error('AI 返回格式无法解析');
  }
  return {
    word: parsed.word || word,
    phonetic: parsed.phonetic || '',
    pos: parsed.pos || '',
    meaning: parsed.meaning || '',
    phrases: Array.isArray(parsed.phrases) ? parsed.phrases : [],
  };
}
