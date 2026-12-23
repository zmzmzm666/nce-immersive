/**
 * 生词本模块
 * 卡片流展示 + 学习中/已消灭 Tab + 轮盘式测验（选择 + 拼写）
 *
 * @module vocabulary
 */

import { getSettings } from './ai.js';
import {
  loadLocalDictionary,
  findSpellingSimilarWords,
  findMeaningOverlapWords,
  fullMeaningLines,
} from './dictionary.js';
import { createSpeakerButton } from './pronunciation.js';

const FALLBACK_DISTRACTORS = ['未知', '放弃', '错误', '遗忘'];

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderContextSentence(sentence, word) {
  let text = String(sentence || '').trim();
  if (!text) return '';
  if (!/_{3,}/.test(text) && word) {
    const pattern = new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i');
    if (pattern.test(text)) text = text.replace(pattern, '______');
  }
  return escapeHTML(text).replace(/_{3,}/g, '<span class="quiz-context-blank">______</span>');
}

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatDate(value) {
  if (!value) return '未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export class VocabularyManager {
  /**
   * @param {Object} deps
   * @param {import('./data.js').DataService} deps.dataService
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   */
  constructor({ dataService, toast, switchView }) {
    this.dataService = dataService;
    this.toast = toast;
    this.switchView = switchView;
    this.items = [];
    this.tab = 'learning';
    this.quiz = null;

    this.cardsEl = document.getElementById('vocabCards');
    this.statsEl = document.getElementById('vocabStats');
    this.startQuizBtn = document.getElementById('startQuizBtn');
    this.tabs = Array.from(document.querySelectorAll('.module-tab[data-vocab-tab]'));
    this.quizView = document.getElementById('quizView');
    this.quizBody = document.getElementById('quizBody');
    this.quizProgress = document.getElementById('quizProgress');
    this.quizCloseBtn = document.getElementById('quizCloseBtn');
  }

  init() {
    this.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        this.tab = tab.dataset.vocabTab;
        this.tabs.forEach((item) => item.classList.toggle('active', item === tab));
        this.renderCards();
      });
    });

    this.startQuizBtn.addEventListener('click', () => this.startQuiz());
    this.quizCloseBtn.addEventListener('click', () => this.exitQuiz());
    document.addEventListener('keydown', (event) => this.handleQuizKeydown(event));
  }

  /**
   * 测验快捷键：
   * - 选择题按 1/2/3/4 快速选择
   * - 拼写题/选择题出现结果后按 Enter 进入下一题
   */
  handleQuizKeydown(event) {
    if (!this.quiz) return;

    const nextBtn = this.quizBody.querySelector('.quiz-next');
    const hasResult = nextBtn && !nextBtn.classList.contains('hidden');

    if (event.key === 'Enter' && hasResult) {
      event.preventDefault();
      nextBtn.click();
      return;
    }

    const choiceButtons = Array.from(this.quizBody.querySelectorAll('.quiz-choice'));
    if (!choiceButtons.length) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!['1', '2', '3', '4'].includes(event.key)) return;

    const index = Number(event.key) - 1;
    const button = choiceButtons[index];
    if (button && !button.disabled) {
      event.preventDefault();
      button.click();
    }
  }

  async refresh() {
    try {
      this.items = await this.dataService.listVocabulary();
      const hasTestable = this.items.some(
        (item) => item.status === 'learning' || (item.status === 'review' && this.isReviewDue(item))
      );
      this.startQuizBtn.disabled = !hasTestable;
      this.startQuizBtn.title = hasTestable ? '开始拼写练习' : '先在课文里把词加入生词本';
      const hint = document.getElementById('quizDisabledHint');
      if (hint) hint.hidden = hasTestable;
      this.renderStats();
      this.renderCards();
    } catch (error) {
      this.toast(error.message || '加载生词本失败', 'error');
    }
  }

  renderStats() {
    if (!this.statsEl) return;
    const learning = this.items.filter((item) => item.status === 'learning').length;
    const review = this.items.filter((item) => item.status === 'review').length;
    const eliminated = this.items.filter((item) => item.status === 'eliminated').length;
    this.statsEl.innerHTML = `
      <div class="stat-pill"><span>📚 学习中</span><b>${learning}</b></div>
      <div class="stat-pill"><span>⏳ 待复习</span><b>${review}</b></div>
      <div class="stat-pill"><span>✅ 已消灭</span><b>${eliminated}</b></div>
    `;
  }

  renderCards() {
    if (!this.cardsEl) return;

    const isEliminatedTab = this.tab === 'eliminated';
    const items = this.items.filter((item) =>
      isEliminatedTab ? item.status === 'eliminated' : item.status !== 'eliminated'
    );

    if (!items.length) {
      this.cardsEl.innerHTML = `<p class="placeholder">${
        isEliminatedTab ? '还没有消灭的生词，继续加油！' : '生词本还是空的。开启查词模式，点击课文中的单词加入吧。'
      }</p>`;
      return;
    }

    const html = items
      .map((item) => {
        const statusLabel =
          item.status === 'review'
            ? '<span class="status-badge review">⏳ 待复习</span>'
            : item.status === 'eliminated'
              ? '<span class="status-badge eliminated">✅ 已消灭</span>'
              : '<span class="status-badge learning">📚 学习中</span>';

        if (isEliminatedTab) {
          return `
            <div class="vocab-row eliminated">
              <div class="vocab-row-main">
                <span class="vocab-word">${escapeHTML(item.word)}</span>
                <span class="speaker-slot" data-word="${escapeHTML(item.word)}"></span>
                <span class="vocab-meaning">${escapeHTML(item.meaning || '')}</span>
              </div>
              <span class="vocab-date">消灭于 ${formatDate(item.eliminated_at)}</span>
            </div>`;
        }

        const focusBadge =
          item.focus === 'spelling'
            ? '<span class="status-badge spelling">✍️ 拼写</span>'
            : '';

        return `
          <div class="vocab-card" data-id="${item.id}">
            <div class="vocab-card-top">
              <div class="vocab-card-word-row">
                <span class="vocab-word">${escapeHTML(item.word)}</span>
                <span class="speaker-slot" data-word="${escapeHTML(item.word)}"></span>
              </div>
              <span class="vocab-badges">${statusLabel}${focusBadge}</span>
            </div>
            <p class="vocab-meaning">${escapeHTML(item.meaning || '暂无释义')}</p>
            <div class="vocab-card-meta">
              <span>📖 ${escapeHTML(item.source_lesson || '未知来源')}</span>
              <span>🕒 ${formatDate(item.added_at)}</span>
            </div>
            ${item.status === 'review' ? `<p class="vocab-hint">连续答对 ${item.consecutive_correct} 次，间隔后答对即可消灭</p>` : ''}
            <div class="vocab-card-actions">
              <button class="danger-btn small" type="button" data-action="delete" data-id="${item.id}">🗑️ 删除</button>
            </div>
          </div>`;
      })
      .join('');

    this.cardsEl.innerHTML = html;

    // 为所有小喇叭占位挂上发音按钮
    this.cardsEl.querySelectorAll('.speaker-slot').forEach((slot) => {
      slot.appendChild(createSpeakerButton(slot.dataset.word || ''));
    });

    // 删除操作
    this.cardsEl.querySelectorAll('[data-action="delete"]').forEach((btn) => {
      btn.addEventListener('click', () => this.deleteItem(btn.dataset.id));
    });
  }

  async deleteItem(id) {
    try {
      await this.dataService.removeVocabulary(id);
      this.items = this.items.filter((item) => item.id !== id);
      this.renderStats();
      this.renderCards();
      this.toast('已从生词本移除');
    } catch (error) {
      this.toast(error.message || '删除失败', 'error');
    }
  }

  // =========================================================================
  // 轮盘式测验
  // =========================================================================

  /**
   * 计算待复习单词是否已到复习时间
   */
  isReviewDue(item) {
    if (item.status !== 'review') return false;
    const { reviewIntervalHours } = getSettings();
    const last = item.last_reviewed_at ? new Date(item.last_reviewed_at).getTime() : 0;
    return Date.now() - last >= reviewIntervalHours * 3600 * 1000;
  }

  startQuiz() {
    const queue = this.items.filter(
      (item) => item.status === 'learning' || (item.status === 'review' && this.isReviewDue(item))
    );

    if (!queue.length) {
      this.toast('没有可测试的生词。先加入生词，或等待待复习单词到复习时间。');
      return;
    }

    this.quiz = {
      queue: shuffle(queue),
      total: queue.length,
      completed: 0,
      result: { eliminated: 0, promoted: 0, reset: 0 },
      current: null,
    };

    this.switchView('quiz');
    this.nextQuestion();
  }

  exitQuiz() {
    this.quiz = null;
    this.switchView('vocab');
    this.refresh();
  }

  nextQuestion() {
    if (!this.quiz) return;
    if (!this.quiz.queue.length) {
      this.renderQuizComplete();
      return;
    }

    const item = this.quiz.queue.shift();
    this.quiz.current = item;
    const type = this.getQuestionType(item);

    this.quizProgress.textContent = `${this.quiz.completed}/${this.quiz.total}`;
    this.renderQuestion(item, type);
  }

  /**
   * 出题类型：
   * - 拼写生词（focus=spelling）固定拼写题
   * - 待复习词固定拼写题
   * - 学习中普通词：40% 选择 / 60% 拼写（加大拼写权重）
   */
  getQuestionType(item) {
    if (item.focus === 'spelling' || item.status === 'review') return 'spelling';
    return Math.random() < 0.4 ? 'choice' : 'spelling';
  }

  async buildChoices(item) {
    const correct = item.meaning || '（无释义）';
    const dictionary = await loadLocalDictionary();
    const similar = findSpellingSimilarWords(dictionary, item.word, { limit: 8 });
    const overlap = findMeaningOverlapWords(dictionary, correct, { limit: 8 });
    const poolMeanings = this.items
      .filter((entry) => entry.id !== item.id && entry.meaning && entry.meaning !== correct)
      .map((entry) => entry.meaning);

    return buildChoiceMeanings({
      correctMeaning: correct,
      dictionaryMeanings: [
        ...similar.map((entry) => entry.meaning),
        ...overlap.map((entry) => entry.meaning),
      ],
      poolMeanings,
    });
  }

  async renderQuestion(item, type) {
    if (type === 'choice') {
      const choices = await this.buildChoices(item);
      this.quizBody.innerHTML = `
        <div class="quiz-question-card">
          <p class="quiz-type-label">题型一 · 选择（英 → 中）</p>
          <div class="quiz-word-row">
            <h3 class="quiz-word">${escapeHTML(item.word)}</h3>
            <span class="speaker-slot" data-word="${escapeHTML(item.word)}"></span>
          </div>
          <p class="quiz-prompt">选出对应的中文释义</p>
          <div class="quiz-choices">
            ${choices
              .map(
                (choice, index) =>
                  `<button type="button" class="quiz-choice" data-index="${index}" data-correct="${choice === (item.meaning || '（无释义）')}">${escapeHTML(choice)}</button>`
              )
              .join('')}
          </div>
          <p class="quiz-feedback"></p>
          <button type="button" class="primary-btn quiz-next hidden">下一题 →</button>
        </div>
      `;

      this.quizBody.querySelectorAll('.speaker-slot').forEach((slot) => {
        slot.appendChild(createSpeakerButton(slot.dataset.word || ''));
      });

      this.quizBody.querySelectorAll('.quiz-choice').forEach((btn) => {
        btn.addEventListener('click', () =>
          this.handleChoice(item, btn.dataset.correct === 'true', btn)
        );
      });
    } else {
      const contextSentence = renderContextSentence(item.context_sentence, item.word);
      const hasContext = Boolean(contextSentence);
      const contextTranslation = String(item.context_translation || '').trim();
      // 拼写提示列全释义：入库释义可能只有部分义项，用词典完整释义逐行展示
      const meaningLines = fullMeaningLines(item.meaning, item.full_meaning);
      const meaningHtml = meaningLines.length
        ? `<ul class="quiz-meaning-list">${meaningLines
            .map((line) => `<li>${escapeHTML(line)}</li>`)
            .join('')}</ul>`
        : '<p class="quiz-meaning">（无释义）</p>';
      this.quizBody.innerHTML = `
        <div class="quiz-question-card">
          <p class="quiz-type-label">题型二 · 拼写（中 → 英）</p>
          <p class="quiz-prompt">${hasContext ? '根据原句填空和中文提示拼写英文单词' : '根据中文释义拼写英文单词'}</p>
          ${hasContext ? `
            <div class="quiz-context">
              <p class="quiz-context-label">原句填空</p>
              <p class="quiz-context-sentence">${contextSentence}</p>
              ${contextTranslation ? `
                <p class="quiz-context-translation" tabindex="0" role="button" aria-label="点击显示中文译文">${escapeHTML(contextTranslation)}</p>
                <p class="quiz-context-hint">点击中文译文可查看提示</p>
              ` : meaningHtml}
            </div>
          ` : meaningHtml}
          <div class="quiz-spelling">
            <input id="spellingInput" class="quiz-input" type="text" placeholder="输入英文拼写..." autocomplete="off" spellcheck="false" />
            <button id="spellingSubmitBtn" type="button" class="primary-btn">提交</button>
          </div>
          <p class="quiz-feedback"></p>
          <div class="quiz-answer-row hidden" id="quizAnswerRow"></div>
          <button type="button" class="primary-btn quiz-next hidden">下一题 →</button>
        </div>
      `;

      const contextTranslationEl = this.quizBody.querySelector('.quiz-context-translation');
      if (contextTranslationEl) {
        const toggleTranslation = () => contextTranslationEl.classList.toggle('revealed');
        contextTranslationEl.addEventListener('click', toggleTranslation);
        contextTranslationEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleTranslation();
          }
        });
      }

      const input = this.quizBody.querySelector('#spellingInput');
      const submitBtn = this.quizBody.querySelector('#spellingSubmitBtn');
      const submit = () => {
        const answer = input.value.trim().toLowerCase();
        if (!answer) return;
        this.handleSpelling(item, answer, input);
      };
      submitBtn.addEventListener('click', submit);
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        // 不让这次回车冒泡到页面级快捷键，否则提交的同一次回车会直接跳到下一题
        event.stopPropagation();
        // 已出结果时，再按回车进入下一题
        const nextBtn = this.quizBody.querySelector('.quiz-next');
        if (submitBtn.disabled && nextBtn && !nextBtn.classList.contains('hidden')) {
          nextBtn.click();
          return;
        }
        submit();
      });
      input.focus();
    }

    this.quizBody.querySelector('.quiz-next')?.addEventListener('click', () => this.nextQuestion());
  }

  async recordAnswer(item, correct) {
    let achieved = false;
    const { consecutiveCorrectThreshold } = getSettings();
    const patch = { consecutive_correct: correct ? item.consecutive_correct + 1 : 0 };

    if (correct) {
      if (item.status === 'learning' && patch.consecutive_correct >= consecutiveCorrectThreshold) {
        patch.status = 'review';
        patch.last_reviewed_at = new Date().toISOString();
        this.quiz.result.promoted += 1;
        achieved = true;
      } else if (item.status === 'review') {
        patch.status = 'eliminated';
        patch.eliminated_at = new Date().toISOString();
        this.quiz.result.eliminated += 1;
        achieved = true;
      }
    } else {
      this.quiz.result.reset += 1;
    }

    try {
      const updated = await this.dataService.updateVocabulary(item.id, patch);
      const index = this.items.findIndex((entry) => entry.id === item.id);
      if (index !== -1) this.items[index] = { ...this.items[index], ...patch, id: item.id };
      return { achieved, updated, patch };
    } catch (error) {
      this.toast(error.message || '保存答题结果失败', 'error');
      return { achieved, updated: null, patch };
    }
  }

  async handleChoice(item, correct, btn) {
    if (btn.disabled) return;
    const choices = this.quizBody.querySelectorAll('.quiz-choice');
    choices.forEach((choice) => (choice.disabled = true));

    const { achieved, updated } = await this.recordAnswer(item, correct);
    const feedback = this.quizBody.querySelector('.quiz-feedback');
    const nextBtn = this.quizBody.querySelector('.quiz-next');

    if (correct) {
      btn.classList.add('correct');
      feedback.textContent =
        updated?.status === 'eliminated' ? '🎉 回答正确！已消灭' : '✅ 回答正确！';
      feedback.className = 'quiz-feedback correct';
    } else {
      btn.classList.add('wrong');
      choices.forEach((choice) => {
        if (choice.dataset.correct === 'true') choice.classList.add('correct');
      });
      feedback.textContent = '❌ 回答错误，连续答对次数已归零，稍后再试。';
      feedback.className = 'quiz-feedback wrong';
    }

    if (achieved) this.quiz.completed += 1;
    this.quizProgress.textContent = `${this.quiz.completed}/${this.quiz.total}`;
    this.queueForRetry(item, correct, achieved);
    nextBtn.classList.remove('hidden');
nextBtn.focus();
  }

  async handleSpelling(item, answer, input) {
    const submitBtn = this.quizBody.querySelector('#spellingSubmitBtn');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    input.disabled = true;

    const normalized = item.word.trim().toLowerCase().replace(/[^a-z' -]/g, '');
    const correct = answer === normalized || answer.replace(/[^a-z' -]/g, '') === normalized;

    const { achieved, updated } = await this.recordAnswer(item, correct);
    const feedback = this.quizBody.querySelector('.quiz-feedback');
    const nextBtn = this.quizBody.querySelector('.quiz-next');

    if (correct) {
      feedback.textContent =
        updated?.status === 'eliminated' ? '🎉 拼写正确！已消灭' : '✅ 拼写正确！';
      feedback.className = 'quiz-feedback correct';
    } else {
      feedback.textContent = '❌ 拼写错误，正确答案：';
      feedback.className = 'quiz-feedback wrong';
    }

    // 展示正确答案 + 小喇叭发音
    const answerRow = this.quizBody.querySelector('#quizAnswerRow');
    if (answerRow) {
      answerRow.classList.remove('hidden');
      answerRow.innerHTML = `<span class="quiz-answer-word">${escapeHTML(item.word)}</span>`;
      answerRow.appendChild(createSpeakerButton(item.word));
    }

    if (achieved) this.quiz.completed += 1;
    this.quizProgress.textContent = `${this.quiz.completed}/${this.quiz.total}`;
    this.queueForRetry(item, correct, achieved);
    nextBtn.classList.remove('hidden');
nextBtn.focus();
  }

  queueForRetry(item, correct, achieved) {
    // 已达标（进入待复习/已消灭）则移出轮盘；否则继续排队，直到达标
    if (achieved) return;

    // 答错后重置为学习中（连续答对归零）
    const index = this.items.findIndex((entry) => entry.id === item.id);
    let next = { ...item };
    if (index !== -1) {
      next = { ...this.items[index] };
      if (!correct) {
        next.status = 'learning';
        next.consecutive_correct = 0;
        this.items[index] = next;
      }
    } else if (!correct) {
      next.status = 'learning';
      next.consecutive_correct = 0;
    }
    this.quiz.queue.push(next);
  }

  renderQuizComplete() {
    const { eliminated, promoted, reset } = this.quiz.result;
    this.quizProgress.textContent = `${this.quiz.total}/${this.quiz.total}`;
    this.quizBody.innerHTML = `
      <div class="quiz-complete">
        <h3>🎉 本轮测验完成！</h3>
        <div class="quiz-complete-stats">
          <p>✅ 已消灭：<b>${eliminated}</b></p>
          <p>⏳ 进入待复习：<b>${promoted}</b></p>
          <p>🔁 答错重试：<b>${reset}</b></p>
        </div>
        <button id="quizDoneBtn" type="button" class="primary-btn">完成</button>
      </div>
    `;
    document.getElementById('quizDoneBtn').addEventListener('click', () => this.exitQuiz());
  }
}

/**
 * 生成选择题的全部选项（1 正确 + 3 干扰）
 * 干扰优先级：词典拼写相似/释义重合 -> 生词本其它释义 -> 通用兜底
 * 导出以便测试
 */
export function buildChoiceMeanings({
  correctMeaning,
  dictionaryMeanings = [],
  poolMeanings = [],
  fallbacks = FALLBACK_DISTRACTORS,
}) {
  const seen = new Set([correctMeaning]);
  const distractors = [];
  const add = (meaning) => {
    if (meaning && !seen.has(meaning)) {
      seen.add(meaning);
      distractors.push(meaning);
    }
  };

  for (const meaning of dictionaryMeanings) add(meaning);
  for (const meaning of poolMeanings) add(meaning);
  for (const fallback of fallbacks) add(fallback);

  return shuffle([correctMeaning, ...distractors.slice(0, 3)]);
}

// 局部转义（避免循环依赖 helpers）
function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
