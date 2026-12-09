/**
 * 一次任务（不按日期）
 * 一次任务 = 阅读一篇 + 回译一篇 + 弱项训练一次。
 *
 * 排队规则：
 * - 锚点 = 已保存回译记录里课号最大的一篇（中间只读没回译的断档不管）。
 * - 等待回译 = 锚点的下一篇；等待阅读 = 锚点的下下篇。
 * - 没有任务记录时，锚点至少为 BASELINE_ANCHOR（老大 2026-12-07 导出数据里最后回译的是新概念二第 20 课）。
 *
 * 数据只存浏览器 localStorage，周报导出会带上。
 *
 * @module sessionTask
 */

export const TASK_BOOK_KEY = 'NCE2';
export const BASELINE_ANCHOR = 20;

const CURRENT_KEY = 'nce.task.current';
const HISTORY_KEY = 'nce.task.history';
const DRILL_LOG_KEY = 'nce.task.drillLog';

export const COMPREHENSION_QUESTIONS = [
  { id: 'main', prompt: '这篇课文主要讲了什么？（可以用中文回答）' },
  { id: 'detail', prompt: '课文里有哪些重要细节？写出一两个。' },
  { id: 'unclear', prompt: '有哪句话或哪个词你没看懂？写下来（没有就写“无”）。' },
];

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

function nowISO() {
  return new Date().toISOString();
}

/** 从 lesson_id（如 NCE2_L20）取课号；只认指定课本 */
export function lessonNumberFromId(lessonId, bookKey = TASK_BOOK_KEY) {
  const match = new RegExp(`^${bookKey}_L(\\d+)$`, 'i').exec(String(lessonId || '').trim());
  return match ? Number(match[1]) : null;
}

export function lessonIdOf(lessonNumber, bookKey = TASK_BOOK_KEY) {
  return `${bookKey}_L${lessonNumber}`;
}

export function latestBackTranslatedLesson(translations, bookKey = TASK_BOOK_KEY) {
  let max = 0;
  for (const row of translations || []) {
    const num = lessonNumberFromId(row.lesson_id, bookKey);
    if (num && num > max) max = num;
  }
  return max;
}

function makeTask(anchor, number) {
  return {
    id: `task-${number}-${Date.now()}`,
    number,
    bookKey: TASK_BOOK_KEY,
    anchorLesson: anchor,
    readLesson: anchor + 2,
    translateLesson: anchor + 1,
    readDone: false,
    translateDone: false,
    drillDone: false,
    comprehension: null,
    createdAt: nowISO(),
    completedAt: null,
  };
}

export function isTaskComplete(task) {
  return Boolean(task && task.readDone && task.translateDone && task.drillDone);
}

export class SessionTaskStore {
  constructor({ dataService }) {
    this.dataService = dataService;
  }

  getHistory() {
    const list = readJSON(HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  saveHistory(list) {
    writeJSON(HISTORY_KEY, list);
  }

  readCurrent() {
    return readJSON(CURRENT_KEY, null);
  }

  writeCurrent(task) {
    writeJSON(CURRENT_KEY, task);
  }

  async listTranslationsSafe() {
    try {
      return (await this.dataService.listTranslations()) || [];
    } catch {
      return [];
    }
  }

  /**
   * 取当前任务。已完成的任务会归档，但不会自动开下一次，等用户点「开始下一次任务」。
   */
  async getCurrentTask() {
    let task = this.readCurrent();
    const translations = await this.listTranslationsSafe();
    const latest = latestBackTranslatedLesson(translations);

    if (!task) {
      const history = this.getHistory();
      const lastArchived = history.length ? history[history.length - 1] : null;
      const anchor = Math.max(
        latest,
        lastArchived ? lastArchived.translateLesson : 0,
        lastArchived ? 0 : BASELINE_ANCHOR
      );
      task = makeTask(anchor, history.length + 1);
      this.writeCurrent(task);
      return task;
    }

    // 在别处（自选课文）回译了本任务指定的那篇，也算完成
    if (!task.translateDone) {
      const hit = translations.some(
        (row) => lessonNumberFromId(row.lesson_id, task.bookKey) === task.translateLesson
      );
      if (hit) {
        task.translateDone = true;
        task.translateDoneAt = task.translateDoneAt || nowISO();
        this.writeCurrent(task);
      }
    }
    return task;
  }

  updateCurrent(patch) {
    const task = this.readCurrent();
    if (!task) return null;
    const next = { ...task, ...patch };
    this.writeCurrent(next);
    return next;
  }

  markStep(step, done = true) {
    const key = { read: 'readDone', translate: 'translateDone', drill: 'drillDone' }[step];
    if (!key) return null;
    const task = this.readCurrent();
    if (!task) return null;
    if (Boolean(task[key]) === Boolean(done)) return task;
    return this.updateCurrent({ [key]: Boolean(done), [`${key}At`]: done ? nowISO() : null });
  }

  /** 回译保存后调用：只有保存的是本任务指定的那篇才算完成 */
  noteTranslationSaved(lessonId) {
    const task = this.readCurrent();
    if (!task) return null;
    if (lessonNumberFromId(lessonId, task.bookKey) === task.translateLesson) {
      return this.markStep('translate', true);
    }
    return task;
  }

  saveComprehension(lessonNumber, answers) {
    const task = this.readCurrent();
    if (!task) return null;
    const comprehension = {
      lessonId: lessonIdOf(lessonNumber, task.bookKey),
      lessonNumber,
      submittedAt: nowISO(),
      answers,
    };
    return this.updateCurrent({ comprehension, readDone: true, readDoneAt: nowISO() });
  }

  /** 归档已完成的当前任务，并按最新回译进度开下一次 */
  async startNextTask() {
    const task = this.readCurrent();
    const history = this.getHistory();
    if (task && isTaskComplete(task)) {
      history.push({ ...task, completedAt: task.completedAt || nowISO() });
      this.saveHistory(history);
    }
    const translations = await this.listTranslationsSafe();
    const latest = latestBackTranslatedLesson(translations);
    const anchor = Math.max(latest, task ? task.translateLesson : 0, BASELINE_ANCHOR);
    const next = makeTask(anchor, history.length + 1);
    this.writeCurrent(next);
    return next;
  }

  logDrill(entry) {
    const list = readJSON(DRILL_LOG_KEY, []);
    list.push({ at: nowISO(), ...entry });
    writeJSON(DRILL_LOG_KEY, list.slice(-200));
  }

  getDrillLog() {
    const list = readJSON(DRILL_LOG_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  /** 周报导出用：当前任务 + 已归档任务 + 弱项训练记录 */
  exportSnapshot() {
    return {
      currentTask: this.readCurrent(),
      taskHistory: this.getHistory(),
      drillLog: this.getDrillLog(),
    };
  }
}
