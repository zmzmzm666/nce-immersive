/**
 * 生成 NCE 内置离线词典 data/dictionary.json
 *
 * 原理：
 * 1. 下载 NCE1-4 的 book.json 与全部 .lrc 课文，提取出现的所有英文单词；
 * 2. 从 ECDICT（https://github.com/skywind3000/ECDICT）CSV 中为这些单词
 *    生成紧凑的离线词条（词性 + 中文释义 + 音标）。
 *
 * 用法：
 *   node scripts/build-dictionary.mjs <ecdict.csv 路径>
 *
 * 生成文件：
 *   data/dictionary.json
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'data', 'dictionary.json');

const BOOKS = ['NCE1', 'NCE2', 'NCE3', 'NCE4'].map((key) => ({
  key,
  url: `https://nce.mleo.site/${key}`,
}));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** 从 LRC 文本中提取英文单词 */
function extractWords(lrcText) {
  const words = new Set();
  const lines = String(lrcText || '').split('\n');
  for (const line of lines) {
    const match = line.match(/\]\s*(.+)$/);
    if (!match) continue;
    const english = match[1].split('|')[0] || '';
    const tokens = english.match(/[A-Za-z][A-Za-z''-]*/g) || [];
    for (let token of tokens) {
      token = token.toLowerCase().replace(/^['-]+|['-]+$/g, '');
      if (token.length >= 2) words.add(token);
    }
  }
  return words;
}

/** 下载某一册全部 LRC，返回单词集合 */
async function collectBookWords(book) {
  const bookJson = await fetchText(`${book.url}/book.json`);
  const data = JSON.parse(bookJson);
  const units = Array.isArray(data.units) ? data.units : [];
  console.log(`[${book.key}] ${units.length} 课，开始下载 LRC...`);

  const words = new Set();
  let loaded = 0;
  let failed = 0;

  for (let i = 0; i < units.length; i += 8) {
    const batch = units.slice(i, i + 8);
    const results = await Promise.allSettled(
      batch.map(async (unit) => {
        if (!unit.filename) return null;
        const lrc = await fetchText(`${book.url}/${unit.filename}.lrc`);
        return extractWords(lrc);
      })
    );
    results.forEach((result) => {
      if (result.status === 'fulfilled' && result.value) {
        result.value.forEach((word) => words.add(word));
        loaded += 1;
      } else {
        failed += 1;
        console.warn(`  下载失败：${result.reason?.message || 'unknown'}`);
      }
    });
    console.log(`[${book.key}] 已处理 ${Math.min(i + 8, units.length)}/${units.length}（成功 ${loaded}，失败 ${failed}）`);
    await sleep(200);
  }

  return words;
}

/** 简易 CSV 行解析（支持双引号包裹的字段） */
function parseCSVLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** 读取 ECDICT CSV，只为需要的单词生成词条 */
async function buildFromECDICT(csvPath, wantedWords) {
  const result = new Map();
  const forms = new Map();
  const stream = fs.createReadStream(csvPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let first = true;

  for await (const line of rl) {
    if (first) {
      first = false;
      continue;
    }
    const fields = parseCSVLine(line);
    if (fields.length < 5) continue;
    const word = (fields[0] || '').toLowerCase();
    if (!wantedWords.has(word)) continue;

    const phonetic = fields[1] || '';
    const definition = fields[2] || '';
    const translation = fields[3] || '';
    const pos = fields[4] || '';
    const exchange = fields[10] || '';
    const meaning = translation || definition;
    if (!meaning) continue;

    // 词形映射：变体 -> 原词（仅保留与 NCE 词表相关的行）
    const variantForms = parseExchange(exchange);
    if (wantedWords.has(word) || variantForms.some((form) => wantedWords.has(form))) {
      for (const form of variantForms) {
        const variant = form.toLowerCase();
        if (variant && variant !== word && !forms.has(variant)) {
          forms.set(variant, word);
        }
      }
    }

    if (!result.has(word)) {
      result.set(word, [pos, meaning, phonetic]);
    }
  }

  return { entries: result, forms };
}

/** 解析 ECDICT exchange 字段，如 "p:went/3:goes/d:gone/i:going" */
function parseExchange(exchange) {
  const forms = [];
  if (!exchange) return forms;
  let currentCode = null;
  for (const token of String(exchange).split('/')) {
    const idx = token.indexOf(':');
    if (idx !== -1) {
      const code = token.slice(0, idx);
      const value = token.slice(idx + 1);
      // 跳过 0/数字码：0 表示原型/lemma，是“原词 -> 变体”的反向噪声
      if (value && code !== '0' && !/^\d+$/.test(code)) {
        currentCode = code;
        forms.push(value);
      }
    } else if (currentCode && token) {
      // 同一词性下可能有多个变形（如 p:abided/abode）
      forms.push(token);
    }
  }
  return forms;
}

async function main() {
  const csvPath = process.argv[2];
  if (!csvPath || !fs.existsSync(csvPath)) {
    console.error('用法：node scripts/build-dictionary.mjs <ecdict.csv 路径>');
    process.exit(1);
  }

  console.log('1/3 收集 NCE 四册课文单词...');
  const allWords = new Set();
  for (const book of BOOKS) {
    try {
      const words = await collectBookWords(book);
      words.forEach((w) => allWords.add(w));
    } catch (error) {
      console.warn(`[${book.key}] 整册下载失败：${error.message}`);
    }
  }
  console.log(`共提取 ${allWords.size} 个不同单词`);

  console.log('2/3 从 ECDICT 匹配词条...');
  const { entries, forms } = await buildFromECDICT(csvPath, allWords);
  console.log(`匹配到 ${entries.size} 个词条`);
  console.log(`词形映射 ${forms.size} 条`);

  console.log('3/3 写入 data/dictionary.json ...');
  const payload = {
    version: 2,
    source: 'ECDICT (https://github.com/skywind3000/ECDICT)',
    updatedAt: new Date().toISOString(),
    words: Object.fromEntries(
      [...entries.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload));
  const size = fs.statSync(OUT_FILE).size;
  console.log(`✅ 已生成 ${OUT_FILE}（${(size / 1024).toFixed(1)} KB）`);

  const FORMS_FILE = path.join(ROOT, 'data', 'word-forms.json');
  fs.writeFileSync(
    FORMS_FILE,
    JSON.stringify({
      version: 1,
      source: 'ECDICT exchange 词形变形',
      updatedAt: new Date().toISOString(),
      forms: Object.fromEntries([...forms.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    })
  );
  const formsSize = fs.statSync(FORMS_FILE).size;
  console.log(`✅ 已生成 ${FORMS_FILE}（${(formsSize / 1024).toFixed(1)} KB）`);
}

main().catch((error) => {
  console.error('构建失败：', error);
  process.exit(1);
});
