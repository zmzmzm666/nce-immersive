/**
 * 应用主控模块
 * 视图切换、头部导航、用户菜单、查词悬浮窗、Toast、模块串联
 *
 * @module app
 */

import { dataService } from './data.js';
import { AuthManager } from './auth.js';
import { VocabularyManager } from './vocabulary.js';
import { TranslationManager } from './translation.js';
import { SettingsManager } from './settings.js';
import { DailyDrillManager } from './dailyDrill.js';
import {
  SessionTaskStore,
  COMPREHENSION_QUESTIONS,
  lessonNumberFromId,
} from './sessionTask.js';
import { ReadingSystem } from './ReadingSystem.js';
import { lookupWord } from './dictionary.js';
import { createSpeakerButton } from './pronunciation.js';

const VIEW_IDS = [
  'homeView',
  'playerView',
  'vocabView',
  'quizView',
  'translationsView',
  'translationDetailView',
  'settingsView',
  'dailyDrillView',
];

export class App {
  constructor() {
    this.readingSystem = null;
    this.currentView = 'player';
    this.wordPopup = document.getElementById('wordPopup');
    this.phrasesPopup = null;

    this.appEl = document.getElementById('app');
    this.userNameEl = document.getElementById('userName');
    this.userEmailEl = document.getElementById('userEmailText');
    this.userModeBadge = document.getElementById('userModeBadge');
    this.userMenuBtn = document.getElementById('userMenuBtn');
    this.userDropdown = document.getElementById('userDropdown');
    this.lessonToolbar = document.getElementById('lessonToolbar');
    this.currentLessonLabel = document.getElementById('currentLessonLabel');
    this.saveBackTranslateBtn = document.getElementById('saveBackTranslateBtn');
    this.confirmModal = document.getElementById('confirmModal');
    this.confirmModalTitle = document.getElementById('confirmModalTitle');
    this.confirmModalMessage = document.getElementById('confirmModalMessage');
    this.confirmOkBtn = document.getElementById('confirmOkBtn');
    this.confirmCancelBtn = document.getElementById('confirmCancelBtn');
    this.confirmResolver = null;

    this.vocabManager = new VocabularyManager({
      dataService,
      toast: (message, type) => this.toast(message, type),
      switchView: (view) => this.switchView(view),
    });
    this.translationManager = new TranslationManager({
      toast: (message, type) => this.toast(message, type),
      switchView: (view) => this.switchView(view),
      getReadingSystem: () => this.readingSystem,
      confirm: (message) => this.confirmDialog(message),
      onVocabularyChanged: () => this.vocabManager.refresh(),
    });
    this.settingsManager = new SettingsManager({
      toast: (message, type) => this.toast(message, type),
    });
    this.taskStore = new SessionTaskStore({ dataService });
    /** 当前课文页是从任务进入的：'read' | 'translate' | null（自选课文） */
    this.lessonContext = null;
    this.readingCheckStage = 'idle';

    this.dailyDrillManager = new DailyDrillManager({
      toast: (message, type) => this.toast(message, type),
      switchView: (view) => this.switchView(view),
      taskStore: this.taskStore,
      onOpenTaskLesson: (kind) => this.openTaskLesson(kind),
    });

    this.authManager = new AuthManager({
      onAuthenticated: (user, mode) => this.enterApp(user, mode),
    });
  }

  async init() {
    this.authManager.init();
    this.vocabManager.init();
    this.translationManager.init();
    this.settingsManager.init();
    this.dailyDrillManager.init();
    this.bindHeaderEvents();
    this.bindWordPopupEvents();
    this.bindBackTranslateSave();
    this.bindConfirmModal();

    const { user, mode, recovery } = await dataService.init();
    if (user && recovery) {
      // 通过“找回密码”邮件链接回跳：展示设置新密码表单，而非直接进入应用
      this.authManager.showResetPassword();
    } else if (user) {
      this.enterApp(user, mode);
    } else {
      this.authManager.show();
    }
  }

  // =========================================================================
  // 认证与主界面
  // =========================================================================

  async enterApp(user, mode) {
    this.userNameEl.textContent = user.username || '用户';
    this.userEmailEl.textContent = user.email || '';
    this.userModeBadge.textContent = mode === 'supabase' ? 'Supabase 云端' : '本地体验';
    this.userModeBadge.classList.toggle('supabase', mode === 'supabase');

    this.ensureReadingSystem();
    this.taskStore.bindAutoSync({
      onChange: () => this.refreshTaskSurfaces(),
    });
    const syncPromise = this.taskStore.sync().catch((error) => {
      console.error('同步一次任务失败', error);
    });
    let syncTimeout;
    const syncTimeoutPromise = new Promise((resolve) => {
      syncTimeout = setTimeout(resolve, 4000);
    });
    await Promise.race([syncPromise, syncTimeoutPromise]);
    clearTimeout(syncTimeout);

    this.authManager.hide();
    this.appEl.classList.remove('hidden');
    this.switchView('home');
    this.vocabManager.refresh();
    this.translationManager.refresh();
  }

  /** 别的设备改过进度时，刷新正在看的任务清单和课文上的完成状态 */
  refreshTaskSurfaces() {
    if (this.currentView === 'home') this.dailyDrillManager?.renderHome();
    this.updateTaskBadge();
    if (this.lessonContext === 'read' && this.readingCheckStage !== 'questions') {
      this.renderReadingCheck();
    }
  }

  ensureReadingSystem() {
    if (this.readingSystem) return;
    this.readingSystem = new ReadingSystem();
    this.readingSystem.onWordClick = (word, element) => this.showWordPopup(word, element);
    this.readingSystem.onUnitLoaded = () => {
      this.updateLessonToolbar();
      this.renderReadingCheck();
    };
    this.readingSystem.onBackTranslationModeChange = () => {};
  }

  async logout() {
    await dataService.signOut();
    this.appEl.classList.add('hidden');
    this.userDropdown.classList.add('hidden');
    this.authManager.show();
    this.authManager.setMessage('已退出登录。');
  }

  // =========================================================================
  // 头部导航 / 视图切换
  // =========================================================================

  bindHeaderEvents() {
    document.getElementById('appTitle').addEventListener('click', () => {
      this.goHome();
    });
    document.getElementById('homeNavBtn')?.addEventListener('click', () => {
      this.goHome();
    });
    document.getElementById('libraryNavBtn')?.addEventListener('click', () => {
      this.openLibrary();
    });
    document.getElementById('homeLibraryBtn')?.addEventListener('click', () => {
      this.openLibrary();
    });
    document.getElementById('libraryHomeBtn')?.addEventListener('click', () => {
      this.goHome();
    });
    document.getElementById('homeVocabBtn')?.addEventListener('click', () => {
      this.switchView('vocab');
    });
    document.getElementById('homeTranslationsBtn')?.addEventListener('click', () => {
      this.switchView('translations');
    });

    document.getElementById('vocabNavBtn').addEventListener('click', () => {
      this.switchView('vocab');
    });
    document.getElementById('translationsNavBtn').addEventListener('click', () => {
      this.switchView('translations');
    });
    document.getElementById('settingsNavBtn').addEventListener('click', () => {
      this.switchView('settings');
    });

    this.userMenuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = this.userDropdown.classList.toggle('hidden');
      this.userMenuBtn.setAttribute('aria-expanded', String(!open));
    });

    document.addEventListener('click', (event) => {
      if (!this.userDropdown.contains(event.target)) {
        this.userDropdown.classList.add('hidden');
        this.userMenuBtn.setAttribute('aria-expanded', 'false');
      }
    });

    document.getElementById('logoutBtn').addEventListener('click', () => this.logout());
  }

  switchView(view) {
    this.currentView = view;
    VIEW_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', id !== `${view}View` && id !== view);
    });

    // quiz 视图的 id 本身是 quizView
    document.getElementById('quizView')?.classList.toggle('hidden', view !== 'quiz');

    if (view === 'vocab') this.vocabManager.refresh();
    if (view === 'translations') this.translationManager.refresh();
    if (view === 'settings') this.settingsManager.load();
    if (view === 'player') {
      this.updateLessonToolbar();
    }
    if (view === 'home') this.dailyDrillManager?.renderHome();
  }

  goHome() {
    this.leaveLessonContext();
    this.switchView('home');
  }

  /** 自选课文：原来的课程列表 + 课文页，不带任务流程 */
  openLibrary() {
    this.leaveLessonContext();
    this.switchView('player');
  }

  leaveLessonContext() {
    if (!this.lessonContext) return;
    this.lessonContext = null;
    this.readingCheckStage = 'idle';
    const rs = this.readingSystem;
    if (rs?.state.backTranslationMode) rs.exitBackTranslation();
    rs?.restoreTranslationPreference?.();
    this.renderReadingCheck();
    this.updateTaskBadge();
  }

  /**
   * 从任务清单进入指定课文
   * @param {'read'|'translate'} kind
   */
  async openTaskLesson(kind) {
    this.ensureReadingSystem();
    const rs = this.readingSystem;
    try {
      await rs.ready;
    } catch {
      // 初始化失败时继续尝试按任务加载
    }
    const task = await this.taskStore.getCurrentTask();
    const lessonNumber = kind === 'read' ? task.readLesson : task.translateLesson;

    this.lessonContext = kind;
    this.readingCheckStage = 'idle';
    this.switchView('player');

    if (rs.state.backTranslationMode) rs.exitBackTranslation();
    if ((rs.state.bookKey || '') !== task.bookKey) {
      await rs.applyBookChange(task.bookKey);
    }
    const index = lessonNumber - 1;
    if (index < 0 || index >= rs.state.units.length) {
      this.toast(`找不到新概念二第 ${lessonNumber} 课`, 'error');
      return;
    }
    await rs.loadUnitByIndex(index, { shouldScrollUnitIntoView: true });

    if (kind === 'read') {
      // 已做过理解题：直接双语回看；否则只显示英文原文
      const done = task.readDone && task.comprehension;
      rs.setTranslationMode(done ? 'show' : 'english', { persist: false });
      this.readingCheckStage = done ? 'done' : 'idle';
    } else {
      rs.enterBackTranslation();
    }
    this.updateLessonToolbar();
    this.updateTaskBadge();
    this.renderReadingCheck();
  }

  updateTaskBadge() {
    const badge = document.getElementById('taskContextBadge');
    if (!badge) return;
    const task = this.taskStore.readCurrent();
    if (!this.lessonContext || !task) {
      badge.classList.add('hidden');
      return;
    }
    const lesson = this.lessonContext === 'read' ? task.readLesson : task.translateLesson;
    badge.textContent = `第 ${task.number} 次任务 · ${this.lessonContext === 'read' ? '阅读' : '回译'} 第 ${lesson} 课`;
    badge.classList.remove('hidden');
  }

  // =========================================================================
  // 阅读理解题
  // =========================================================================

  renderReadingCheck() {
    const panel = document.getElementById('readingCheckPanel');
    if (!panel) return;
    const rs = this.readingSystem;
    const task = this.taskStore.readCurrent();
    const meta = rs?.getCurrentLessonMeta?.();
    const currentNumber = lessonNumberFromId(meta?.lessonId, task?.bookKey);
    const visible =
      this.lessonContext === 'read' &&
      task &&
      currentNumber === task.readLesson &&
      !rs?.state.backTranslationMode;

    panel.classList.toggle('hidden', !visible);
    if (!visible) return;

    const saved = task.comprehension && task.comprehension.lessonNumber === task.readLesson
      ? task.comprehension
      : null;

    if (this.readingCheckStage === 'idle') {
      panel.innerHTML = `
        <div class="reading-check-row">
          <p>读完这篇课文后，做几道理解题。答案不在这里批改，会随周报导出，周末一起看。</p>
          <button type="button" class="primary-btn" id="readingCheckStartBtn">读完了，做理解题</button>
        </div>`;
      panel.querySelector('#readingCheckStartBtn')?.addEventListener('click', () => {
        this.readingCheckStage = 'questions';
        this.renderReadingCheck();
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      return;
    }

    if (this.readingCheckStage === 'questions') {
      panel.innerHTML = `
        <h3>阅读理解 · 第 ${task.readLesson} 课</h3>
        <div class="reading-check-actions">
          <button type="button" class="primary-btn" id="readingCheckDoneBtn">完成</button>
        </div>
        <div class="reading-check-questions">
          ${COMPREHENSION_QUESTIONS.map(
            (q, i) => `
            <label class="reading-check-question">
              <span>${i + 1}. ${escapeHTMLLocal(q.prompt)}</span>
              <textarea rows="2" data-question-id="${q.id}" placeholder="写下你的回答..."></textarea>
            </label>`
          ).join('')}
        </div>`;
      panel.querySelector('#readingCheckDoneBtn')?.addEventListener('click', () => {
        const answers = COMPREHENSION_QUESTIONS.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          answer: panel.querySelector(`textarea[data-question-id="${q.id}"]`)?.value.trim() || '',
        }));
        this.taskStore.saveComprehension(task.readLesson, answers);
        this.readingCheckStage = 'done';
        rs.setTranslationMode('show', { persist: false });
        this.renderReadingCheck();
        this.toast('✅ 已保存理解题答案，已切换成双语，可以回看');
      });
      return;
    }

    // done
    panel.innerHTML = `
      <h3>阅读理解 · 第 ${task.readLesson} 课 <span class="task-done-tag">已完成</span></h3>
      <p class="reading-check-note">现在是双语显示，可以对照回看自己理解得对不对。答案会随周报导出。</p>
      <div class="reading-check-actions">
        <button type="button" class="nav-btn" id="readingCheckRedoBtn">重做理解题</button>
        <button type="button" class="primary-btn" id="readingCheckHomeBtn">回到任务清单</button>
      </div>
      ${
        saved
          ? `<ul class="reading-check-saved">${saved.answers
              .map(
                (a, i) =>
                  `<li><span>${i + 1}. ${escapeHTMLLocal(a.prompt)}</span><p>${escapeHTMLLocal(
                    a.answer || '（未作答）'
                  )}</p></li>`
              )
              .join('')}</ul>`
          : ''
      }`;
    panel.querySelector('#readingCheckRedoBtn')?.addEventListener('click', () => {
      this.readingCheckStage = 'questions';
      this.renderReadingCheck();
    });
    panel.querySelector('#readingCheckHomeBtn')?.addEventListener('click', () => this.goHome());
    panel.scrollTop = 0;
    document.querySelector('.lyrics-container')?.scrollTo?.({ top: 0 });
  }

  updateLessonToolbar() {
    const rs = this.readingSystem;
    if (!rs || !this.lessonToolbar) return;
    const meta = rs.getCurrentLessonMeta();
    const hasUnit = Boolean(meta.unit);
    this.lessonToolbar.hidden = !hasUnit;
    if (hasUnit && this.currentLessonLabel) {
      this.currentLessonLabel.textContent = meta.lessonTitle;
    }
  }

  bindBackTranslateSave() {
    this.saveBackTranslateBtn.addEventListener('click', async () => {
      const rs = this.readingSystem;
      if (!rs?.state.backTranslationMode) return;
      const meta = rs.getCurrentLessonMeta();
      const sentences = rs.getBackTranslationSentences();
      const saved = await this.translationManager.saveExercise(meta, sentences);
      if (saved) {
        this.taskStore.noteTranslationSaved(meta.lessonId);
        rs.exitBackTranslation();
        if (this.lessonContext === 'translate') {
          this.goHome();
        }
      }
    });
  }

  // =========================================================================
  // 通用确认弹窗
  // =========================================================================

  bindConfirmModal() {
    this.confirmOkBtn.addEventListener('click', () => this.settleConfirm(true));
    this.confirmCancelBtn.addEventListener('click', () => this.settleConfirm(false));
    this.confirmModal.addEventListener('click', (event) => {
      if (event.target === this.confirmModal) this.settleConfirm(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.confirmModal.classList.contains('open')) {
        this.settleConfirm(false);
      }
    });
  }

  /**
   * 弹出确认框，用户确认后 resolve(true)，取消/关闭 resolve(false)
   * @param {string} message
   * @param {Object} [options]
   * @returns {Promise<boolean>}
   */
  confirmDialog(message, options = {}) {
    if (this.confirmResolver) {
      this.settleConfirm(false);
    }
    return new Promise((resolve) => {
      this.confirmResolver = resolve;
      this.confirmModalTitle.textContent = options.title || '确认操作';
      this.confirmModalMessage.textContent = message;
      this.confirmOkBtn.textContent = options.okText || '删除';
      this.confirmModal.classList.add('open');
      this.confirmModal.setAttribute('aria-hidden', 'false');
    });
  }

  settleConfirm(value) {
    if (!this.confirmResolver) return;
    this.confirmResolver(value);
    this.confirmResolver = null;
    this.confirmModal.classList.remove('open');
    this.confirmModal.setAttribute('aria-hidden', 'true');
  }

  // =========================================================================
  // 查词悬浮窗
  // =========================================================================

  bindWordPopupEvents() {
    // 点击页面其他任意位置 → 隐藏所有悬浮窗
    document.addEventListener('click', (event) => {
      const inPopup = this.wordPopup.contains(event.target);
      const inPhrases = this.phrasesPopup?.contains(event.target);
      const inToken = event.target.closest?.('.word-token');
      if (!inPopup && !inPhrases && !inToken) {
        this.hideWordPopups();
      }
    });

    // 滚动时自动隐藏，避免悬浮窗位置错乱
    document.addEventListener(
      'scroll',
      () => this.hideWordPopups(),
      { capture: true, passive: true }
    );
  }

  hideWordPopups() {
    this.wordPopup.classList.add('hidden');
    if (this.phrasesPopup) {
      this.phrasesPopup.classList.add('hidden');
    }
  }

  async showWordPopup(word, anchor) {
    this.hideWordPopups();
    this.wordPopup.innerHTML = `
      <div class="word-popup-loading">
        <p>🔍 正在查询 <b>${escapeHTML(word)}</b> ...</p>
      </div>
    `;
    this.wordPopup.classList.remove('hidden');
    this.positionPopup(this.wordPopup, anchor);

    try {
      const result = await lookupWord(word);
      this.renderWordResult(result);
      this.positionPopup(this.wordPopup, anchor);
      if (result.baseWord || result.phrases?.length) {
        this.renderAuxPopup(result, anchor);
      }
    } catch (error) {
      this.wordPopup.innerHTML = `
        <div class="word-popup-error">
          <p>❌ 查词失败：${escapeHTML(error.message || '未知错误')}</p>
          <p class="word-popup-hint">可以在设置中配置 AI API Key 获得更稳定的查词结果。</p>
        </div>
      `;
      this.positionPopup(this.wordPopup, anchor);
    }
  }

  renderWordResult(result) {
    const meaning = result.meaning || '未找到释义';
    const pos = result.pos ? `<span class="word-pos">${escapeHTML(result.pos)}</span>` : '';
    const phonetic = result.phonetic
      ? `<span class="word-phonetic">${escapeHTML(result.phonetic)}</span>`
      : '';
    const phrasesHint = result.phrases?.length
      ? '<p class="word-phrases-hint">右侧显示固定搭配</p>'
      : '';
    const manualInput = result.meaning
      ? ''
      : `
        <label class="word-manual">
          <span>未查询到释义，可手动填写：</span>
          <input id="manualMeaningInput" type="text" placeholder="输入中文释义，便于加入生词本" />
        </label>
      `;

    this.wordPopup.innerHTML = `
      <div class="word-popup-card">
        <div class="word-popup-head">
          <h3>${escapeHTML(result.word)}</h3>
          ${phonetic}
        </div>
        <p class="word-meaning"><span class="word-pos">${pos}</span>${escapeHTML(meaning)}</p>
        ${manualInput}
        ${phrasesHint}
        <div class="word-popup-actions">
          <button id="addVocabBtn" type="button" class="primary-btn small">➕ 加入生词本</button>
        </div>
      </div>
    `;

    this.wordPopup.querySelector('#addVocabBtn').addEventListener('click', () => {
      this.addToVocabulary(result);
    });

    // 单词旁的小喇叭：点击播放读音
    this.wordPopup
      .querySelector('.word-popup-head')
      ?.appendChild(createSpeakerButton(result.word));
  }

  renderAuxPopup(result, anchor) {
    if (!this.phrasesPopup) {
      this.phrasesPopup = document.createElement('div');
      this.phrasesPopup.id = 'phrasesPopup';
      this.phrasesPopup.className = 'word-phrases-popup hidden';
      document.body.appendChild(this.phrasesPopup);
    }

    const baseSection = result.baseWord
      ? `
        <div class="aux-section">
          <h4>🔤 原词（词形）</h4>
          <div class="aux-base-head">
            <span class="phrase-text">${escapeHTML(result.baseWord.word)}</span>
            ${result.baseWord.pos ? `<span class="word-pos">${escapeHTML(result.baseWord.pos)}</span>` : ''}
            ${result.baseWord.phonetic ? `<span class="word-phonetic">${escapeHTML(result.baseWord.phonetic)}</span>` : ''}
          </div>
          <p class="phrase-meaning">${escapeHTML(result.baseWord.meaning || '')}</p>
          <div class="word-popup-actions">
            <button id="addBaseVocabBtn" type="button" class="primary-btn small">➕ 加入原词生词本</button>
          </div>
        </div>`
      : '';

    const phrases = Array.isArray(result.phrases) ? result.phrases : [];
    const phraseSection = phrases.length
      ? `
        <div class="aux-section">
          <h4>📌 固定搭配 / 短语</h4>
          ${phrases
            .map(
              (phrase) => `
              <div class="phrase-item">
                <p class="phrase-text">${escapeHTML(phrase.phrase || '')}</p>
                <p class="phrase-meaning">${escapeHTML(phrase.meaning || '')}</p>
                ${phrase.example ? `<p class="phrase-example">${escapeHTML(phrase.example)}</p>` : ''}
              </div>`
            )
            .join('')}
        </div>`
      : '';

    this.phrasesPopup.innerHTML = `
      <div class="word-phrases-card">
        ${baseSection}
        ${phraseSection}
      </div>
    `;

    this.phrasesPopup.classList.remove('hidden');
    this.positionPopup(this.phrasesPopup, anchor, this.wordPopup.offsetWidth + 10);
    this.phrasesPopup.querySelector('#addBaseVocabBtn')?.addEventListener('click', () => {
      this.addToVocabulary(result.baseWord);
    });

    // 原词旁的小喇叭
    this.phrasesPopup
      .querySelector('.aux-base-head')
      ?.appendChild(createSpeakerButton(result.baseWord.word));
  }

  positionPopup(popup, anchor, offsetX = 0) {
    const rect = anchor.getBoundingClientRect();
    popup.style.visibility = 'hidden';
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;

    let left = rect.right + 12 + offsetX;
    let top = rect.top;

    if (left + width > window.innerWidth - 8) {
      left = rect.left - width - 12 - offsetX;
    }
    if (left < 8) left = Math.max(8, rect.right + 8 - width);
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - height - 8);
    }

    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
    popup.style.visibility = '';
  }

  async addToVocabulary(result) {
    const meta = this.readingSystem?.getCurrentLessonMeta?.() || {};
    try {
      const manualMeaning = this.wordPopup
        .querySelector('#manualMeaningInput')?.value?.trim();
      const meaning =
          manualMeaning ||
          `${result.pos ? result.pos + ' ' : ''}${result.meaning}`.trim();
        if (!meaning) {
          this.toast('未查询到释义，请先手动填写中文释义，避免生词本出现“暂无翻译”', 'error');
          return;
        }
        await dataService.addVocabulary({
          word: result.word,
          meaning,
          source_lesson: meta.lessonId || '',
        });
      this.toast(`✅ 已将 “${result.word}” 加入生词本`);
      this.vocabManager.refresh();
      this.hideWordPopups();
    } catch (error) {
      this.toast(error.message || '加入生词本失败', 'error');
    }
  }

  // =========================================================================
  // Toast
  // =========================================================================

  toast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    const duration = type === 'error' ? 5200 : 2600;
    setTimeout(() => {
      el.classList.add('fade-out');
      setTimeout(() => el.remove(), 300);
    }, duration);
  }
}

function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
/**
 * 新概念英语播放器 - 应用入口
 * 轻量级入口文件，负责初始化核心模块
 * 
 * @module main
 */

function escapeHTMLLocal(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
