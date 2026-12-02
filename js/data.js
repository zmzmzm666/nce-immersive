/**
 * 数据服务层
 * - Supabase 模式：正式后端（PostgreSQL + RLS），多端数据互通
 * - 本地演示模式：未配置 Supabase 时自动启用，数据存 localStorage
 *
 * @module data
 */

import { isSupabaseConfigured, SUPABASE_CONFIG } from './supabase-config.js';
import { lookupLocalMeaning } from './dictionary.js';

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

/** 历史生词若没有释义，尝试用内置词典自动补齐，减少“暂无翻译/暂无释义” */
async function fillMissingVocabularyMeanings(rows) {
  return Promise.all(
    (rows || []).map(async (row) => {
      if (row.meaning) return row;
      const meaning = await lookupLocalMeaning(row.word || '');
      return meaning ? { ...row, meaning } : row;
    })
  );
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
  // 数据导入 / 导出
  // =========================================================================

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
