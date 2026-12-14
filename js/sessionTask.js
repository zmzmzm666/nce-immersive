/**
 * 一次任务（不按日期）
 * 一次任务 = 阅读一篇 + 回译一篇 + 弱项训练一次。
 *
 * 排队规则：
 * - 锚点 = 已保存回译记录里课号最大的一篇（中间只读没回译的断档不管）。
 * - 等待回译 = 锚点的下一篇；等待阅读 = 锚点的下下篇。
 * - 没有任务记录时，锚点至少为 BASELINE_ANCHOR（老大 2026-12-07 导出数据里最后回译的是新概念二第 20 课）。
 *
 * 登录且 user_state 表可用时，进度会与 Supabase 合并后多端同步；
 * 未登录、离线或表还没建时，仍只读写浏览器 localStorage。周报导出会带上合并后的结果。
 *
 * @module sessionTask
 */

import { ITEM_STATS_KEY, syncItemStats } from './drillAdapt.js';

export const TASK_BOOK_KEY = 'NCE2';
export const BASELINE_ANCHOR = 20;

export const CURRENT_KEY = 'nce.task.current';
export const HISTORY_KEY = 'nce.task.history';
export const DRILL_LOG_KEY = 'nce.task.drillLog';

/** 两端各最多约 200 条时，合并后仍尽量留下两边的记录 */
export const DRILL_LOG_LIMIT = 400;

const PUSH_DELAY_MS = 500;

export const COMPREHENSION_QUESTIONS = [
  { id: 'main', prompt: '这篇课文主要讲了什么？（可以用中文回答）' },
  { id: 'detail', prompt: '课文里有哪些重要细节？写出一两个。' },
  { id: 'unclear', prompt: '有哪句话或哪个词你没看懂？写下来（没有就写“无”）。' },
];

function readJSON(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(storage, key, value) {
  storage.setItem(key, JSON.stringify(value));
}

function nowISO() {
  return new Date().toISOString();
}

function clone(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function browserStorage() {
  return localStorage;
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

function makeEntryId(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function earlierStamp(a, b) {
  if (a && b) return a <= b ? a : b;
  return a || b || null;
}

function laterStamp(a, b) {
  if (a && b) return a >= b ? a : b;
  return a || b || null;
}

function hasProgress(task) {
  if (!task) return false;
  return Boolean(task.readDone || task.translateDone || task.drillDone || task.comprehension || task.completedAt);
}

/** 同一道任务：id 相同，或课号与阅读/回译目标都相同（两台电脑各自生成的 id 不一样） */
export function sameTask(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.id && b.id && a.id === b.id) return true;
  const bookA = a.bookKey || TASK_BOOK_KEY;
  const bookB = b.bookKey || TASK_BOOK_KEY;
  return bookA === bookB
    && Number(a.number) === Number(b.number)
    && Number(a.readLesson) === Number(b.readLesson)
    && Number(a.translateLesson) === Number(b.translateLesson);
}

function preferEarlierIdentity(a, b) {
  const aAt = a.createdAt || '';
  const bAt = b.createdAt || '';
  if (aAt && bAt && aAt !== bAt) return aAt < bAt ? a : b;
  if (aAt && !bAt) return a;
  if (bAt && !aAt) return b;
  return a;
}

function pickComprehension(a, b) {
  if (!a || !a.answers) return b || null;
  if (!b || !b.answers) return a || null;
  const as = a.submittedAt || '';
  const bs = b.submittedAt || '';
  return bs > as ? b : a;
}

/** 同一道任务：完成标记取并集，理解题留提交时间更晚的那份 */
export function mergeTaskRecords(a, b) {
  if (!a) return b ? clone(b) : null;
  if (!b) return clone(a);
  const earlier = preferEarlierIdentity(a, b);
  const later = earlier === a ? b : a;
  const readDone = Boolean(a.readDone || b.readDone);
  const translateDone = Boolean(a.translateDone || b.translateDone);
  const drillDone = Boolean(a.drillDone || b.drillDone);
  const merged = {
    ...later,
    ...earlier,
    readDone,
    translateDone,
    drillDone,
    comprehension: pickComprehension(a.comprehension, b.comprehension),
    createdAt: earlier.createdAt || later.createdAt || null,
    id: earlier.id || later.id,
  };
  const readDoneAt = readDone ? earlierStamp(a.readDoneAt, b.readDoneAt) : null;
  const translateDoneAt = translateDone ? earlierStamp(a.translateDoneAt, b.translateDoneAt) : null;
  const drillDoneAt = drillDone ? earlierStamp(a.drillDoneAt, b.drillDoneAt) : null;
  if (readDoneAt) merged.readDoneAt = readDoneAt;
  else delete merged.readDoneAt;
  if (translateDoneAt) merged.translateDoneAt = translateDoneAt;
  else delete merged.translateDoneAt;
  if (drillDoneAt) merged.drillDoneAt = drillDoneAt;
  else delete merged.drillDoneAt;
  const hadCompletedAt = Object.prototype.hasOwnProperty.call(a, 'completedAt')
    || Object.prototype.hasOwnProperty.call(b, 'completedAt');
  if (readDone && translateDone && drillDone) {
    merged.completedAt = earlierStamp(a.completedAt, b.completedAt)
      || laterStamp(readDoneAt, laterStamp(translateDoneAt, drillDoneAt))
      || merged.createdAt
      || null;
  } else if (hadCompletedAt) {
    merged.completedAt = null;
  } else {
    delete merged.completedAt;
  }
  return merged;
}

/**
 * 当前任务：任务号更大的胜出；任务号相同则开始时间更晚的胜出。
 * 若其实是同一道任务，完成标记再做并集。
 */
export function pickCurrentTask(localTask, remoteTask) {
  if (!localTask) return remoteTask ? clone(remoteTask) : null;
  if (!remoteTask) return clone(localTask);
  if (sameTask(localTask, remoteTask)) return mergeTaskRecords(localTask, remoteTask);
  const localNumber = Number(localTask.number) || 0;
  const remoteNumber = Number(remoteTask.number) || 0;
  if (localNumber !== remoteNumber) {
    return clone(localNumber > remoteNumber ? localTask : remoteTask);
  }
  const localStart = localTask.createdAt || '';
  const remoteStart = remoteTask.createdAt || '';
  if (localStart !== remoteStart) {
    return clone(localStart > remoteStart ? localTask : remoteTask);
  }
  return clone(localTask);
}

function foldIntoList(list, task) {
  if (!task) return;
  const index = list.findIndex((item) => sameTask(item, task));
  if (index === -1) list.push(clone(task));
  else list[index] = mergeTaskRecords(list[index], task);
}

function logKey(entry) {
  if (entry?.id) return `id:${entry.id}`;
  if (entry?.at) return `at:${entry.at}`;
  return `json:${JSON.stringify(entry)}`;
}

/** 训练记录按 id（没有 id 就按时间）取并集 */
export function mergeDrillLogs(localLog, remoteLog) {
  const map = new Map();
  for (const entry of [...(localLog || []), ...(remoteLog || [])]) {
    if (!entry || typeof entry !== 'object') continue;
    const key = logKey(entry);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, entry);
      continue;
    }
    const prevItems = Array.isArray(prev.items) ? prev.items.length : 0;
    const nextItems = Array.isArray(entry.items) ? entry.items.length : 0;
    if (nextItems > prevItems) map.set(key, entry);
  }
  return [...map.values()]
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')) || logKey(a).localeCompare(logKey(b)))
    .slice(-DRILL_LOG_LIMIT);
}

function copyStat(stat) {
  if (!stat || typeof stat !== 'object') return null;
  return {
    attempts: Number(stat.attempts) || 0,
    wrong: Number(stat.wrong) || 0,
    streak: Number(stat.streak) || 0,
    lastSeen: stat.lastSeen || null,
    lastWrong: stat.lastWrong || null,
  };
}

/** 尝试次数更多的胜出；次数相同则 lastSeen 更晚的胜出 */
export function pickItemStat(a, b) {
  const left = copyStat(a);
  const right = copyStat(b);
  if (!left) return right;
  if (!right) return left;
  if (left.attempts !== right.attempts) return left.attempts > right.attempts ? left : right;
  const leftSeen = left.lastSeen || '';
  const rightSeen = right.lastSeen || '';
  if (leftSeen !== rightSeen) return leftSeen > rightSeen ? left : right;
  return left;
}

function asStoredStats(stored) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return { items: {}, foldedKeys: [] };
  }
  return {
    items: stored.items && typeof stored.items === 'object' && !Array.isArray(stored.items) ? stored.items : {},
    foldedKeys: Array.isArray(stored.foldedKeys) ? stored.foldedKeys : [],
  };
}

/**
 * 先把合并后的做题记录分别折进两边的统计（避免漏掉另一台的新记录，也避免同一条记两次），
 * 再按「尝试更多 / lastSeen 更晚」逐题取值。
 */
export function mergeItemStats(localStored, remoteStored, mergedLog) {
  const fromLocal = syncItemStats(mergedLog, asStoredStats(localStored));
  const fromRemote = syncItemStats(mergedLog, asStoredStats(remoteStored));
  const ids = new Set([...Object.keys(fromLocal.stats), ...Object.keys(fromRemote.stats)]);
  const items = {};
  for (const id of ids) {
    const picked = pickItemStat(fromLocal.stats[id], fromRemote.stats[id]);
    if (picked && picked.attempts > 0) items[id] = picked;
  }
  const foldedKeys = [...new Set([...(fromLocal.stored.foldedKeys || []), ...(fromRemote.stored.foldedKeys || [])])].sort();
  return { items, foldedKeys };
}

export function normalizeSessionState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const history = Array.isArray(src.taskHistory) ? src.taskHistory : [];
  const drillLog = Array.isArray(src.drillLog) ? src.drillLog : [];
  const stats = asStoredStats(src.drillItemStats);
  return {
    currentTask: src.currentTask && typeof src.currentTask === 'object' ? src.currentTask : null,
    taskHistory: history.filter((task) => task && typeof task === 'object'),
    drillLog: drillLog.filter((entry) => entry && typeof entry === 'object'),
    drillItemStats: stats,
  };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function sessionStateFingerprint(state) {
  return stableStringify(JSON.parse(JSON.stringify(normalizeSessionState(state))));
}

/**
 * 合并两台设备上的一次任务进度。
 * 空的一边不会把另一边清掉。没有进度的「当前任务」在输给更高任务号时不写入历史，
 * 避免登录前本地临时生成的空任务把归档撑大。
 */
export function mergeSessionState(localRaw, remoteRaw) {
  const local = normalizeSessionState(localRaw);
  const remote = normalizeSessionState(remoteRaw);
  let current = pickCurrentTask(local.currentTask, remote.currentTask);
  const history = [];
  for (const task of [...local.taskHistory, ...remote.taskHistory]) foldIntoList(history, task);

  for (const extra of [local.currentTask, remote.currentTask]) {
    if (!extra || (current && sameTask(extra, current))) continue;
    const already = history.some((task) => sameTask(task, extra));
    if (already || hasProgress(extra)) foldIntoList(history, extra);
  }

  if (current) {
    const twins = history.filter((task) => sameTask(task, current));
    for (const twin of twins) current = mergeTaskRecords(current, twin);
    for (let i = history.length - 1; i >= 0; i -= 1) {
      if (sameTask(history[i], current)) history.splice(i, 1);
    }
  }

  history.sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0)
    || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

  const drillLog = mergeDrillLogs(local.drillLog, remote.drillLog);
  const drillItemStats = mergeItemStats(local.drillItemStats, remote.drillItemStats, drillLog);

  return {
    currentTask: current,
    taskHistory: history,
    drillLog,
    drillItemStats,
  };
}

export class SessionTaskStore {
  /**
   * @param {Object} [options]
   * @param {Object} [options.dataService]
   * @param {Storage} [options.storage]
   * @param {number} [options.pushDelayMs]
   */
  constructor({ dataService, storage, pushDelayMs } = {}) {
    this.dataService = dataService || null;
    this.storage = storage || browserStorage();
    this.pushDelayMs = Number.isFinite(pushDelayMs) ? pushDelayMs : PUSH_DELAY_MS;
    this._timer = null;
    this._syncPromise = null;
    this._pending = false;
    this._suspendPush = false;
    this._remoteOff = false;
    this._warnedMissing = false;
    this._listenersBound = false;
    this.onChange = null;
    this.onStatus = null;
    this.lastStatus = null;
  }

  notifyStatus(status, detail = {}) {
    this.lastStatus = status;
    if (typeof this.onStatus !== 'function') return;
    this.onStatus({
      status,
      taskChanged: Boolean(detail.taskChanged),
      taskNumber: detail.taskNumber ?? null,
    });
  }

  statusName(result) {
    if (result?.synced) return 'synced';
    if (result?.reason === 'unavailable') return 'unavailable';
    if (result?.reason === 'local') return 'local';
    return 'error';
  }

  retrySync() {
    this._remoteOff = false;
    return this.sync();
  }

  canSync() {
    const service = this.dataService;
    if (!service || typeof service.loadSessionState !== 'function') return false;
    if (typeof service.saveSessionState !== 'function') return false;
    if (service.mode === 'local') return false;
    if (!service.user?.id) return false;
    return true;
  }

  readSnapshot() {
    return normalizeSessionState({
      currentTask: readJSON(this.storage, CURRENT_KEY, null),
      taskHistory: readJSON(this.storage, HISTORY_KEY, []),
      drillLog: readJSON(this.storage, DRILL_LOG_KEY, []),
      drillItemStats: readJSON(this.storage, ITEM_STATS_KEY, null),
    });
  }

  writeSnapshot(state, { silent = false } = {}) {
    const next = normalizeSessionState(state);
    this._suspendPush = true;
    try {
      writeJSON(this.storage, CURRENT_KEY, next.currentTask);
      writeJSON(this.storage, HISTORY_KEY, next.taskHistory);
      writeJSON(this.storage, DRILL_LOG_KEY, next.drillLog);
      writeJSON(this.storage, ITEM_STATS_KEY, next.drillItemStats);
    } finally {
      this._suspendPush = false;
    }
    if (!silent) this.scheduleSync();
    return next;
  }

  getHistory() {
    const list = readJSON(this.storage, HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  saveHistory(list) {
    writeJSON(this.storage, HISTORY_KEY, list);
    this.scheduleSync();
  }

  readCurrent() {
    return readJSON(this.storage, CURRENT_KEY, null);
  }

  writeCurrent(task) {
    writeJSON(this.storage, CURRENT_KEY, task);
    this.scheduleSync();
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
    const translations = await this.listTranslationsSafe();
    const latest = latestBackTranslatedLesson(translations);
    // 回译列表返回后再读，避免把同步刚写好的任务用旧快照盖掉。
    let task = this.readCurrent();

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
    const list = readJSON(this.storage, DRILL_LOG_KEY, []);
    const safe = Array.isArray(list) ? list : [];
    safe.push({ ...entry, id: makeEntryId('drill'), at: nowISO() });
    writeJSON(this.storage, DRILL_LOG_KEY, safe.slice(-DRILL_LOG_LIMIT));
    this.scheduleSync();
  }

  getDrillLog() {
    const list = readJSON(this.storage, DRILL_LOG_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  /** 周报导出用：当前任务 + 已归档任务 + 弱项训练记录 + 逐题统计 */
  exportSnapshot() {
    return this.readSnapshot();
  }

  /**
   * 登录后、窗口重新聚焦、以及每次本地改动（防抖）时调用。
   * 拉取远端，与本地合并，再写回两边。远端不可用时保持本地数据不动。
   */
  sync() {
    if (!this.canSync()) {
      this.notifyStatus('local');
      return Promise.resolve({ synced: false, reason: 'local' });
    }
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._syncPromise) {
      this._pending = true;
      return this._syncPromise;
    }
    this._syncPromise = (async () => {
      this.notifyStatus('syncing');
      let result = { synced: false };
      do {
        this._pending = false;
        result = await this._syncOnce();
      } while (this._pending && this.canSync() && !this._remoteOff);
      this.notifyStatus(this.statusName(result), result);
      return result;
    })().finally(() => {
      this._syncPromise = null;
    });
    return this._syncPromise;
  }

  /** 立刻跑掉防抖中的同步。测试里用来代替等待定时器。 */
  flushSync() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    return this.sync();
  }

  scheduleSync() {
    if (this._suspendPush) return;
    if (this._remoteOff) return;
    if (!this.canSync()) return;
    this._pending = true;
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      this.sync();
    }, this.pushDelayMs);
    if (typeof this._timer.unref === 'function') this._timer.unref();
  }

  /**
   * 窗口重新获得焦点或从后台切回时再拉一次，换电脑不用手动刷新。
   * @param {{ onChange?: () => void }} [hooks]
   */
  bindAutoSync(hooks = {}) {
    if (hooks.onChange) this.onChange = hooks.onChange;
    if (this._listenersBound) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    this._listenersBound = true;
    window.addEventListener('focus', () => {
      this._remoteOff = false;
      this.sync();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this._remoteOff = false;
        this.sync();
      }
    });
  }

  async _syncOnce() {
    let remote;
    try {
      remote = await this.dataService.loadSessionState();
    } catch (error) {
      console.error('同步一次任务失败', error);
      return { synced: false, reason: 'error' };
    }
    if (!remote || remote.skipped) return { synced: false, reason: 'local' };
    if (remote.unavailable) {
      this._remoteOff = true;
      if (!this._warnedMissing) {
        this._warnedMissing = true;
        console.warn('user_state 表还不存在，一次任务进度只保存在这台浏览器。请在 Supabase SQL Editor 执行 schema.sql 里的 user_state 段。');
      }
      return { synced: false, reason: 'unavailable' };
    }
    if (remote.offline) return { synced: false, reason: 'offline' };

    // 本地快照必须在远端请求返回之后再读，这样等待期间写入的进度不会被旧快照盖掉。
    const local = this.readSnapshot();
    const merged = mergeSessionState(local, remote.payload);
    const localChanged = sessionStateFingerprint(local) !== sessionStateFingerprint(merged);
    const remoteChanged = sessionStateFingerprint(remote.payload) !== sessionStateFingerprint(merged);
    const beforeNumber = Number(local.currentTask?.number) || 0;
    const afterNumber = Number(merged.currentTask?.number) || 0;
    const taskNote = beforeNumber && afterNumber && beforeNumber !== afterNumber
      ? { taskChanged: true, taskNumber: afterNumber }
      : {};
    if (localChanged) {
      this.writeSnapshot(merged, { silent: true });
      this.onChange?.();
    }
    if (remoteChanged) {
      try {
        const saved = await this.dataService.saveSessionState(merged);
        if (saved?.unavailable) {
          this._remoteOff = true;
          if (!this._warnedMissing) {
            this._warnedMissing = true;
            console.warn('user_state 表还不存在，一次任务进度只保存在这台浏览器。请在 Supabase SQL Editor 执行 schema.sql 里的 user_state 段。');
          }
          return { synced: false, reason: 'unavailable', merged, ...taskNote };
        }
        if (!saved?.ok) return { synced: false, reason: 'offline', merged, ...taskNote };
      } catch (error) {
        console.error('写回一次任务进度失败', error);
        return { synced: false, reason: 'error', merged, ...taskNote };
      }
    }
    return { synced: true, merged, ...taskNote };
  }
}
