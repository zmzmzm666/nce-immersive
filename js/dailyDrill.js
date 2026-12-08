/**
 * 今日学习清单 + 薄弱点短练（补漏）
 * 状态按本地日期存 localStorage，无后端依赖。
 *
 * @module dailyDrill
 */

import { dataService } from './data.js';

const CHECKLIST_KEY = 'nce.daily.checklist';
const DRILL_DONE_KEY = 'nce.daily.drillDone';

/** 内置句型题：覆盖摸底发现的高频弱点 */
const BUILTIN_DRILLS = [
  {
    id: 'did-question',
    type: 'fix',
    prompt: '改错：When writer will watch the play?',
    answer: 'When will the writer see/watch the play?',
    accept: [/when\s+will\s+the\s+writer\s+(see|watch)\s+the\s+play/i],
    tip: '特殊疑问句：疑问词 + will/did + 主语 + 动词原形。',
  },
  {
    id: 'did-how-many',
    type: 'fix',
    prompt: '改错：How many cards are writer send?',
    answer: 'How many cards did the writer send?',
    accept: [/how\s+many\s+cards\s+did\s+(the\s+)?writer\s+send/i],
    tip: '过去时一般疑问：did + 主语 + 动词原形。',
  },
  {
    id: 'has-been-for',
    type: 'fill',
    prompt: '填空：He __________ there for six months.（他已经在那儿六个月了）',
    answer: 'has been',
    accept: [/^has\s+been$/i],
    tip: '现在完成时：has/have been … for + 时长。',
  },
  {
    id: 'interested-in',
    type: 'fill',
    prompt: "填空：I'm not really interested __________ fishing.",
    answer: 'in',
    accept: [/^in$/i],
    tip: '固定搭配：interested in。',
  },
  {
    id: 'an-engineer',
    type: 'fill',
    prompt: '填空：Tim is __________ engineer.（冠词）',
    answer: 'an',
    accept: [/^an$/i],
    tip: '元音音素开头用 an。',
  },
  {
    id: 'irr-catch',
    type: 'fill',
    prompt: '写出 catch 的过去式：',
    answer: 'caught',
    accept: [/^caught$/i],
    tip: '不规则动词：catch → caught（不是 catched）。',
  },
  {
    id: 'irr-drink',
    type: 'fill',
    prompt: '写出 drink 的过去式：',
    answer: 'drank',
    accept: [/^drank$/i],
    tip: 'drink → drank（过去式）；drunk 是过去分词。',
  },
  {
    id: 'be-do-mix',
    type: 'fix',
    prompt: '改错：I am never get up early on Sundays.',
    answer: 'I never get up early on Sundays.',
    accept: [/^i\s+never\s+get\s+up\s+early\s+on\s+sundays\.?$/i],
    tip: '不要把 be 和实义动词叠在一起；never 放在实义动词前。',
  },
  {
    id: 'business',
    type: 'fill',
    prompt: "填空：It's none of your __________.",
    answer: 'business',
    accept: [/^business$/i],
    tip: '固定说法：none of your business。',
  },
  {
    id: 'irr-take',
    type: 'fill',
    prompt: '写出 take 的过去式：',
    answer: 'took',
    accept: [/^took$/i],
    tip: 'take → took（不是 taked）。',
  },
];

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function normalizeAnswer(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[’‘]/g, "'");
}

function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export class DailyDrillManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   * @param {() => void} [deps.onStartBackTranslate]
   * @param {() => void} [deps.onOpenVocabQuiz]
   */
  constructor({ toast, switchView, onStartBackTranslate, onOpenVocabQuiz }) {
    this.toast = toast;
    this.switchView = switchView;
    this.onStartBackTranslate = onStartBackTranslate;
    this.onOpenVocabQuiz = onOpenVocabQuiz;

    this.panel = document.getElementById('dailyPlanPanel');
    this.listEl = document.getElementById('dailyPlanList');
    this.toggleBtn = document.getElementById('dailyPlanToggle');
    this.drillView = document.getElementById('dailyDrillView');
    this.drillBody = document.getElementById('dailyDrillBody');
    this.drillProgress = document.getElementById('dailyDrillProgress');
    this.drillNavBtn = document.getElementById('dailyDrillNavBtn');

    this.queue = [];
    this.index = 0;
    this.correctCount = 0;
  }

  init() {
    if (this.toggleBtn) {
      this.toggleBtn.addEventListener('click', () => {
        this.panel?.classList.toggle('collapsed');
        const collapsed = this.panel?.classList.contains('collapsed');
        this.toggleBtn.setAttribute('aria-expanded', String(!collapsed));
        this.toggleBtn.textContent = collapsed ? '展开' : '收起';
      });
    }
    if (this.drillNavBtn) {
      this.drillNavBtn.addEventListener('click', () => this.openDrill());
    }
    const backBtn = document.getElementById('dailyDrillBackBtn');
    backBtn?.addEventListener('click', () => this.switchView('player'));
    this.renderChecklist();
  }

  getChecklistState() {
    const today = localDateKey();
    const stored = readJSON(CHECKLIST_KEY, null);
    if (!stored || stored.date !== today) {
      return {
        date: today,
        read: false,
        drill: false,
        translate: false,
        vocab: false,
      };
    }
    return stored;
  }

  saveChecklistState(state) {
    writeJSON(CHECKLIST_KEY, { ...state, date: localDateKey() });
  }

  markStep(step, done = true) {
    const state = this.getChecklistState();
    state[step] = Boolean(done);
    this.saveChecklistState(state);
    this.renderChecklist();
  }

  isDrillDoneToday() {
    return readJSON(DRILL_DONE_KEY, null)?.date === localDateKey();
  }

  markDrillDone() {
    writeJSON(DRILL_DONE_KEY, { date: localDateKey(), at: new Date().toISOString() });
    this.markStep('drill', true);
  }

  renderChecklist() {
    if (!this.listEl) return;
    const state = this.getChecklistState();
    if (this.isDrillDoneToday()) state.drill = true;

    const steps = [
      {
        key: 'read',
        title: '1. 阅读 / 点读本课',
        desc: '听读课文，搞清大意',
        actionLabel: '去课文',
        action: () => this.switchView('player'),
      },
      {
        key: 'drill',
        title: '2. 今日补漏（薄弱点短练）',
        desc: '拼写 + 句型，约 5–8 题',
        actionLabel: state.drill ? '再练一次' : '开始补漏',
        action: () => this.openDrill(),
      },
      {
        key: 'translate',
        title: '3. 回译本课',
        desc: '写完点「完成回译」',
        actionLabel: '去回译',
        action: () => {
          this.switchView('player');
          if (typeof this.onStartBackTranslate === 'function') {
            this.onStartBackTranslate();
          } else {
            document.getElementById('backTranslateBtn')?.click();
          }
        },
      },
      {
        key: 'vocab',
        title: '4. 生词本练习',
        desc: '轮盘测验巩固生词',
        actionLabel: '去测验',
        action: () => {
          if (typeof this.onOpenVocabQuiz === 'function') {
            this.onOpenVocabQuiz();
          } else {
            this.switchView('vocab');
            document.getElementById('startQuizBtn')?.click();
          }
        },
      },
    ];

    this.listEl.innerHTML = steps
      .map((step) => {
        const done = Boolean(state[step.key]);
        return `
          <li class="daily-plan-item ${done ? 'done' : ''}" data-step="${step.key}">
            <label class="daily-plan-check">
              <input type="checkbox" data-step-check="${step.key}" ${done ? 'checked' : ''} />
              <span class="daily-plan-text">
                <strong>${step.title}</strong>
                <small>${step.desc}</small>
              </span>
            </label>
            <button type="button" class="nav-btn small" data-step-action="${step.key}">${step.actionLabel}</button>
          </li>
        `;
      })
      .join('');

    this.listEl.querySelectorAll('[data-step-check]').forEach((input) => {
      input.addEventListener('change', () => {
        this.markStep(input.getAttribute('data-step-check'), input.checked);
      });
    });
    this.listEl.querySelectorAll('[data-step-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-step-action');
        const step = steps.find((s) => s.key === key);
        step?.action();
      });
    });
  }

  async buildQueue() {
    const vocabulary = await dataService.listVocabulary();
    const spellingWords = vocabulary.filter(
      (row) =>
        row.focus === 'spelling' ||
        (row.status === 'learning' && String(row.word || '').trim())
    );

    const spellingQuestions = shuffle(spellingWords)
      .slice(0, 4)
      .map((row) => ({
        id: `spell-${row.id || row.word}`,
        type: 'spelling',
        prompt: `拼写：${row.meaning || '（根据读音/语境）'} → ${String(row.word).length} 个字母`,
        hintWord: row.word,
        answer: String(row.word).trim(),
        accept: [new RegExp(`^${escapeRegExp(String(row.word).trim())}$`, 'i')],
        tip: row.context_sentence
          ? `语境：${row.context_sentence}`
          : '来自生词本 / 拼写重点。',
      }));

    const builtinNeeded = Math.max(3, 8 - spellingQuestions.length);
    const builtin = shuffle(BUILTIN_DRILLS).slice(0, builtinNeeded);
    return shuffle([...spellingQuestions, ...builtin]).slice(0, 8);
  }

  async openDrill() {
    this.switchView('dailyDrill');
    if (this.drillBody) {
      this.drillBody.innerHTML = '<p class="placeholder">正在出题…</p>';
    }
    try {
      this.queue = await this.buildQueue();
      this.index = 0;
      this.correctCount = 0;
      if (!this.queue.length) {
        this.drillBody.innerHTML =
          '<p class="placeholder">暂时没有可练内容。先去读课文或加几个生词吧。</p>';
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
    if (this.drillProgress) {
      this.drillProgress.textContent = `${this.index + 1} / ${total}`;
    }
    const masked =
      current.type === 'spelling'
        ? hintMask(current.answer)
        : '';
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <p class="drill-type">${current.type === 'spelling' ? '拼写' : current.type === 'fix' ? '改错' : '填空'}</p>
        <p class="drill-prompt">${escapeHTML(current.prompt)}</p>
        ${masked ? `<p class="drill-mask">${escapeHTML(masked)}</p>` : ''}
        <label class="settings-field">
          <span>你的答案</span>
          <input id="dailyDrillAnswer" type="text" autocomplete="off" />
        </label>
        <div class="settings-actions">
          <button id="dailyDrillSubmit" class="primary-btn" type="button">提交</button>
          <button id="dailyDrillSkip" class="nav-btn" type="button">跳过</button>
        </div>
        <div id="dailyDrillFeedback" class="drill-feedback" hidden></div>
      </div>
    `;
    const input = document.getElementById('dailyDrillAnswer');
    input?.focus();
    document.getElementById('dailyDrillSubmit')?.addEventListener('click', () => this.submitCurrent());
    document.getElementById('dailyDrillSkip')?.addEventListener('click', () => this.nextQuestion());
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submitCurrent();
    });
  }

  submitCurrent() {
    const current = this.queue[this.index];
    if (!current) return;
    const input = document.getElementById('dailyDrillAnswer');
    const feedback = document.getElementById('dailyDrillFeedback');
    const value = normalizeAnswer(input?.value);
    if (!value) {
      this.toast('先写答案再提交', 'error');
      return;
    }
    const ok = (current.accept || []).some((re) => re.test(value));
    if (ok) this.correctCount += 1;
    if (feedback) {
      feedback.hidden = false;
      feedback.className = `drill-feedback ${ok ? 'ok' : 'bad'}`;
      feedback.innerHTML = ok
        ? `✅ 正确。${escapeHTML(current.tip || '')}`
        : `❌ 参考：<strong>${escapeHTML(current.answer)}</strong><br/>${escapeHTML(
            current.tip || ''
          )}`;
    }
    const submitBtn = document.getElementById('dailyDrillSubmit');
    if (submitBtn) {
      submitBtn.textContent = '下一题';
      submitBtn.onclick = () => this.nextQuestion();
    }
  }

  nextQuestion() {
    this.index += 1;
    this.renderQuestion();
  }

  renderResult() {
    const total = this.queue.length;
    this.markDrillDone();
    if (this.drillProgress) this.drillProgress.textContent = '完成';
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <h3>今日补漏完成</h3>
        <p>答对 ${this.correctCount} / ${total} 题。</p>
        <p class="settings-note">建议接着做回译，再刷一轮生词测验。</p>
        <div class="settings-actions">
          <button id="dailyDrillAgain" class="nav-btn" type="button">再练一组</button>
          <button id="dailyDrillToTranslate" class="primary-btn" type="button">去回译</button>
        </div>
      </div>
    `;
    document.getElementById('dailyDrillAgain')?.addEventListener('click', () => this.openDrill());
    document
      .getElementById('dailyDrillToTranslate')
      ?.addEventListener('click', () => {
        this.markStep('translate', false);
        this.switchView('player');
        document.getElementById('backTranslateBtn')?.click();
      });
    this.toast('✅ 今日补漏已记一次');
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
