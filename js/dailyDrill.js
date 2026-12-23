/**
 * 首页「一次任务清单」 + 弱项专项训练
 * 任务进度由 sessionTask.js 管理，不按日期重置。
 *
 * @module dailyDrill
 */

import { dataService } from './data.js';
import { fullMeaningLines } from './dictionary.js';
import { isTaskComplete } from './sessionTask.js';
import {
  alsoAcceptedText,
  buildAdaptiveQueue,
  BUILTIN_DRILLS,
  drillAnswerMatches,
  DRILL_CHECK_NOTE,
  flattenDrillLog,
  gradeAnswer,
  ITEM_STATS_KEY,
  normalizeAnswer,
  renderDiffHTML,
  renderWrongAnswerHTML,
  syncItemStats,
} from './drillAdapt.js';

export { BUILTIN_DRILLS, drillAnswerMatches };

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式或配额满时，出题仍可用当次算出的统计
  }
}

const TYPE_LABELS = { spelling: '拼写', fix: '改错', fill: '填空', translate: '翻译' };

export class DailyDrillManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   * @param {import('./sessionTask.js').SessionTaskStore} deps.taskStore
   * @param {(kind: 'read'|'translate') => void} [deps.onOpenTaskLesson]
   */
  constructor({ toast, switchView, taskStore, onOpenTaskLesson, onExportWeekly }) {
    this.toast = toast;
    this.switchView = switchView;
    this.taskStore = taskStore;
    this.onOpenTaskLesson = onOpenTaskLesson;
    this.onExportWeekly = onExportWeekly;

    this.homeBody = document.getElementById('taskHomeBody');
    this.drillBody = document.getElementById('dailyDrillBody');
    this.drillProgress = document.getElementById('dailyDrillProgress');

    this.queue = [];
    this.index = 0;
    this.correctCount = 0;
    this.answered = false;
    this.answers = [];
    this.sessionFocus = '';
  }

  init() {
    const backBtn = document.getElementById('dailyDrillBackBtn');
    backBtn?.addEventListener('click', () => this.switchView('home'));
  }

  // =========================================================================
  // 首页：一次任务清单
  // =========================================================================

  async renderHome() {
    if (!this.homeBody) return;
    let task;
    try {
      task = await this.taskStore.getCurrentTask();
    } catch (error) {
      this.homeBody.innerHTML = `<p class="placeholder">读取任务失败：${escapeHTML(error.message || String(error))}</p>`;
      return;
    }

    const complete = isTaskComplete(task);
    const steps = [
      {
        key: 'read',
        done: task.readDone,
        title: '阅读一篇',
        lesson: `新概念二 第 ${task.readLesson} 课`,
        desc: task.readDone
          ? '已完成。理解题答案会随周报导出。'
          : '只看英文原文；读完做几道理解题，点「完成」后自动切换成双语。',
        actionLabel: task.readDone ? '再看一遍' : '开始阅读',
      },
      {
        key: 'translate',
        done: task.translateDone,
        title: '回译一篇',
        lesson: `新概念二 第 ${task.translateLesson} 课`,
        desc: task.translateDone ? '已完成回译。' : '看中文，写出英文，点「完成回译」保存。',
        actionLabel: task.translateDone ? '再练一次' : '开始回译',
      },
      {
        key: 'drill',
        done: task.drillDone,
        title: '弱项训练一次',
        lesson: '拼写 · 不规则动词 · 句子骨架 · 问句 · 完成时 · 冠词 · 搭配',
        desc: task.drillDone ? '本次任务已练过，可以再练一组。' : '约 12 题，按最近错题和各类错误率出题。答完按回车进入下一题。',
        actionLabel: task.drillDone ? '再练一组' : '开始训练',
      },
    ];

    const doneCount = steps.filter((s) => s.done).length;

    this.homeBody.innerHTML = `
      <div class="task-home-head">
        <div>
          <h2>📋 第 ${task.number} 次任务</h2>
          <p class="task-home-sub">一次任务 = 阅读一篇 + 回译一篇 + 弱项训练一次，不按日期计算。已完成 ${doneCount} / 3。</p>
          <p class="task-home-sub">回译的是上一篇读过的（第 ${task.translateLesson} 课），阅读的是再下一篇（第 ${task.readLesson} 课）。</p>
        </div>
        <button type="button" class="nav-btn" id="taskExportWeekBtn">导出本周周报</button>
      </div>
      <ol class="task-list">
        ${steps
          .map(
            (step, i) => `
          <li class="task-item ${step.done ? 'done' : ''}">
            <span class="task-status" aria-hidden="true">${step.done ? '✓' : i + 1}</span>
            <div class="task-text">
              <strong>${step.title}</strong>
              <span class="task-lesson">${escapeHTML(step.lesson)}</span>
              <small>${escapeHTML(step.desc)}</small>
            </div>
            <button type="button" class="${step.done ? 'nav-btn' : 'primary-btn'} task-action" data-task-action="${step.key}">${step.actionLabel}</button>
          </li>`
          )
          .join('')}
      </ol>
      <div class="task-home-foot">
        ${
          complete
            ? '<p class="task-complete-note">这次任务三项都完成了。</p><button type="button" class="primary-btn" id="taskNextBtn">开始下一次任务</button>'
            : '<p class="task-complete-note muted">三项都完成后，可以开始下一次任务。</p>'
        }
      </div>
    `;

    this.homeBody.querySelectorAll('[data-task-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-task-action');
        if (key === 'drill') this.openDrill();
        else this.onOpenTaskLesson?.(key);
      });
    });
    document.getElementById('taskNextBtn')?.addEventListener('click', async () => {
      await this.taskStore.startNextTask();
      this.renderHome();
      this.toast('已开始下一次任务');
    });
    document.getElementById('taskExportWeekBtn')?.addEventListener('click', () => {
      this.onExportWeekly?.();
    });
  }

  // =========================================================================
  // 弱项训练
  // =========================================================================

  async buildQueue() {
    let vocabulary = [];
    try {
      vocabulary = await dataService.listVocabulary();
    } catch {
      vocabulary = [];
    }
    const spellingWords = (vocabulary || []).filter(
      (row) =>
        row.focus === 'spelling' ||
        (row.status === 'learning' && String(row.word || '').trim())
    );

    const vocabSpelling = spellingWords.map((row) => {
      // 列全释义：入库释义可能只有部分义项，用词典完整释义补齐（full_meaning 由数据层附上）
      const meaningLines = fullMeaningLines(row.meaning, row.full_meaning);
      return {
        id: `spell-${row.id || row.word}`,
        category: '生词本拼写',
        type: 'spelling',
        prompt: `拼写：${meaningLines.join('；') || '（根据读音/语境）'} → ${String(row.word).length} 个字母`,
        meaningLines,
        answer: String(row.word).trim(),
        accept: [new RegExp(`^${escapeRegExp(String(row.word).trim())}$`, 'i')],
        tip: row.context_sentence ? `语境：${row.context_sentence}` : '来自生词本 / 拼写重点。',
      };
    });

    const synced = this.persistDrillStats();
    const log = this.readDrillLog();
    const { queue, focusLine } = buildAdaptiveQueue({
      vocabItems: vocabSpelling,
      bank: BUILTIN_DRILLS,
      stats: synced.stats,
      attempts: flattenDrillLog(log),
      target: 12,
    });
    this.sessionFocus = focusLine;
    return queue;
  }

  readDrillLog() {
    try {
      const log = this.taskStore?.getDrillLog?.();
      return Array.isArray(log) ? log : [];
    } catch {
      return [];
    }
  }

  /** 按 logDrill 已有记录回填，并跟上新的一组。记录本身仍只由 logDrill 写入。 */
  persistDrillStats() {
    const synced = syncItemStats(this.readDrillLog(), readJSON(ITEM_STATS_KEY, null));
    writeJSON(ITEM_STATS_KEY, synced.stored);
    if (synced.changed) this.taskStore?.scheduleSync?.();
    return synced;
  }

  async openDrill() {
    this.switchView('dailyDrill');
    if (this.drillBody) {
      this.drillBody.innerHTML = '<p class="placeholder">正在出题…</p>';
    }
    try {
      await this.taskStore.getCurrentTask();
      this.queue = await this.buildQueue();
      this.index = 0;
      this.correctCount = 0;
      this.answers = [];
      if (!this.queue.length) {
        this.drillBody.innerHTML = '<p class="placeholder">暂时没有可练内容。</p>';
        return;
      }
      this.renderQuestion();
    } catch (error) {
      this.drillBody.innerHTML = `<p class="placeholder">出题失败：${escapeHTML(
        error.message || String(error)
      )}</p>`;
    }
  }

  renderQuestion() {
    const total = this.queue.length;
    const current = this.queue[this.index];
    if (!current) {
      this.renderResult();
      return;
    }
    this.answered = false;
    if (this.drillProgress) {
      this.drillProgress.textContent = `${this.index + 1} / ${total}`;
    }
    const masked = current.type === 'spelling' ? hintMask(current.answer) : '';
    // 生词拼写：释义逐义项列全，一行一个词性，避免挤成一长串看漏
    const meaningBlock =
      Array.isArray(current.meaningLines) && current.meaningLines.length
        ? `<div class="drill-meaning">
             <p class="drill-prompt">拼写下面释义对应的英文单词（${String(current.answer).length} 个字母）：</p>
             <ul class="drill-meaning-list">
               ${current.meaningLines.map((line) => `<li>${escapeHTML(line)}</li>`).join('')}
             </ul>
           </div>`
        : `<p class="drill-prompt">${escapeHTML(current.prompt)}</p>`;
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <p class="drill-type">${escapeHTML(current.category || '')} · ${TYPE_LABELS[current.type] || '填空'}</p>
        ${meaningBlock}
        ${masked ? `<p class="drill-mask">${escapeHTML(masked)}</p>` : ''}
        <label class="settings-field">
          <span>你的答案</span>
          <input id="dailyDrillAnswer" type="text" autocomplete="off" spellcheck="false" />
        </label>
        <p class="drill-enter-hint">按回车提交；出结果后再按一次回车进入下一题。</p>
        <div class="settings-actions">
          <button id="dailyDrillSubmit" class="primary-btn" type="button">提交</button>
          <button id="dailyDrillSkip" class="nav-btn" type="button">跳过</button>
        </div>
        <div id="dailyDrillFeedback" class="drill-feedback" hidden></div>
      </div>
    `;
    const input = document.getElementById('dailyDrillAnswer');
    input?.focus();
    document.getElementById('dailyDrillSubmit')?.addEventListener('click', () => this.handleEnter());
    document.getElementById('dailyDrillSkip')?.addEventListener('click', () => this.skipQuestion());
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        this.handleEnter();
      }
    });
  }

  /** 回车：没提交就提交，已出结果就下一题 */
  handleEnter() {
    if (this.answered) this.nextQuestion();
    else this.submitCurrent();
  }

  submitCurrent() {
    const current = this.queue[this.index];
    if (!current || this.answered) return;
    const input = document.getElementById('dailyDrillAnswer');
    const feedback = document.getElementById('dailyDrillFeedback');
    const value = normalizeAnswer(input?.value);
    if (!value) {
      this.toast('先写答案再提交', 'error');
      return;
    }
    const grade = gradeAnswer(current, value);
    const ok = grade.correct;
    if (ok) this.correctCount += 1;
    this.answered = true;
    this.answers.push({
      id: current.id,
      category: current.category || '',
      prompt: current.prompt,
      userAnswer: value,
      expected: current.answer,
      correct: ok,
      exact: grade.exact,
    });
    if (input) input.readOnly = true;
    if (feedback) {
      feedback.hidden = false;
      feedback.className = `drill-feedback ${ok ? 'ok' : 'bad'}`;
      const diffHtml = renderDiffHTML(grade.diff, escapeHTML);
      const note = ok && grade.diff ? `<p class="drill-diff-note">${escapeHTML(DRILL_CHECK_NOTE)}</p>` : '';
      const also = ok ? '' : escapeHTML(alsoAcceptedText(current));
      const shown = grade.closest || current.answer;
      const wrongBody = renderWrongAnswerHTML(
        { userText: value, reference: shown, diff: grade.diff, alsoHTML: also },
        escapeHTML
      );
      feedback.innerHTML = ok
        ? `✅ 正确。${escapeHTML(current.tip || '')}${note}${diffHtml}`
        : `❌ ${wrongBody}<br/>${escapeHTML(current.tip || '')}`;
    }
    const submitBtn = document.getElementById('dailyDrillSubmit');
    if (submitBtn) submitBtn.textContent = '下一题（回车）';
    const skipBtn = document.getElementById('dailyDrillSkip');
    if (skipBtn) skipBtn.hidden = true;
  }

  skipQuestion() {
    const current = this.queue[this.index];
    if (current && !this.answered) {
      this.answers.push({
        id: current.id,
        category: current.category || '',
        prompt: current.prompt,
        userAnswer: '',
        expected: current.answer,
        correct: false,
        exact: false,
        skipped: true,
      });
    }
    this.nextQuestion();
  }

  nextQuestion() {
    this.index += 1;
    this.renderQuestion();
  }

  renderResult() {
    const total = this.queue.length;
    const task = this.taskStore.readCurrent();
    this.taskStore.markStep('drill', true);
    this.taskStore.logDrill({
      taskNumber: task?.number ?? null,
      correct: this.correctCount,
      total,
      items: this.answers,
    });
    this.persistDrillStats();
    if (this.drillProgress) this.drillProgress.textContent = '完成';

    const wrong = this.answers.filter((a) => !a.correct);
    const focus = this.sessionFocus
      ? `<p class="drill-focus">${escapeHTML(this.sessionFocus)}</p>`
      : '';
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <h3>弱项训练完成</h3>
        <p>答对 ${this.correctCount} / ${total} 题。结果会随周报导出，周末一起看。</p>
        ${focus}
        ${
          wrong.length
            ? `<ul class="drill-wrong-list">${wrong
                .map((a) => {
                  const source = this.queue.find((item) => item.id === a.id);
                  const also = escapeHTML(alsoAcceptedText(source));
                  return `<li><span>${escapeHTML(a.prompt)}</span><br/>你的答案：${escapeHTML(
                    a.skipped ? '（跳过）' : a.userAnswer
                  )}　参考：<strong>${escapeHTML(a.expected)}</strong>${also}</li>`;
                })
                .join('')}</ul>`
            : ''
        }
        <div class="settings-actions">
          <button id="dailyDrillAgain" class="nav-btn" type="button">再练一组</button>
          <button id="dailyDrillHome" class="primary-btn" type="button">回到任务清单</button>
        </div>
      </div>
    `;
    document.getElementById('dailyDrillAgain')?.addEventListener('click', () => this.openDrill());
    document.getElementById('dailyDrillHome')?.addEventListener('click', () => {
      this.switchView('home');
      this.renderHome();
    });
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

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hintMask(word) {
  const chars = String(word).split('');
  return chars
    .map((ch, i) => {
      if (/\s/.test(ch)) return ' ';
      if (i === 0 || i === chars.length - 1) return ch;
      return '_';
    })
    .join(' ');
}
