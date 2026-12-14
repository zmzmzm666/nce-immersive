/**
 * 一次任务进度的合并与同步。不连真实 Supabase，存储和远端都是桩。
 * 用法：node scripts/session-task-merge.test.mjs
 */

import { ITEM_STATS_KEY, dateKeyFromISO, syncItemStats } from '../js/drillAdapt.js';
import {
  CURRENT_KEY,
  DRILL_LOG_KEY,
  HISTORY_KEY,
  SessionTaskStore,
  mergeSessionState,
} from '../js/sessionTask.js';

const originalWarn = console.warn;
console.warn = (...args) => {
  if (String(args[0] || '').includes('user_state')) return;
  originalWarn(...args);
};

let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
}

function task(partial = {}) {
  return {
    id: 'task-1-a',
    number: 1,
    bookKey: 'NCE2',
    anchorLesson: 20,
    readLesson: 22,
    translateLesson: 21,
    readDone: false,
    translateDone: false,
    drillDone: false,
    comprehension: null,
    createdAt: '2026-12-10T00:00:00.000Z',
    completedAt: null,
    ...partial,
  };
}

function emptyState(partial = {}) {
  return {
    currentTask: null,
    taskHistory: [],
    drillLog: [],
    drillItemStats: { items: {}, foldedKeys: [] },
    ...partial,
  };
}

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function remoteService(remote) {
  return {
    mode: 'supabase',
    user: remote.user === undefined ? { id: 'user-1' } : remote.user,
    async loadSessionState() {
      remote.loads += 1;
      if (remote.loadResult) return remote.loadResult;
      return { payload: remote.payload };
    },
    async saveSessionState(payload) {
      remote.saves.push(JSON.parse(JSON.stringify(payload)));
      if (remote.saveResult) return remote.saveResult;
      remote.payload = JSON.parse(JSON.stringify(payload));
      return { ok: true };
    },
  };
}

function blankRemote(extra = {}) {
  return { payload: null, loads: 0, saves: [], ...extra };
}

const comprehension = {
  lessonId: 'NCE2_L22',
  lessonNumber: 22,
  submittedAt: '2026-12-10T01:00:00.000Z',
  answers: [{ id: 'main', prompt: '这篇课文主要讲了什么？', answer: '讲了一只猫' }],
};

// 电脑 A 做完任务 1 并开始任务 2；电脑 B 还停在任务 1，只有回译完成。
{
  const archived = task({
    readDone: true,
    translateDone: true,
    drillDone: true,
    readDoneAt: '2026-12-10T01:00:00.000Z',
    translateDoneAt: '2026-12-10T02:00:00.000Z',
    drillDoneAt: '2026-12-10T03:00:00.000Z',
    completedAt: '2026-12-10T03:00:00.000Z',
    comprehension,
  });
  const task2 = task({
    id: 'task-2-a',
    number: 2,
    anchorLesson: 21,
    readLesson: 23,
    translateLesson: 22,
    createdAt: '2026-12-10T04:00:00.000Z',
  });
  const onB = task({
    id: 'task-1-b',
    translateDone: true,
    translateDoneAt: '2026-12-11T00:00:00.000Z',
    createdAt: '2026-12-11T00:00:00.000Z',
  });
  const merged = mergeSessionState(
    emptyState({
      currentTask: task2,
      taskHistory: [archived],
      drillLog: [{ id: 'drill-a', at: '2026-12-10T03:00:00.000Z', taskNumber: 1, correct: 8, total: 12, items: [] }],
    }),
    emptyState({
      currentTask: onB,
      drillLog: [{ id: 'drill-b', at: '2026-12-09T03:00:00.000Z', taskNumber: 1, correct: 4, total: 12, items: [] }],
    })
  );
  assert(merged.currentTask.number === 2, '更高的任务号应成为当前任务');
  assert(merged.currentTask.readLesson === 23, '当前任务应是电脑 A 的任务 2');
  assert(merged.taskHistory.length === 1, '任务 1 只归档一次');
  assert(merged.taskHistory[0].readDone === true, '阅读完成标记取并集');
  assert(merged.taskHistory[0].translateDone === true, '回译完成标记取并集');
  assert(merged.taskHistory[0].drillDone === true, '训练完成标记取并集');
  assert(merged.taskHistory[0].comprehension.answers[0].answer === '讲了一只猫', '理解题答案留在归档里');
  assert(merged.drillLog.map((entry) => entry.id).join(',') === 'drill-b,drill-a', '训练记录按时间取并集');
}

// 同一道任务：完成标记取或，理解题留更晚的那份，不进历史。
{
  const laterAnswers = {
    ...comprehension,
    submittedAt: '2026-12-12T00:00:00.000Z',
    answers: [{ id: 'main', prompt: '这篇课文主要讲了什么？', answer: '改过的答案' }],
  };
  const merged = mergeSessionState(
    emptyState({
      currentTask: task({
        readDone: true,
        readDoneAt: '2026-12-10T01:00:00.000Z',
        comprehension,
      }),
    }),
    emptyState({
      currentTask: task({
        id: 'task-1-b',
        createdAt: '2026-12-12T00:00:00.000Z',
        translateDone: true,
        translateDoneAt: '2026-12-12T01:00:00.000Z',
        comprehension: laterAnswers,
      }),
    })
  );
  assert(merged.currentTask.readDone && merged.currentTask.translateDone, '同一任务的完成标记取并集');
  assert(merged.currentTask.drillDone === false, '没做的步骤保持未完成');
  assert(merged.currentTask.id === 'task-1-a', '保留更早的任务 id');
  assert(merged.currentTask.comprehension.answers[0].answer === '改过的答案', '理解题用提交更晚的一份');
  assert(merged.taskHistory.length === 0, '还在进行的任务不进历史');
}

// 任务号相同但不是同一课：开始更晚的当前任务胜出。
{
  const merged = mergeSessionState(
    emptyState({
      currentTask: task({ createdAt: '2026-12-08T00:00:00.000Z', readDone: true }),
    }),
    emptyState({
      currentTask: task({
        id: 'task-1-later',
        readLesson: 30,
        translateLesson: 29,
        anchorLesson: 28,
        createdAt: '2026-12-13T00:00:00.000Z',
        drillDone: true,
      }),
    })
  );
  assert(merged.currentTask.id === 'task-1-later', '任务号相同则更晚开始的当前任务胜出');
  assert(merged.currentTask.readDone !== true, '不同课文的完成标记不合并');
  assert(merged.taskHistory.some((item) => item.readDone && item.readLesson === 22), '有进度的另一份进入历史');
}

// 训练记录：有 id 按 id，没有 id 按时间；同一条留下题目更多的那份。
{
  const merged = mergeSessionState(
    emptyState({
      drillLog: [
        { id: 'a', at: '2026-12-01T00:00:00.000Z', items: [{ id: 'x' }] },
        { at: '2026-12-02T00:00:00.000Z', items: [{ id: 'y' }] },
      ],
    }),
    emptyState({
      drillLog: [
        { at: '2026-12-02T00:00:00.000Z', items: [{ id: 'y' }, { id: 'z' }] },
        { id: 'c', at: '2026-12-03T00:00:00.000Z', items: [{ id: 'w' }] },
      ],
    })
  );
  assert(merged.drillLog.length === 3, '训练记录按 id / 时间去重后应剩 3 条');
  const middle = merged.drillLog.find((entry) => entry.at === '2026-12-02T00:00:00.000Z');
  assert(middle.items.length === 2, '同一时间戳保留题目更多的记录');
}

// 逐题统计：另一台的新记录要累加；截断历史里更多的尝试次数要留下。
{
  const localLog = [{
    id: 'l1',
    at: '2026-12-01T00:00:00.000Z',
    items: [{ id: 'sp-caught', correct: false }],
  }];
  const remoteLog = [{
    id: 'r1',
    at: '2026-12-10T00:00:00.000Z',
    items: [{ id: 'sp-caught', correct: true }],
  }];
  const localFolded = syncItemStats(localLog, null).stored;
  const remoteFolded = syncItemStats(remoteLog, null).stored;
  const merged = mergeSessionState(
    emptyState({
      drillLog: localLog,
      drillItemStats: {
        items: {
          'sp-caught': { ...localFolded.items['sp-caught'], attempts: 5, wrong: 4 },
        },
        foldedKeys: localFolded.foldedKeys,
      },
    }),
    emptyState({
      drillLog: remoteLog,
      drillItemStats: remoteFolded,
    })
  );
  const stat = merged.drillItemStats.items['sp-caught'];
  assert(stat.attempts === 6, '截断历史的 5 次加上另一台还没折进去的 1 次');
  assert(stat.lastSeen === dateKeyFromISO('2026-12-10T00:00:00.000Z'), 'lastSeen 跟到更新的那次');
}

// 次数相同则 lastSeen 更晚的那条胜出。
{
  const log = [{ id: 'only', at: '2026-12-01T00:00:00.000Z', items: [{ id: 'sp-week', correct: true }] }];
  const folded = syncItemStats(log, null).stored.foldedKeys;
  const merged = mergeSessionState(
    emptyState({
      drillLog: log,
      drillItemStats: {
        items: { 'sp-week': { attempts: 2, wrong: 1, streak: 0, lastSeen: '2026-12-01', lastWrong: '2026-12-01' } },
        foldedKeys: folded,
      },
    }),
    emptyState({
      drillLog: log,
      drillItemStats: {
        items: { 'sp-week': { attempts: 2, wrong: 0, streak: 2, lastSeen: '2026-12-08', lastWrong: null } },
        foldedKeys: folded,
      },
    })
  );
  assert(merged.drillItemStats.items['sp-week'].lastSeen === '2026-12-08', '次数相同取更晚的 lastSeen');
  assert(merged.drillItemStats.items['sp-week'].streak === 2, '连对次数跟着胜出的那条统计');
}

// 空的一边不能把另一边清掉。没有进度的临时任务不能把更高任务号的历史撑大。
{
  const local = emptyState({
    currentTask: task({ translateDone: true, translateDoneAt: '2026-12-11T00:00:00.000Z' }),
    drillLog: [{ id: 'keep', at: '2026-12-11T00:00:00.000Z', items: [] }],
  });
  const kept = mergeSessionState(local, null);
  assert(kept.currentTask.translateDone === true, '空远端不能清掉本地进度');
  assert(kept.drillLog.length === 1, '空远端不能清掉本地训练记录');

  const remote = emptyState({
    currentTask: task({ id: 'task-2-a', number: 2, readLesson: 23, translateLesson: 22, anchorLesson: 21 }),
    taskHistory: [task({ readDone: true, translateDone: true, drillDone: true, completedAt: '2026-12-10T03:00:00.000Z' })],
  });
  const adopted = mergeSessionState(null, remote);
  assert(adopted.currentTask.number === 2, '空本地应采用远端当前任务');
  assert(adopted.taskHistory.length === 1, '空本地应采用远端历史');

  const fresh = mergeSessionState(
    emptyState({ currentTask: task({ id: 'fresh', createdAt: '2026-12-14T00:00:00.000Z' }) }),
    remote
  );
  assert(fresh.currentTask.number === 2, '没有进度的本地空任务不盖过更高任务号');
  assert(fresh.taskHistory.length === 1, '没有进度的本地空任务不写入历史');
}

// 登录后：本地与远端合并，写回两边。表不存在或未登录时本地原样保留。
{
  const storage = memoryStorage({
    [CURRENT_KEY]: JSON.stringify(task({
      id: 'task-1-b',
      translateDone: true,
      translateDoneAt: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-11T00:00:00.000Z',
    })),
    [HISTORY_KEY]: JSON.stringify([]),
    [DRILL_LOG_KEY]: JSON.stringify([]),
    [ITEM_STATS_KEY]: JSON.stringify({ items: {}, foldedKeys: [] }),
  });
  const remote = blankRemote({
    payload: emptyState({
      currentTask: task({
        id: 'task-2-a',
        number: 2,
        anchorLesson: 21,
        readLesson: 23,
        translateLesson: 22,
        createdAt: '2026-12-10T04:00:00.000Z',
      }),
      taskHistory: [task({
        readDone: true,
        translateDone: true,
        drillDone: true,
        completedAt: '2026-12-10T03:00:00.000Z',
        comprehension,
      })],
    }),
  });
  let changes = 0;
  const store = new SessionTaskStore({
    dataService: remoteService(remote),
    storage,
    pushDelayMs: 0,
  });
  store.onChange = () => {
    changes += 1;
  };
  const result = await store.sync();
  assert(result.synced === true, '两端都有数据时应同步成功');
  assert(JSON.parse(storage.getItem(CURRENT_KEY)).number === 2, '合并结果写回本地当前任务');
  assert(JSON.parse(storage.getItem(HISTORY_KEY))[0].readDone === true, '归档里的阅读完成写回本地');
  assert(remote.saves.length === 1, '合并结果写回远端');
  assert(remote.saves[0].currentTask.number === 2, '远端保存的是任务 2');
  assert(remote.saves[0].taskHistory[0].comprehension.answers[0].answer === '讲了一只猫', '远端保留理解题');
  assert(changes === 1, '本地进度变化时通知界面');
  await store.sync();
  assert(remote.saves.length === 1, '没有新变化时不再写远端');

  store.logDrill({ taskNumber: 2, correct: 1, total: 1, items: [{ id: 'sp-week', correct: true }] });
  await store.flushSync();
  const uploaded = remote.saves.at(-1);
  assert(uploaded.drillLog.length === 1 && uploaded.drillLog[0].id, '新的训练记录带 id 并写穿到远端');
}

{
  const storage = memoryStorage({
    [CURRENT_KEY]: JSON.stringify(task({ translateDone: true })),
  });
  const remote = blankRemote({ loadResult: { unavailable: true } });
  const store = new SessionTaskStore({ dataService: remoteService(remote), storage });
  const result = await store.sync();
  assert(result.synced === false && result.reason === 'unavailable', '表不存在时不同步');
  assert(JSON.parse(storage.getItem(CURRENT_KEY)).translateDone === true, '表不存在时本地进度不动');
  assert(remote.saves.length === 0, '表不存在时不写远端');
}

{
  const storage = memoryStorage({
    [CURRENT_KEY]: JSON.stringify(task({ drillDone: true })),
  });
  const remote = blankRemote({ loadResult: { offline: true } });
  const store = new SessionTaskStore({ dataService: remoteService(remote), storage });
  const result = await store.sync();
  assert(result.reason === 'offline', '离线时跳过同步');
  assert(JSON.parse(storage.getItem(CURRENT_KEY)).drillDone === true, '离线时不改本地');
  assert(remote.saves.length === 0, '离线时不写远端');
}

{
  const storage = memoryStorage({
    [CURRENT_KEY]: JSON.stringify(task({ readDone: true })),
  });
  const remote = blankRemote({ user: null });
  const store = new SessionTaskStore({ dataService: remoteService(remote), storage });
  const statuses = [];
  store.onStatus = (info) => statuses.push(info.status);
  const result = await store.sync();
  assert(result.reason === 'local', '未登录时保持本地行为');
  assert(statuses.includes('local'), '未登录时同步状态是仅本机');
  assert(remote.loads === 0, '未登录时不请求远端');
  assert(JSON.parse(storage.getItem(CURRENT_KEY)).readDone === true, '未登录时本地数据还在');
}

{
  const storage = memoryStorage({
    [CURRENT_KEY]: JSON.stringify(task({ translateDone: true, translateDoneAt: '2026-12-11T00:00:00.000Z' })),
    [DRILL_LOG_KEY]: JSON.stringify([{ id: 'local-only', at: '2026-12-11T02:00:00.000Z', items: [{ id: 'sp-week' }] }]),
  });
  const remote = blankRemote();
  const store = new SessionTaskStore({ dataService: remoteService(remote), storage });
  await store.sync();
  assert(remote.saves.length === 1, '第一次同步要把本机已有数据传上去');
  assert(remote.saves[0].currentTask.translateDone === true, '上传的当前任务含本地完成标记');
  assert(remote.saves[0].drillLog[0].id === 'local-only', '上传的训练记录就是本机那条');
}

console.log(`session-task merge: ${passed} assertions passed`);
