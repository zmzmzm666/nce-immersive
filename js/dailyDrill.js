/**
 * 首页「一次任务清单」 + 弱项专项训练
 * 任务进度由 sessionTask.js 管理，不按日期重置。
 *
 * @module dailyDrill
 */

import { dataService } from './data.js';
import { isTaskComplete } from './sessionTask.js';

/** 弱项专项题库：覆盖摸底和语法课发现的全部薄弱点 */
const BUILTIN_DRILLS = [
  // 拼写
  { id: 'sp-caught', category: '拼写', type: 'spelling', prompt: '拼写：抓住（catch 的过去式）', answer: 'caught', tip: 'c + augh + t，和 taught、daughter 一样是 augh。' },
  { id: 'sp-receive', category: '拼写', type: 'spelling', prompt: '拼写：收到', answer: 'receive', tip: 'i before e, except after c：rec-ei-ve。' },
  { id: 'sp-favourite', category: '拼写', type: 'spelling', prompt: '拼写：最喜欢的（英式）', answer: 'favourite', tip: 'favour + ite，中间是 ou。' },
  { id: 'sp-immediately', category: '拼写', type: 'spelling', prompt: '拼写：立刻', answer: 'immediately', tip: 'im-medi-ate-ly，两个 m。' },
  { id: 'sp-brother', category: '拼写', type: 'spelling', prompt: '拼写：兄弟', answer: 'brother', tip: 'bro-ther，不要写成 borother。' },
  { id: 'sp-week', category: '拼写', type: 'spelling', prompt: '拼写：星期、周（不是“弱”）', answer: 'week', tip: 'week 是周；weak 是弱。' },
  { id: 'sp-cute', category: '拼写', type: 'spelling', prompt: '拼写：可爱的', answer: 'cute', tip: 'c-u-t-e，不要写成 cuet。' },

  // 不规则动词
  { id: 'irr-catch', category: '不规则动词', type: 'fill', prompt: '写出 catch 的过去式：', answer: 'caught', tip: 'catch → caught（不是 catched）。' },
  { id: 'irr-drink', category: '不规则动词', type: 'fill', prompt: '写出 drink 的过去式：', answer: 'drank', tip: 'drink → drank（过去式）；drunk 是过去分词。' },
  { id: 'irr-take', category: '不规则动词', type: 'fill', prompt: '写出 take 的过去式：', answer: 'took', tip: 'take → took（不是 taked）。' },
  { id: 'irr-run', category: '不规则动词', type: 'fill', prompt: '写出 run 的过去式：', answer: 'ran', tip: 'run → ran（不是 runed）。' },
  { id: 'irr-bring', category: '不规则动词', type: 'fill', prompt: '写出 bring 的过去式：', answer: 'brought', tip: 'bring → brought。' },
  { id: 'irr-see-pp', category: '不规则动词', type: 'fill', prompt: '填空：I have never ______ snow.（see 的过去分词）', answer: 'seen', tip: 'see → saw → seen，have 后面用过去分词。' },
  { id: 'irr-did-see', category: '不规则动词', type: 'fix', prompt: '改错：Did you saw him yesterday?', answer: 'Did you see him yesterday?', tip: '有 did，后面的动词回原形。' },
  { id: 'irr-didnt-go', category: '不规则动词', type: 'fix', prompt: "改错：She didn't went to work on Monday.", answer: "She didn't go to work on Monday.", tip: "didn't 后面用原形 go。" },

  // be 和句子骨架
  { id: 'be-want', category: 'be 和句子骨架', type: 'fix', prompt: '改错：I am want a cup of tea.', answer: 'I want a cup of tea.', tip: '动作动词前面不加 be。' },
  { id: 'be-work', category: 'be 和句子骨架', type: 'fix', prompt: '改错：She is work in a bank.', answer: 'She works in a bank.', tip: '实义动词直接作谓语；主语 she，现在时加 -s。' },
  { id: 'be-cute', category: 'be 和句子骨架', type: 'fix', prompt: '改错：The cat very cute.', answer: 'The cat was very cute.', tip: '形容词前面要有 be。讲过去的事用 was。' },
  { id: 'be-tired-yesterday', category: 'be 和句子骨架', type: 'fix', prompt: '改错：Why are you so tired yesterday?', answer: 'Why were you so tired yesterday?', tip: 'yesterday 表示过去，be 用 was/were。' },

  // 问句
  { id: 'q-received', category: '问句', type: 'fix', prompt: '改错：When did you received the letter?', answer: 'When did you receive the letter?', tip: 'did 已经表示过去，receive 用原形。' },
  { id: 'q-where', category: '问句', type: 'fix', prompt: '改错：Where he went yesterday?', answer: 'Where did he go yesterday?', tip: '疑问词 + did + 主语 + 动词原形。' },
  { id: 'q-what-time', category: '问句', type: 'translate', prompt: '翻译：你昨天几点到家的？', answer: 'What time did you get home yesterday?', accept: [/^what time did you (get|come|arrive) (back )?home yesterday\??$/i, /^when did you (get|come|arrive) (back )?home yesterday\??$/i], tip: '问几点用 What time；“到家”用 get home / come home，back 不能单独当动词。' },
  { id: 'q-how-many', category: '问句', type: 'translate', prompt: '翻译：他上周买了几本书？', answer: 'How many books did he buy last week?', tip: 'How many + 名词 + did + 主语 + 动词原形；last week 前不加 at。' },

  // 第三人称单数
  { id: '3sg-likes', category: '第三人称单数', type: 'fix', prompt: '改错：My brother is an engineer, he like his job.', answer: 'My brother is an engineer, and he likes his job.', tip: 'he/she/it + 现在时，动词加 -s；两句话用 and 连接。' },
  { id: '3sg-goes', category: '第三人称单数', type: 'fill', prompt: '填空：He ______ (go) to school by bus every day.', answer: 'goes', tip: '第三人称单数，go → goes。' },

  // 现在完成时
  { id: 'pf-has-been', category: '现在完成时', type: 'fill', prompt: '填空：He __________ there for six months.（他已经在那儿六个月了）', answer: 'has been', tip: '现在完成时：has/have been … for + 时长。' },
  { id: 'pf-three-years', category: '现在完成时', type: 'fix', prompt: '改错（现在还在学）：I learned English for three years.', answer: 'I have learned English for three years.', accept: [/^i have (learned|been learning|studied|been studying) english for three years\.?$/i], tip: '一直持续到现在，用 have/has + 过去分词，或 have been doing。' },
  { id: 'pf-been-to', category: '现在完成时', type: 'fix', prompt: '改错：Have you ever gone Shanghai?', answer: 'Have you ever been to Shanghai?', tip: '去过某地：have been to；have gone to 是去了还没回来。' },
  { id: 'pf-since', category: '现在完成时', type: 'fill', prompt: '填 for 或 since：She has been ill ______ Monday.', answer: 'since', tip: 'since + 起点；for + 一段时间。' },
  { id: 'pf-yet', category: '现在完成时', type: 'translate', prompt: '翻译：他还没回家。', answer: "He hasn't come home yet.", accept: [/^he (has not|hasn't) (come|got|gotten|returned) (back )?home yet\.?$/i], tip: '否定的完成时 + yet 放句尾。' },

  // 冠词
  { id: 'art-engineer', category: '冠词', type: 'fill', prompt: '填 a / an / the 或不填：Tim is ______ engineer.', answer: 'an', tip: '元音音素开头用 an。' },
  { id: 'art-park', category: '冠词', type: 'fix', prompt: "改错：I didn't go to park last Sunday.", answer: "I didn't go to the park last Sunday.", tip: '双方都知道的那个公园，用 the park。' },
  { id: 'art-bed', category: '冠词', type: 'fill', prompt: '填 a / an / the 或不填（不填就写 ×）：She goes to ______ bed at eleven.', answer: '×', accept: [/^(×|x|不填|\/|无|-)$/i], tip: 'go to bed 是固定短语，不加冠词。' },
  { id: 'art-piano', category: '冠词', type: 'fill', prompt: '填 a / an / the 或不填：He can play ______ piano.', answer: 'the', tip: '乐器前加 the：play the piano。' },
  { id: 'art-second', category: '冠词', type: 'fill', prompt: '填 a 或 the：I bought ______ book. ______ book is very interesting.（第二空）', answer: 'the', tip: '第二次提到同一个东西，用 the。' },

  // 介词和搭配
  { id: 'prep-sunday-afternoon', category: '介词和搭配', type: 'fill', prompt: '填 at / on / in 或不填：We went to the park ______ Sunday afternoon.', answer: 'on', tip: '具体某一天（包括某天的上午/下午）用 on。' },
  { id: 'prep-last-night', category: '介词和搭配', type: 'fill', prompt: '填 at / on / in 或不填（不填就写 ×）：He came back ______ last night.', answer: '×', accept: [/^(×|x|不填|\/|无|-)$/i], tip: 'last / this / next / every 前面不加介词。' },
  { id: 'col-interested', category: '介词和搭配', type: 'fill', prompt: "填空：I'm not really interested __________ fishing.", answer: 'in', tip: '固定搭配：interested in。' },
  { id: 'col-good-at', category: '介词和搭配', type: 'fill', prompt: '填空：He is good ______ maths.', answer: 'at', tip: '固定搭配：be good at。' },
  { id: 'col-arrive-in', category: '介词和搭配', type: 'fill', prompt: '填空：We arrived ______ Shanghai at night.', answer: 'in', tip: 'arrive in + 城市/国家；arrive at + 小地点。' },
  { id: 'col-wait-for', category: '介词和搭配', type: 'fill', prompt: "填空：I'm waiting ______ my friend.", answer: 'for', tip: '固定搭配：wait for。' },
  { id: 'col-business', category: '介词和搭配', type: 'fill', prompt: "填空：It's none of your __________.", answer: 'business', tip: '固定说法：none of your business。' },

  // 词的用法
  { id: 'use-well', category: '词的用法', type: 'fix', prompt: '改错：Did you sleep good last night?', answer: 'Did you sleep well last night?', tip: '修饰动词用副词 well；good 是形容词。' },
  { id: 'use-brought-me', category: '词的用法', type: 'translate', prompt: '翻译：他昨天给我带了一本书。', answer: 'He brought me a book yesterday.', accept: [/^he brought (me a book|a book (for|to) me) yesterday\.?$/i], tip: '中文的“给我”要译出来：brought me / brought … for me。' },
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

const TYPE_LABELS = { spelling: '拼写', fix: '改错', fill: '填空', translate: '翻译' };

function answerPatterns(item) {
  if (Array.isArray(item.accept) && item.accept.length) return item.accept;
  return [new RegExp(`^${escapeRegExp(String(item.answer).trim())}[.?!]?$`, 'i')];
}

export class DailyDrillManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   * @param {import('./sessionTask.js').SessionTaskStore} deps.taskStore
   * @param {(kind: 'read'|'translate') => void} [deps.onOpenTaskLesson]
   */
  constructor({ toast, switchView, taskStore, onOpenTaskLesson }) {
    this.toast = toast;
    this.switchView = switchView;
    this.taskStore = taskStore;
    this.onOpenTaskLesson = onOpenTaskLesson;

    this.homeBody = document.getElementById('taskHomeBody');
    this.drillBody = document.getElementById('dailyDrillBody');
    this.drillProgress = document.getElementById('dailyDrillProgress');

    this.queue = [];
    this.index = 0;
    this.correctCount = 0;
    this.answered = false;
    this.answers = [];
  }

  init() {
    const backBtn = document.getElementById('dailyDrillBackBtn');
    backBtn?.addEventListener('click', () => this.switchView('home'));
    this.renderHome();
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
        desc: task.drillDone ? '本次任务已练过，可以再练一组。' : '约 12 题，每类薄弱点至少一题。答完按回车进入下一题。',
        actionLabel: task.drillDone ? '再练一组' : '开始训练',
      },
    ];

    const doneCount = steps.filter((s) => s.done).length;

    this.homeBody.innerHTML = `
      <div class="task-home-head">
        <div>
          <h2>📋 第 ${task.number} 次任务</h2>
          <p class="task-home-sub">一次任务 = 阅读一篇 + 回译一篇 + 弱项训练一次，不按日期计算。已完成 ${doneCount} / 3。</p>
        </div>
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
            ? '<p class="task-complete-note">🎉 这次任务三项都完成了。</p><button type="button" class="primary-btn" id="taskNextBtn">开始下一次任务</button>'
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

    const vocabSpelling = shuffle(spellingWords)
      .slice(0, 3)
      .map((row) => ({
        id: `spell-${row.id || row.word}`,
        category: '生词本拼写',
        type: 'spelling',
        prompt: `拼写：${row.meaning || '（根据读音/语境）'} → ${String(row.word).length} 个字母`,
        answer: String(row.word).trim(),
        accept: [new RegExp(`^${escapeRegExp(String(row.word).trim())}$`, 'i')],
        tip: row.context_sentence ? `语境：${row.context_sentence}` : '来自生词本 / 拼写重点。',
      }));

    // 每个薄弱点类别至少抽一题
    const categories = [...new Set(BUILTIN_DRILLS.map((item) => item.category))];
    const picked = [];
    for (const category of shuffle(categories)) {
      const pool = BUILTIN_DRILLS.filter((item) => item.category === category);
      picked.push(shuffle(pool)[0]);
    }

    const target = 12;
    const used = new Set(picked.map((item) => item.id));
    const rest = shuffle(BUILTIN_DRILLS.filter((item) => !used.has(item.id)));
    const queue = [...vocabSpelling, ...picked];
    while (queue.length < target && rest.length) queue.push(rest.pop());
    return shuffle(queue).slice(0, target);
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
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <p class="drill-type">${escapeHTML(current.category || '')} · ${TYPE_LABELS[current.type] || '填空'}</p>
        <p class="drill-prompt">${escapeHTML(current.prompt)}</p>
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
    const ok = answerPatterns(current).some((re) => re.test(value));
    if (ok) this.correctCount += 1;
    this.answered = true;
    this.answers.push({
      id: current.id,
      category: current.category || '',
      prompt: current.prompt,
      userAnswer: value,
      expected: current.answer,
      correct: ok,
    });
    if (input) input.readOnly = true;
    if (feedback) {
      feedback.hidden = false;
      feedback.className = `drill-feedback ${ok ? 'ok' : 'bad'}`;
      feedback.innerHTML = ok
        ? `✅ 正确。${escapeHTML(current.tip || '')}`
        : `❌ 参考：<strong>${escapeHTML(current.answer)}</strong><br/>${escapeHTML(current.tip || '')}`;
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
    if (this.drillProgress) this.drillProgress.textContent = '完成';

    const wrong = this.answers.filter((a) => !a.correct);
    this.drillBody.innerHTML = `
      <div class="drill-card">
        <h3>弱项训练完成</h3>
        <p>答对 ${this.correctCount} / ${total} 题。结果会随周报导出，周末一起看。</p>
        ${
          wrong.length
            ? `<ul class="drill-wrong-list">${wrong
                .map(
                  (a) =>
                    `<li><span>${escapeHTML(a.prompt)}</span><br/>你的答案：${escapeHTML(
                      a.skipped ? '（跳过）' : a.userAnswer
                    )}　参考：<strong>${escapeHTML(a.expected)}</strong></li>`
                )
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
