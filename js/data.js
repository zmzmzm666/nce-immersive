/**
 * 数据服务层
 * - Supabase 模式：正式后端（PostgreSQL + RLS），多端数据互通
 * - 本地演示模式：未配置 Supabase 时自动启用，数据存 localStorage
 *
 * @module data
 */

import { isSupabaseConfigured, SUPABASE_CONFIG } from './supabase-config.js';
import { lookupLocalMeaning } from './dictionary.js';
import { SessionTaskStore } from './sessionTask.js';

const LOCAL_KEYS = {
  session: 'nce.local.session',
  profile: 'nce.local.profile',
  vocabulary: 'nce.local.vocabulary',
  translations: 'nce.local.translations',
  summaries: 'nce.local.summaries',
};

const LOCAL_USER_ID = 'local-user';

let supabaseSDKPromise = null;

/**
 * 加载 Supabase SDK（优先本地内置 js/vendor/supabase.js，不依赖外网 CDN）
 * @returns {Promise<{createClient: Function}>}
 */
function loadSupabaseSDK() {
  if (window.supabase?.createClient) {
    return Promise.resolve(window.supabase);
  }
  if (supabaseSDKPromise) {
    return supabaseSDKPromise;
  }

  supabaseSDKPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'js/vendor/supabase.js';
    script.onload = () => {
      if (window.supabase?.createClient) {
        resolve(window.supabase);
      } else {
        supabaseSDKPromise = null;
        reject(new Error('Supabase SDK 加载失败，请刷新页面重试。'));
      }
    };
    script.onerror = () => {
      supabaseSDKPromise = null;
      reject(new Error('Supabase SDK 加载失败，请检查网络后重试。'));
    };
    document.head.appendChild(script);
  });

  return supabaseSDKPromise;
}

function readLocalJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    console.error(`Failed to read local data (${key}):`, error);
    return fallback;
  }
}

function writeLocalJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Failed to write local data (${key}):`, error);
    return false;
  }
}

function nowISO() {
  return new Date().toISOString();
}

/** user_state 还没在 SQL Editor 里建出来时，PostgREST / Postgres 会报这些错 */
function isMissingUserState(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || error || '');
  const status = Number(error?.status ?? error?.statusCode);
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST204') return true;
  if (status === 404 && /user_state/i.test(message)) return true;
  return /user_state/i.test(message) && /does not exist|schema cache|could not find|not found|relation/i.test(message);
}

/**
 * 把底层网络错误翻译成可读提示。
 * Supabase 免费项目长期不活跃会被暂停，暂停后 API 域名不再解析，
 * 浏览器只报 “Failed to fetch”，用户无从排查 —— 这里转成可操作的中文提示。
 */
function friendlyAuthError(error) {
  const message = String(error?.message || error || '');
  if (
    /failed to fetch|fetch failed|load failed|networkerror|network error|timed?\s?out/i.test(message)
  ) {
    return new Error(
      '无法连接 Supabase 服务器：项目可能已被暂停（免费版长期不活跃会暂停），' +
        '请到 supabase.com/dashboard 检查项目状态并恢复；也可能是当前网络不通，请稍后重试。'
    );
  }
  return error;
}

/**
 * 历史数据中可能已经存在重复生词（旧版本 Supabase 未做唯一约束）。
 * 展示层按“小写单词”去重，优先保留有释义、且状态更靠前的记录，避免用户看到重复卡片。
 */
function dedupeVocabulary(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const key = String(row.word || '').trim().toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, row);
      continue;
    }
    const score = (row.meaning ? 2 : 0) + (row.status === 'learning' ? 1 : 0);
    const existingScore = (existing.meaning ? 2 : 0) + (existing.status === 'learning' ? 1 : 0);
    if (score > existingScore) map.set(key, row);
  }
  return Array.from(map.values());
}

/**
 * 历史生词若没有释义，尝试用内置词典自动补齐，减少“暂无翻译/暂无释义”。
 * 另外给每条生词附上词典的完整释义 full_meaning（全部义项）：
 * 入库时存的 meaning 可能只有 AI 给的 1-3 条或课文语境义，拼写题要列全时用它。
 * 只附在展示层对象上，不回写数据库。
 */
async function fillMissingVocabularyMeanings(rows) {
  return Promise.all(
    (rows || []).map(async (row) => {
      const dictionaryMeaning = await lookupLocalMeaning(row.word || '');
      if (!dictionaryMeaning) return row;
      return {
        ...row,
        meaning: row.meaning || dictionaryMeaning,
        full_meaning: dictionaryMeaning,
      };
    })
  );
}

function toLocalDateKey(isoOrDate) {
  if (!isoOrDate) return null;
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    const raw = String(isoOrDate);
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function eachLocalDate(start, end) {
  const out = [];
  const cur = new Date(`${start}T12:00:00`);
  const last = new Date(`${end}T12:00:00`);
  while (cur <= last) {
    out.push(toLocalDateKey(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

function aggregateFeedbackErrors(translations) {
  const counts = new Map();
  const samples = new Map();

  const bump = (type, sample) => {
    const key = String(type || '未标注').trim() || '未标注';
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!samples.has(key) && sample) samples.set(key, sample);
  };

  for (const row of translations || []) {
    const text = row?.ai_feedback?.result;
    if (!text) continue;
    const blocks = String(text)
      .split(/\n?\s*---\s*\n?/)
      .map((b) => b.trim())
      .filter(Boolean);
    for (const block of blocks) {
      if (block.includes('完全正确') && !/错误类型/.test(block)) continue;
      const typeMatch = block.match(/错误类型\s*[:：]\s*([^\n]+)/);
      const userMatch = block.match(/用户译文\s*[:：]\s*([^\n]+)/);
      if (typeMatch) {
        const rawTypes = typeMatch[1].split(/[、,/，;；|]/).map((s) => s.trim()).filter(Boolean);
        for (const t of rawTypes) bump(t, userMatch?.[1]?.trim() || row.lesson_title || row.lesson_id);
      } else if (/错误|拼写|语法|时态|冠词|介词/.test(block)) {
        bump('其它/未结构化', userMatch?.[1]?.trim() || block.slice(0, 80));
      }
    }
    // 部分版本可能把 spellingErrors 挂在 ai_feedback 上
    if (Array.isArray(row?.ai_feedback?.spellingErrors)) {
      for (const err of row.ai_feedback.spellingErrors) {
        bump('拼写', `${err.wrong || '?'} → ${err.correct || '?'}`);
      }
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([type, count]) => ({
      type,
      count,
      sample: samples.get(type) || '',
    }));
}

function mdEscape(text) {
  return String(text ?? '').replace(/\r\n/g, '\n');
}

function buildAiReportMarkdown(json) {
  const { dateRange, exportedAt, user, overview, translations, vocabularyFocus, vocabularyAdded, summaries, errorSummary } =
    json;
  const lines = [];
  lines.push('# NCE 学习周报（供英语教官）');
  lines.push('');
  lines.push('> 供英语教官批改用，非迁移备份。');
  lines.push('');
  lines.push('## 1. 元信息');
  lines.push(`- 导出时间：${exportedAt}`);
  lines.push(`- 日期范围：${dateRange.start} ~ ${dateRange.end}（本地日，闭区间）`);
  lines.push(
    `- 用户：${user ? `${user.username || ''} <${user.email || user.id || ''}>` : '未知/未登录标识'}`
  );
  lines.push('- 站点备注：NCEWeb 沉浸学习 · AI 周报');
  lines.push('');
  lines.push('## 2. 完成概况');
  lines.push(`- 回译完成：${overview.translationCount} 篇/次`);
  if (overview.lessons?.length) {
    lines.push('- 课文列表：');
    for (const lesson of overview.lessons) {
      lines.push(
        `  - ${lesson.lesson_id || '?'} ${lesson.lesson_title || ''} @ ${lesson.completed_at || ''} ${
          lesson.has_ai_feedback ? '（已 AI 批改）' : '（未批改）'
        }`
      );
    }
  } else {
    lines.push('- 课文列表：无');
  }
  lines.push(
    `- 生词：范围内新增 ${overview.vocabularyAdded}；当前总量状态 learning=${overview.vocabularyStatusTotals.learning}, review=${overview.vocabularyStatusTotals.review}, eliminated=${overview.vocabularyStatusTotals.eliminated}`
  );
  lines.push(`- AI summaries：${overview.summaryCount} 条`);
  lines.push(
    `- 缺口日期（范围内无回译）：${
      overview.gapDays?.length ? overview.gapDays.join(', ') : '无'
    }`
  );
  lines.push('');
  lines.push('## 3. 回译明细');
  if (!translations?.length) {
    lines.push('（本区间无回译记录）');
  } else {
    translations.forEach((row, idx) => {
      lines.push(`### 3.${idx + 1} ${row.lesson_title || row.lesson_id || '未命名'} (${row.completed_at || ''})`);
      const sentences = Array.isArray(row.user_translations) ? row.user_translations : [];
      sentences.forEach((s, i) => {
        lines.push(`- 句 ${i + 1}`);
        lines.push(`  - 中文：${mdEscape(s.chinese || s.zh || '')}`);
        lines.push(`  - 用户英文：${mdEscape(s.userEnglish || s.en || '')}`);
        lines.push(`  - 参考英文：${mdEscape(s.standardEnglish || s.reference || '')}`);
      });
      if (row.ai_feedback?.result) {
        lines.push('- AI 批改：');
        lines.push('```');
        lines.push(mdEscape(row.ai_feedback.result));
        lines.push('```');
      } else {
        lines.push('- AI 批改：无');
      }
      lines.push('');
    });
  }
  lines.push('## 4. 错误汇总（高频）');
  if (!errorSummary?.length) {
    lines.push('（无结构化错误标签；可能尚未 AI 批改）');
  } else {
    for (const item of errorSummary) {
      lines.push(`- **${item.type}** × ${item.count}${item.sample ? ` —— 例：${item.sample}` : ''}`);
    }
  }
  lines.push('');
  lines.push('## 5. 生词（新增 / learning / spelling）');
  const vocabLines = [];
  const seen = new Set();
  for (const row of [...(vocabularyAdded || []), ...(vocabularyFocus || [])]) {
    const key = String(row.word || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    vocabLines.push(
      `- ${row.word} | ${row.meaning || ''} | status=${row.status || ''} focus=${row.focus || ''} | lesson=${row.source_lesson || ''} | added=${row.added_at || ''}`
    );
  }
  lines.push(vocabLines.length ? vocabLines.join('\n') : '（无）');
  lines.push('');
  lines.push('## 6. AI Summaries');
  if (!summaries?.length) {
    lines.push('（无）');
  } else {
    summaries.forEach((row, i) => {
      lines.push(`### summary ${i + 1} (${row.created_at || ''})`);
      lines.push(mdEscape(row.summary || ''));
      lines.push('');
    });
  }
  lines.push('');
  lines.push('## 7. 一次任务进度');
  const tasks = json.tasks || {};
  const describeTask = (task) => {
    if (!task) return '（无）';
    const flag = (v) => (v ? '✅' : '⬜');
    return [
      `- 第 ${task.number} 次任务（新概念二）：阅读第 ${task.readLesson} 课 ${flag(task.readDone)}｜回译第 ${task.translateLesson} 课 ${flag(task.translateDone)}｜弱项训练 ${flag(task.drillDone)}${task.completedAt ? `｜完成于 ${task.completedAt}` : ''}`,
    ].join('\n');
  };
  lines.push(describeTask(tasks.currentTask));
  const history = tasks.taskHistory || [];
  if (history.length) {
    lines.push('- 已完成并归档的任务：');
    history.forEach((task) => lines.push(`  ${describeTask(task)}`));
  }
  lines.push('');

  lines.push('## 8. 阅读理解题（未批改，请英语教官判题）');
  const comprehensionList = [];
  if (tasks.currentTask?.comprehension) comprehensionList.push(tasks.currentTask.comprehension);
  history.forEach((task) => {
    if (task.comprehension) comprehensionList.push(task.comprehension);
  });
  const comprehensionInRange = comprehensionList.filter((c) => inLocalRange(c.submittedAt, dateRange));
  if (!comprehensionInRange.length) {
    lines.push('（无）');
  } else {
    comprehensionInRange.forEach((c) => {
      lines.push(`### ${c.lessonId}（${c.submittedAt || ''}）`);
      (c.answers || []).forEach((a, i) => {
        lines.push(`${i + 1}. ${a.prompt}`);
        lines.push(`   - 回答：${mdEscape(a.answer || '（未作答）')}`);
      });
      lines.push('');
    });
  }
  lines.push('');

  lines.push('## 9. 弱项训练记录');
  const drills = (tasks.drillLog || []).filter((d) => inLocalRange(d.at, dateRange));
  if (!drills.length) {
    lines.push('（无）');
  } else {
    drills.forEach((d, i) => {
      lines.push(`### 第 ${i + 1} 组（${d.at || ''}${d.taskNumber ? `，任务 ${d.taskNumber}` : ''}）：答对 ${d.correct} / ${d.total}`);
      (d.items || []).forEach((item) => {
        const mark = item.correct ? '✅' : item.skipped ? '⏭️' : '❌';
        lines.push(`- ${mark} [${item.category || ''}] ${item.prompt} ｜ 你的答案：${item.skipped ? '（跳过）' : item.userAnswer || ''} ｜ 参考：${item.expected || ''}`);
      });
      lines.push('');
    });
  }
  lines.push('');

  lines.push('## 10. 弱项训练题统计');
  const itemStats = tasks.drillItemStats?.items || {};
  const statRows = Object.entries(itemStats).filter(([, stat]) => stat && stat.attempts);
  if (!statRows.length) {
    lines.push('（无）');
  } else {
    statRows
      .sort((a, b) => (b[1].wrong || 0) - (a[1].wrong || 0) || String(a[0]).localeCompare(String(b[0])))
      .forEach(([id, stat]) => {
        lines.push(
          `- ${id}：做了 ${stat.attempts} 次，错 ${stat.wrong || 0} 次，连对 ${stat.streak || 0}，最近 ${stat.lastSeen || '—'}`
        );
      });
  }
  lines.push('');
  return lines.join('\n');
}

function inLocalRange(iso, dateRange) {
  if (!dateRange) return true;
  const day = toLocalDateKey(iso);
  return Boolean(day) && day >= dateRange.start && day <= dateRange.end;
}


export class DataService {
  constructor() {
    this.mode = isSupabaseConfigured() ? 'supabase' : 'local';
    this.client = null;
    this.user = null;
  }

  /** 初始化并返回当前会话用户（未登录时为 null） */
  async init() {
    // 在 Supabase SDK 消费 URL 之前先检测是否为“找回密码”回跳
    const recovery = this.detectRecoveryFlow();

    if (this.mode === 'local') {
      const session = readLocalJSON(LOCAL_KEYS.session, null);
      if (session) {
        this.user = { id: LOCAL_USER_ID, email: session.email, username: session.username };
      }
      return { mode: this.mode, user: this.user, recovery: false };
    }

    try {
      const client = await this.getSupabaseClient();
      const { data } = await client.auth.getSession();
      const session = data?.session;
      if (session?.user) {
        const profile = await this.fetchProfile(session.user.id);
        this.user = {
          id: session.user.id,
          email: session.user.email,
          username: profile?.username || session.user.email?.split('@')[0] || '用户',
        };
      } else {
        this.user = null;
      }
    } catch (error) {
      console.error('Failed to restore Supabase session:', error);
      this.user = null;
    }
    return { mode: this.mode, user: this.user, recovery: recovery && Boolean(this.user) };
  }

  /**
   * 检测当前 URL 是否来自“密码重置邮件”的回跳链接。
   * - 隐式流（默认）：#access_token=...&type=recovery
   * - 兜底：查询参数带 recovery=1（若邮件模板/流程变化）
   */
  detectRecoveryFlow() {
    try {
      const hash = window.location.hash || '';
      const params = new URLSearchParams(window.location.search);
      return /(^|&)type=recovery(&|$)/i.test(hash.replace(/^#/, '')) || params.get('recovery') === '1';
    } catch {
      return false;
    }
  }

  /** 动态加载 Supabase SDK（仅在使用正式后端时引入，避免 CDN 阻塞本地模式） */
  async getSupabaseClient() {
    if (this.client) return this.client;
    try {
      const supabase = await loadSupabaseSDK();
      const { createClient } = supabase;
      this.client = createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true },
      });
      return this.client;
    } catch (error) {
      throw error;
    }
  }

  async fetchProfile(userId) {
    try {
      const client = await this.getSupabaseClient();
      const { data, error } = await client
        .from('profiles')
        .select('id, username')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    } catch (error) {
      console.error('Failed to fetch profile:', error);
      return null;
    }
  }

  // =========================================================================
  // 认证
  // =========================================================================

  async signUp({ email, password, username }) {
    if (this.mode === 'local') {
      const existing = readLocalJSON(LOCAL_KEYS.profile, null);
      if (existing) {
        throw new Error('本地演示模式已存在账号，请直接登录或清空浏览器数据。');
      }
      const profile = { email, username: username || email.split('@')[0], createdAt: nowISO() };
      writeLocalJSON(LOCAL_KEYS.profile, profile);
      writeLocalJSON(LOCAL_KEYS.vocabulary, []);
      writeLocalJSON(LOCAL_KEYS.translations, []);
      writeLocalJSON(LOCAL_KEYS.summaries, []);
      this.user = { id: LOCAL_USER_ID, email, username: profile.username };
      writeLocalJSON(LOCAL_KEYS.session, { email, username: profile.username });
      return { user: this.user };
    }

    const client = await this.getSupabaseClient();
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        data: { username },
        // 确认邮件里的链接跳回“当前站点”，本地/线上自动适配
        emailRedirectTo: `${window.location.origin}/`,
      },
    });
    if (error) throw error;

    const authUser = data.user;
    if (!authUser) throw new Error('注册失败，请稍后重试。');

    // 立即写入 profile（同时依赖数据库触发器兜底）
    if (data.session) {
      await client.from('profiles').upsert(
        { id: authUser.id, username },
        { onConflict: 'id' }
      );
      this.user = {
        id: authUser.id,
        email: authUser.email,
        username,
      };
      return { user: this.user };
    }

    // 邮箱确认模式：注册成功但未自动登录
    return { confirmationRequired: true, email };
  }

  async signIn({ email, password }) {
    if (this.mode === 'local') {
      const profile = readLocalJSON(LOCAL_KEYS.profile, null);
      if (!profile) {
        throw new Error('本地演示模式尚未注册账号，请先注册。');
      }
      if (profile.email !== email) {
        throw new Error('邮箱与本地账号不匹配。');
      }
      // 本地模式密码仅做基础校验：注册时未保存明文密码
      this.user = { id: LOCAL_USER_ID, email, username: profile.username };
      writeLocalJSON(LOCAL_KEYS.session, { email, username: profile.username });
      return { user: this.user };
    }

    const client = await this.getSupabaseClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const authUser = data.user;
    const profile = await this.fetchProfile(authUser.id);
    this.user = {
      id: authUser.id,
      email: authUser.email,
      username: profile?.username || authUser.email?.split('@')[0] || '用户',
    };
    return { user: this.user };
  }

  async signOut() {
    if (this.mode === 'local') {
      // 本地演示模式不清理数据，仅退出登录
      localStorage.removeItem(LOCAL_KEYS.session);
      this.user = null;
      return;
    }
    const client = await this.getSupabaseClient();
    await client.auth.signOut();
    this.user = null;
  }

  /** 发送密码重置邮件（Supabase Auth 邮箱验证找回密码） */
  async resetPasswordForEmail(email) {
    if (this.mode === 'local') {
      throw new Error('本地体验模式不保存密码，无需找回。如需重新注册，可清除浏览器站点数据。');
    }
    const client = await this.getSupabaseClient();
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/`,
    });
    if (error) throw error;
    return true;
  }

  /** 已通过重置邮件验证后，设置新密码 */
  async updatePassword(password) {
    if (this.mode === 'local') {
      throw new Error('本地体验模式不支持重置密码。');
    }
    const client = await this.getSupabaseClient();
    const { error } = await client.auth.updateUser({ password });
    if (error) throw error;
    return true;
  }

  async getSession() {
    if (this.mode === 'local') {
      return this.user
        ? { user: this.user }
        : null;
    }
    try {
      const client = await this.getSupabaseClient();
      const { data } = await client.auth.getSession();
      if (data?.session?.user) {
        const profile = await this.fetchProfile(data.session.user.id);
        return {
          user: {
            id: data.session.user.id,
            email: data.session.user.email,
            username: profile?.username || data.session.user.email?.split('@')[0] || '用户',
          },
        };
      }
      return null;
    } catch (error) {
      console.error('Failed to get session:', error);
      return null;
    }
  }

  /** 直接进入本地演示模式（无需注册） */
  async enterDemoMode() {
    if (this.mode !== 'local') {
      throw new Error('已配置 Supabase，请使用邮箱注册/登录。');
    }
    const session = {
      email: 'local@demo.local',
      username: '本地用户',
      demo: true,
    };
    writeLocalJSON(LOCAL_KEYS.session, session);
    writeLocalJSON(LOCAL_KEYS.vocabulary, readLocalJSON(LOCAL_KEYS.vocabulary, []));
    writeLocalJSON(LOCAL_KEYS.translations, readLocalJSON(LOCAL_KEYS.translations, []));
    writeLocalJSON(LOCAL_KEYS.summaries, readLocalJSON(LOCAL_KEYS.summaries, []));
    this.user = { id: LOCAL_USER_ID, email: session.email, username: session.username };
    return this.user;
  }

  // =========================================================================
  // 生词本
  // =========================================================================

  async listVocabulary() {
    if (this.mode === 'local') {
      return await fillMissingVocabularyMeanings(
        dedupeVocabulary(readLocalJSON(LOCAL_KEYS.vocabulary, []))
      );
    }
    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('vocabulary')
      .select('*')
      .order('added_at', { ascending: false });
    if (error) throw error;
    return await fillMissingVocabularyMeanings(dedupeVocabulary(data || []));
  }

  async addVocabulary(entry) {
    const word = String(entry.word || '').trim();
    const meaning = String(entry.meaning || '').trim();
    const contextSentence = String(entry.context_sentence || '').trim();
    const contextTranslation = String(entry.context_translation || '').trim();
    if (!word) throw new Error('单词不能为空。');

    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.vocabulary, []);
      const index = rows.findIndex(
        (row) => String(row.word).toLowerCase() === word.toLowerCase()
      );
      if (index !== -1) {
        if (entry.focus !== 'spelling') throw new Error('该单词已在生词本中。');
        const current = rows[index];
        const updated = {
          ...current,
          meaning: current.meaning || meaning,
          focus: 'spelling',
          context_sentence: contextSentence || current.context_sentence || '',
          context_translation: contextTranslation || current.context_translation || '',
        };
        rows[index] = updated;
        writeLocalJSON(LOCAL_KEYS.vocabulary, rows);
        return updated;
      }
      const row = {
        id: crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random()}`,
        user_id: LOCAL_USER_ID,
        word,
        meaning,
        source_lesson: entry.source_lesson || '',
        added_at: entry.added_at || nowISO(),
        status: 'learning',
        consecutive_correct: 0,
        last_reviewed_at: null,
        eliminated_at: null,
        focus: entry.focus || 'all',
        context_sentence: contextSentence,
        context_translation: contextTranslation,
      };
      rows.unshift(row);
      writeLocalJSON(LOCAL_KEYS.vocabulary, rows);
      return row;
    }

    const client = await this.getSupabaseClient();
    const userId = this.user?.id;
    if (!userId) throw new Error('请先登录。');
    // 先做应用层防重，避免并发/历史重复继续新增；数据库唯一索引兜底
    const { data: existing, error: queryError } = await client
      .from('vocabulary')
      .select('*')
      .eq('user_id', userId)
      .ilike('word', word);
    if (queryError) throw queryError;
    if (existing && existing.length) {
      if (entry.focus !== 'spelling') throw new Error('该单词已在生词本中。');
      const current = existing[0];
      const patch = {
        meaning: current.meaning || meaning,
        focus: 'spelling',
        context_sentence: contextSentence || current.context_sentence || '',
        context_translation: contextTranslation || current.context_translation || '',
      };
      const { data: updated, error: updateError } = await client
        .from('vocabulary')
        .update(patch)
        .eq('id', current.id)
        .select()
        .single();
      if (updateError) {
        // 数据库还没执行最新 schema 时优雅降级：至少保留拼写生词身份
        if (updateError.code === 'PGRST204' || /context_/.test(updateError.message || '')) {
          const { data: fallbackUpdated, error: fallbackUpdateError } = await client
            .from('vocabulary')
            .update({ meaning: current.meaning || meaning, focus: 'spelling' })
            .eq('id', current.id)
            .select()
            .single();
          if (fallbackUpdateError) throw fallbackUpdateError;
          return fallbackUpdated;
        }
        throw updateError;
      }
      return updated;
    }

    const { data, error } = await client
      .from('vocabulary')
      .insert({
        word,
        meaning,
        source_lesson: entry.source_lesson || '',
        focus: entry.focus || 'all',
        context_sentence: contextSentence,
        context_translation: contextTranslation,
      })
      .select()
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new Error('该单词已在生词本中。');
      }
      // 数据库还没执行最新 schema 时优雅降级：先保证生词能正常入库
      if (error.code === 'PGRST204' || /context_/.test(error.message || '')) {
        const { data: fallback, error: fallbackError } = await client
          .from('vocabulary')
          .insert({
            word,
            meaning,
            source_lesson: entry.source_lesson || '',
            focus: entry.focus || 'all',
          })
          .select()
          .single();
        if (fallbackError) {
          if (fallbackError.code === '23505') {
            throw new Error('该单词已在生词本中。');
          }
          throw fallbackError;
        }
        return fallback;
      }
      throw error;
    }
    return data;
  }

  async updateVocabulary(id, patch) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.vocabulary, []);
      const index = rows.findIndex((row) => row.id === id);
      if (index === -1) throw new Error('未找到该生词。');
      rows[index] = { ...rows[index], ...patch };
      writeLocalJSON(LOCAL_KEYS.vocabulary, rows);
      return rows[index];
    }
    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('vocabulary')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async removeVocabulary(id) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.vocabulary, []);
      writeLocalJSON(
        LOCAL_KEYS.vocabulary,
        rows.filter((row) => row.id !== id)
      );
      return;
    }
    const client = await this.getSupabaseClient();
    const { error } = await client.from('vocabulary').delete().eq('id', id);
    if (error) throw error;
  }

  // =========================================================================
  // 回译练习
  // =========================================================================

  async listTranslations() {
    if (this.mode === 'local') {
      return readLocalJSON(LOCAL_KEYS.translations, []);
    }
    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('translation_exercises')
      .select('*')
      .order('completed_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async addTranslation(record) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.translations, []);
      const row = {
        id: crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random()}`,
        user_id: LOCAL_USER_ID,
        lesson_id: record.lesson_id,
        lesson_title: record.lesson_title || '',
        completed_at: record.completed_at || nowISO(),
        user_translations: record.user_translations || [],
        ai_feedback: record.ai_feedback || null,
      };
      rows.unshift(row);
      writeLocalJSON(LOCAL_KEYS.translations, rows);
      return row;
    }

    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('translation_exercises')
      .insert({
        lesson_id: record.lesson_id,
        lesson_title: record.lesson_title || '',
        user_translations: record.user_translations || [],
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async updateTranslation(id, patch) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.translations, []);
      const index = rows.findIndex((row) => row.id === id);
      if (index === -1) throw new Error('未找到该回译记录。');
      rows[index] = { ...rows[index], ...patch };
      writeLocalJSON(LOCAL_KEYS.translations, rows);
      return rows[index];
    }
    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('translation_exercises')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async removeTranslation(id) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.translations, []);
      writeLocalJSON(
        LOCAL_KEYS.translations,
        rows.filter((row) => row.id !== id)
      );
      return;
    }
    const client = await this.getSupabaseClient();
    const { error } = await client.from('translation_exercises').delete().eq('id', id);
    if (error) throw error;
  }

  // =========================================================================
  // AI 总结记录
  // =========================================================================

  async listSummaries() {
    if (this.mode === 'local') {
      return readLocalJSON(LOCAL_KEYS.summaries, []);
    }
    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('ai_summaries')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async addSummary(record) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.summaries, []);
      const row = {
        id: crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random()}`,
        user_id: LOCAL_USER_ID,
        summary: record.summary || '',
        exercise_count: record.exercise_count || 0,
        created_at: record.created_at || nowISO(),
      };
      rows.unshift(row);
      writeLocalJSON(LOCAL_KEYS.summaries, rows);
      return row;
    }

    const client = await this.getSupabaseClient();
    const { data, error } = await client
      .from('ai_summaries')
      .insert({
        summary: record.summary || '',
        exercise_count: record.exercise_count || 0,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async removeSummary(id) {
    if (this.mode === 'local') {
      const rows = readLocalJSON(LOCAL_KEYS.summaries, []);
      writeLocalJSON(
        LOCAL_KEYS.summaries,
        rows.filter((row) => row.id !== id)
      );
      return;
    }
    const client = await this.getSupabaseClient();
    const { error } = await client.from('ai_summaries').delete().eq('id', id);
    if (error) throw error;
  }

  // =========================================================================
  // 一次任务进度（跨设备）。表不存在或离线时返回标记，调用方继续用本地数据。
  // =========================================================================

  async loadSessionState() {
    if (this.mode !== 'supabase' || !this.user?.id) return { skipped: true };
    try {
      const client = await this.getSupabaseClient();
      const { data, error } = await client
        .from('user_state')
        .select('payload, updated_at')
        .eq('user_id', this.user.id)
        .maybeSingle();
      if (error) {
        if (isMissingUserState(error)) return { unavailable: true };
        console.error('Failed to load session state:', error);
        return { offline: true };
      }
      return { payload: data?.payload ?? null, updatedAt: data?.updated_at ?? null };
    } catch (error) {
      if (isMissingUserState(error)) return { unavailable: true };
      console.error('Failed to load session state:', error);
      return { offline: true };
    }
  }

  async saveSessionState(payload) {
    if (this.mode !== 'supabase' || !this.user?.id) return { skipped: true };
    try {
      const client = await this.getSupabaseClient();
      const { error } = await client.from('user_state').upsert(
        {
          user_id: this.user.id,
          payload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (error) {
        if (isMissingUserState(error)) return { unavailable: true };
        console.error('Failed to save session state:', error);
        return { offline: true };
      }
      return { ok: true };
    } catch (error) {
      if (isMissingUserState(error)) return { unavailable: true };
      console.error('Failed to save session state:', error);
      return { offline: true };
    }
  }

  // =========================================================================
  // 数据导入 / 导出
  // =========================================================================

  /** 周报带上的一次任务进度。已登录时先和云端合并，失败则用本机已有数据。 */
  async exportTaskSnapshot() {
    const taskStore = new SessionTaskStore({ dataService: this });
    try {
      await taskStore.sync();
    } catch (error) {
      console.error('导出前同步一次任务失败', error);
    }
    return taskStore.exportSnapshot();
  }

  /**
   * 按本地日期闭区间导出「给 AI / 英语教官」的周报。
   * @param {{ startDate: string, endDate: string }} range - YYYY-MM-DD
   * @returns {Promise<{ markdown: string, json: object, filenameBase: string }>}
   */
  async exportAiReport({ startDate, endDate }) {
    const start = String(startDate || '').trim();
    const end = String(endDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      throw new Error('请选择有效的起始/结束日期。');
    }
    if (start > end) {
      throw new Error('起始日期不能晚于结束日期。');
    }

    const [vocabulary, translations, summaries] = await Promise.all([
      this.listVocabulary(),
      this.listTranslations(),
      this.listSummaries(),
    ]);

    const inRange = (iso) => {
      const day = toLocalDateKey(iso);
      return day && day >= start && day <= end;
    };

    const translationsInRange = (translations || [])
      .filter((row) => inRange(row.completed_at || row.created_at))
      .sort((a, b) => String(a.completed_at || '').localeCompare(String(b.completed_at || '')));

    const vocabAddedInRange = (vocabulary || []).filter((row) =>
      inRange(row.added_at || row.created_at)
    );

    const vocabFocus = (vocabulary || []).filter(
      (row) =>
        row.status === 'learning' ||
        row.focus === 'spelling' ||
        inRange(row.added_at || row.created_at) ||
        inRange(row.last_reviewed_at) ||
        inRange(row.eliminated_at)
    );

    const summariesInRange = (summaries || []).filter((row) =>
      inRange(row.created_at)
    );

    const statusCounts = { learning: 0, review: 0, eliminated: 0, other: 0 };
    for (const row of vocabulary || []) {
      const status = row.status || 'other';
      if (statusCounts[status] != null) statusCounts[status] += 1;
      else statusCounts.other += 1;
    }

    const errorAgg = aggregateFeedbackErrors(translationsInRange);
    const activeDays = eachLocalDate(start, end);
    const daysWithTranslation = new Set(
      translationsInRange.map((row) => toLocalDateKey(row.completed_at || row.created_at))
    );
    const gapDays = activeDays.filter((day) => !daysWithTranslation.has(day));

    const json = {
      version: 1,
      kind: 'nce-ai-weekly-report',
      note: '供英语教官批改用，非迁移备份',
      exportedAt: nowISO(),
      dateRange: { start, end },
      user: this.user
        ? { id: this.user.id, email: this.user.email, username: this.user.username }
        : null,
      overview: {
        translationCount: translationsInRange.length,
        lessons: translationsInRange.map((row) => ({
          lesson_id: row.lesson_id,
          lesson_title: row.lesson_title || '',
          completed_at: row.completed_at || null,
          has_ai_feedback: Boolean(row.ai_feedback?.result),
        })),
        vocabularyAdded: vocabAddedInRange.length,
        vocabularyStatusTotals: statusCounts,
        summaryCount: summariesInRange.length,
        gapDays,
      },
      translations: translationsInRange,
      vocabularyFocus: vocabFocus,
      vocabularyAdded: vocabAddedInRange,
      summaries: summariesInRange,
      errorSummary: errorAgg,
      tasks: await this.exportTaskSnapshot(),
    };

    const markdown = buildAiReportMarkdown(json);
    const filenameBase = `nce-ai-report-${start.replace(/-/g, '')}-${end.replace(/-/g, '')}`;
    return { markdown, json, filenameBase };
  }

  async exportAllData() {
    const [vocabulary, translations, summaries] = await Promise.all([
      this.listVocabulary(),
      this.listTranslations(),
      this.listSummaries(),
    ]);
    return {
      version: 1,
      exportedAt: nowISO(),
      user: this.user,
      vocabulary,
      translations,
      summaries,
    };
  }

  async replaceAllData({ vocabulary = [], translations = [], summaries = [] }) {
    if (this.mode === 'local') {
      writeLocalJSON(LOCAL_KEYS.vocabulary, dedupeVocabulary(vocabulary));
      writeLocalJSON(LOCAL_KEYS.translations, translations);
      writeLocalJSON(LOCAL_KEYS.summaries, summaries);
      return;
    }

    const client = await this.getSupabaseClient();
    const userId = this.user?.id;
    if (!userId) throw new Error('请先登录。');

    await client.from('vocabulary').delete().eq('user_id', userId);
    await client.from('translation_exercises').delete().eq('user_id', userId);
    await client.from('ai_summaries').delete().eq('user_id', userId);

    const vocabRows = vocabulary.map(({ id, user_id, ...rest }) => ({
        ...rest,
        word: String(rest.word || '').trim(),
        meaning: String(rest.meaning || '').trim(),
      }));
    const translationRows = translations.map(({ id, user_id, ...rest }) => rest);
    const summaryRows = summaries.map(({ id, user_id, ...rest }) => rest);

    const vocabRowsUnique = dedupeVocabulary(vocabRows);
      if (vocabRowsUnique.length) {
      const { error: vErr } = await client.from('vocabulary').insert(vocabRowsUnique);
      if (vErr) throw vErr;
    }
    if (translationRows.length) {
      const { error: tErr } = await client.from('translation_exercises').insert(translationRows);
      if (tErr) throw tErr;
    }
    if (summaryRows.length) {
      const { error: sErr } = await client.from('ai_summaries').insert(summaryRows);
      if (sErr) throw sErr;
    }
  }
}

export const dataService = new DataService();
