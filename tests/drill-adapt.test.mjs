/**
 * 弱项训练：自适应抽题、考点判分、词级对照。
 * 运行：node tests/drill-adapt.test.mjs
 */

import {
  BUILTIN_DRILLS,
  DRILL_CHECK_NOTE,
  buildAdaptiveQueue,
  buildWordDiff,
  categoryErrorRates,
  comparisonKey,
  dateKeyFromISO,
  daysBetween,
  drillAnswerMatches,
  foldItemStats,
  gradeAnswer,
  normalizeAnswer,
  isDue,
  itemBaseWeight,
  localDateKey,
  renderDiffHTML,
  syncItemStats,
} from '../js/drillAdapt.js';

let failed = 0;

function assert(condition, message) {
  if (!condition) {
    failed += 1;
    console.error(`FAIL ${message}`);
  }
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return function rng() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function atNoon(year, month, day) {
  return new Date(year, month - 1, day, 12, 0, 0);
}

function keyOf(year, month, day) {
  return localDateKey(atNoon(year, month, day));
}

function isoOf(year, month, day) {
  return atNoon(year, month, day).toISOString();
}

function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function itemById(id) {
  return BUILTIN_DRILLS.find((item) => item.id === id);
}

const today = keyOf(2026, 12, 10);
const yesterday = keyOf(2026, 12, 9);
const twoDays = keyOf(2026, 12, 8);
const threeDays = keyOf(2026, 12, 7);
const twoWeeks = keyOf(2026, 11, 26);

assert(daysBetween(yesterday, today) === 1, '昨天到今天是 1 天');
assert(daysBetween(twoDays, today) === 2, '前天到今天是 2 天');
assert(daysBetween(twoWeeks, today) === 14, '两周间隔');
assert(dateKeyFromISO(isoOf(2026, 12, 9)) === yesterday, 'ISO 转本地日期');

const blank = { attempts: 0, wrong: 0, streak: 0, lastSeen: null, lastWrong: null };
assert(itemBaseWeight(null, today) === 2.5, '没做过的题是中等权重');
assert(itemBaseWeight({ ...blank, attempts: 1, wrong: 1, streak: 0, lastSeen: today, lastWrong: today }, today) === 0.8, '当天刚错过，先间隔开');
assert(itemBaseWeight({ ...blank, attempts: 1, wrong: 1, streak: 0, lastSeen: yesterday, lastWrong: yesterday }, today) === 100, '错后 1 天优先');
assert(itemBaseWeight({ ...blank, attempts: 1, wrong: 1, streak: 0, lastSeen: twoDays, lastWrong: twoDays }, today) === 100, '错后 2 天优先');
assert(itemBaseWeight({ ...blank, attempts: 1, wrong: 1, streak: 0, lastSeen: threeDays, lastWrong: threeDays }, today) === 90, '超过 2 天还没复习，仍然优先');
assert(
  itemBaseWeight({ ...blank, attempts: 3, wrong: 0, streak: 3, lastSeen: today, lastWrong: null }, today) === 0,
  '连对 3 次且未满两周不再抽'
);
assert(
  itemBaseWeight({ ...blank, attempts: 3, wrong: 0, streak: 3, lastSeen: twoWeeks, lastWrong: null }, today) === 0.45,
  '掌握后约两周才低权重复习'
);
assert(isDue({ attempts: 1, wrong: 1, streak: 0, lastWrong: yesterday }, today), '昨天的错题到期');
assert(!isDue({ attempts: 1, wrong: 1, streak: 0, lastWrong: today }, today), '今天的错题还没到期');
assert(!isDue({ attempts: 2, wrong: 1, streak: 1, lastWrong: yesterday }, today), '后来答对了就不再到期');

const ids = BUILTIN_DRILLS.map((item) => item.id);
assert(new Set(ids).size === ids.length, '题号不重复');
assert(
  ids.join(',') ===
    [
      'sp-caught', 'sp-receive', 'sp-favourite', 'sp-immediately', 'sp-brother', 'sp-week', 'sp-cute',
      'irr-catch', 'irr-drink', 'irr-take', 'irr-run', 'irr-bring', 'irr-see-pp', 'irr-did-see', 'irr-didnt-go',
      'be-want', 'be-work', 'be-cute', 'be-tired-yesterday',
      'q-received', 'q-where', 'q-what-time', 'q-how-many',
      '3sg-likes', '3sg-goes',
      'pf-has-been', 'pf-three-years', 'pf-been-to', 'pf-since', 'pf-yet',
      'art-engineer', 'art-park', 'art-bed', 'art-piano', 'art-second',
      'prep-sunday-afternoon', 'prep-last-night',
      'col-interested', 'col-good-at', 'col-arrive-in', 'col-wait-for', 'col-business',
      'use-well', 'use-brought-me',
      'be-are-catch', 'be-are-must', 'be-even-unlucky', 'q-why-think', 'q-why-fishing',
      'art-an-important', 'art-river', 'use-back-home', '3sg-waste-time', '3sg-everybody-says',
      'use-gave-me', 'col-interested-sitting',
      'be-are-like', 'be-is-have', 'be-is-can', 'be-am-know', 'be-am-read', 'be-are-play',
      'be-children-hungry', 'be-sister-teacher', 'be-weather-bad', 'be-smith-busy',
      'art-honest', 'art-university', 'art-cat-the', 'art-work', 'art-breakfast', 'art-moon', 'art-theatre', 'art-best',
      '3sg-does-like', '3sg-doesnt-go', '3sg-watches', '3sg-studies', '3sg-has-car', '3sg-dont-speak',
      'use-gave-pen', 'use-brought-coffee', 'use-showed-photo', 'use-sent-letter', 'use-made-cake',
      'pf-worked-for', 'pf-since-2019', 'pf-been-twice', 'pf-gone-shop', 'pf-saw-yesterday',
      'irr-bought-ticket', 'irr-met-friend', 'q-did-finish',
      'col-arrive-station', 'col-wait-bus', 'col-monday-morning', 'use-speak-well',
      'sp-because', 'sp-tomorrow', 'cap-yesterday-sunday',
      'sp-received', 'sp-bottle', 'sp-beautiful', 'sp-modern',
      'be-lives-nigeria', 'be-must-be-house', 'use-said-would', 'col-come-to-england',
      'use-built-five-months', 'col-letter-from', '3sg-if-comes', 'pf-never-seen-sea',
    ].join(','),
  '已有题号保持稳定'
);
assert(BUILTIN_DRILLS.filter((item) => !item.retired).length === 112, '在役题库是 112 题');
for (const item of BUILTIN_DRILLS) {
  assert(item.id && item.category && item.type && item.prompt && item.answer && item.tip, `${item.id} 字段齐全`);
  if (item.type === 'spelling') assert(!item.check, `${item.id} 拼写题不加 check`);
  if (item.type === 'fix' || item.type === 'translate') {
    assert(Array.isArray(item.check) && item.check.length > 0, `${item.id} 有考点 check`);
  }
}
assert(itemById('be-cute').check[0].source === '\\bwas\\b', '猫咪那题考点是 was');
assert(itemById('art-engineer').check[0].source === '\\ban\\s+engineer\\b', '冠词那题考点是 an engineer');
assert(DRILL_CHECK_NOTE === '考点对了，算对。红色是和参考答案不同的地方：看看是手误、真错，还是只是说法不同。', '考点说明原文');

for (const item of BUILTIN_DRILLS) {
  const graded = gradeAnswer(item, item.answer);
  assert(graded.correct && graded.exact && !graded.diff, `${item.id} 参考答案本身算精确答对`);
  for (const alt of item.answers || []) {
    const altGrade = gradeAnswer(item, alt);
    assert(altGrade.correct && altGrade.exact && !altGrade.diff, `${item.id} 的 answers 条目算精确答对：${alt}`);
  }
}

assert(drillAnswerMatches(itemById('irr-didnt-go'), "She did not go to work on Monday."), 'did not 与 didn’t 相同');
assert(drillAnswerMatches(itemById('irr-didnt-go'), "SHE DIDN'T GO TO WORK ON MONDAY!"), '大小写和句末标点忽略');
assert(!drillAnswerMatches(itemById('irr-didnt-go'), "She didn't went to work on Monday."), 'went 仍然算错');
assert(drillAnswerMatches(itemById('q-what-time'), 'What time did you get back home yesterday?'), '原有 accept 正则仍然算对');
assert(drillAnswerMatches(itemById('col-business'), 'concern'), 'answers 里的 concern 算对');
assert(drillAnswerMatches(itemById('art-bed'), '不填'), '不填仍然算对');
assert(drillAnswerMatches(itemById('pf-yet'), 'He has not returned home yet.'), 'has not 与 hasn’t 相同');

const cute = itemById('be-cute');
const wasOnly = gradeAnswer(cute, 'was');
assert(!wasOnly.correct, '只写 was 太短，不算对');
const cuteNear = gradeAnswer(cute, 'The cat was cute yesterday');
assert(cuteNear.correct && !cuteNear.exact && cuteNear.diff, '考点 was 在，句子略有不同，算对并给出对照');
assert(cuteNear.diff.some((part) => part.type === 'miss' && part.text.toLowerCase() === 'very'), '漏掉的 very 标成参考答案里的词');
const cuteWrong = gradeAnswer(cute, 'The cat is very cute yesterday.');
assert(!cuteWrong.correct, 'is 不是 was，不算对');
assert(cuteWrong.diff.some((part) => part.type === 'extra' && part.text.toLowerCase() === 'is'), '写错的 is 划掉');
assert(cuteWrong.diff.some((part) => part.type === 'miss' && part.text.toLowerCase() === 'was'), '参考答案的 was 标红');

const article = itemById('art-engineer');
assert(gradeAnswer(article, 'an').exact, '只填 an 精确算对');
assert(gradeAnswer(article, 'Tim is an engineer').exact, '整句 an engineer 精确算对');
const articleWrong = gradeAnswer(article, 'Tim is a engineer');
assert(!articleWrong.correct, 'a engineer 不算对');
assert(articleWrong.closest.toLowerCase().includes('engineer'), '对照挑最接近的整句，而不是单独的 an');
assert(articleWrong.diff.some((part) => part.type === 'extra' && part.text.toLowerCase() === 'a'), '多写的 a 划掉');
assert(articleWrong.diff.some((part) => part.type === 'miss' && part.text.toLowerCase() === 'an'), '参考的 an 标红');

const contraction = gradeAnswer(itemById('irr-didnt-go'), 'She did not go to work on Monday');
assert(contraction.correct && contraction.exact && !contraction.diff, '缩写展开后不再显示差异');

const spelling = gradeAnswer(
  { id: 'sp-x', type: 'spelling', category: '拼写', answer: 'caught', check: [/\bcaught\b/i] },
  'I caught it'
);
assert(!spelling.correct, '拼写题忽略 check，整词不一致就算错');
assert(gradeAnswer(itemById('sp-caught'), 'Caught').exact, '拼写忽略大小写');

const commaSplice = gradeAnswer(itemById('3sg-likes'), 'My brother is an engineer, he likes his job.');
assert(!commaSplice.correct, '只改了 likes、逗号仍连接两句，不算对');
assert(gradeAnswer(itemById('3sg-likes'), 'My brother is an engineer. He likes his job.').exact, '分成两句算对');

assert(!gradeAnswer(itemById('be-want'), 'I am want a cup of tea.').correct, 'be + 实义动词仍然算错');
assert(gradeAnswer(itemById('be-want'), 'I want a cup of tea now').correct, '去掉 am 且句子够长，算对');
assert(!gradeAnswer(itemById('art-park'), "I didn't go to park last Sunday.").correct, '漏掉 the park 不算对');
assert(!gradeAnswer(itemById('prep-last-night'), 'He came back on last night.').correct, 'last 前多了介词不算对');
assert(gradeAnswer(itemById('pf-has-been'), 'He has been there for six months').exact, '填空写成整句也算对');
assert(!gradeAnswer(itemById('pf-has-been'), 'He have been there for six months').correct, 'he 后面不用 have');

const hostile = gradeAnswer(itemById('sp-week'), '<script>');
const hostileHTML = renderDiffHTML(hostile.diff, escapeHTML);
assert(!hostileHTML.includes('<script>'), '对照里的用户输入要转义');
assert(hostileHTML.includes('&lt;script&gt;'), '转义后的文本还在');
assert(buildWordDiff('Week.', 'week') === null, '大小写和句号不算差异');

const early = [];
for (let i = 0; i < 10; i += 1) early.push({ category: '甲', correct: false, id: 'old' });
for (let i = 0; i < 20; i += 1) early.push({ category: '甲', correct: true, id: 'new' });
const windowed = categoryErrorRates(early, 20);
assert(windowed['甲'].attempts === 20 && windowed['甲'].wrong === 0, '错误率只看该类别最近约 20 次');
const skippedRate = categoryErrorRates(
  [{ category: '甲', correct: false, skipped: true }, { category: '甲', correct: true }],
  20
);
assert(skippedRate['甲'].attempts === 1 && skippedRate['甲'].wrong === 0, '跳过不计入错误率');

const day1 = isoOf(2026, 12, 1);
const day2 = isoOf(2026, 12, 2);
const day3 = isoOf(2026, 12, 3);
const folded = foldItemStats([
  { id: 'be-cute', category: 'be 和句子骨架', correct: false, at: day1 },
  { id: 'be-cute', category: 'be 和句子骨架', correct: false, skipped: true, at: day2 },
  { id: 'be-cute', category: 'be 和句子骨架', correct: true, at: day3 },
]);
assert(folded['be-cute'].attempts === 2, '跳过不算一次作答');
assert(folded['be-cute'].wrong === 1, '错一次');
assert(folded['be-cute'].streak === 1, '后来答对，当前连对 1');
assert(folded['be-cute'].lastWrong === keyOf(2026, 12, 1), '最后一次答错的日期');
assert(folded['be-cute'].lastSeen === keyOf(2026, 12, 3), '最后一次见到的日期');

const log = [
  {
    at: day1,
    taskNumber: 1,
    items: [{ id: 'be-cute', category: 'be 和句子骨架', correct: false, userAnswer: 'is', exact: false }],
  },
  {
    at: day3,
    taskNumber: 2,
    items: [{ id: 'be-cute', category: 'be 和句子骨架', correct: true, userAnswer: 'was', exact: true }],
  },
];
const firstSync = syncItemStats(log, null);
assert(firstSync.stats['be-cute'].attempts === 2 && firstSync.stats['be-cute'].streak === 1, '从 logDrill 历史回填');
const secondSync = syncItemStats(log, firstSync.stored);
assert(secondSync.stats['be-cute'].attempts === 2, '同一批记录不重复累计');
const thirdSync = syncItemStats(
  [
    ...log,
    {
      at: isoOf(2026, 12, 4),
      taskNumber: 3,
      items: [{ id: 'be-cute', category: 'be 和句子骨架', correct: false, userAnswer: 'were', exact: false }],
    },
  ],
  secondSync.stored
);
assert(thirdSync.stats['be-cute'].attempts === 3 && thirdSync.stats['be-cute'].streak === 0, '新的一组会接上');
assert(thirdSync.stats['be-cute'].wrong === 2, '错题次数累加');

function learningStat(lastSeen) {
  return { attempts: 2, wrong: 0, streak: 1, lastSeen, lastWrong: null };
}

const high = Array.from({ length: 6 }, (_, index) => ({ id: `h${index}`, category: '高错', answer: 'a', type: 'fill' }));
const low = Array.from({ length: 6 }, (_, index) => ({ id: `l${index}`, category: '低错', answer: 'a', type: 'fill' }));
const balancedStats = {};
for (const item of [...high, ...low]) balancedStats[item.id] = learningStat(today);
const balancedAttempts = [];
for (let i = 0; i < 16; i += 1) balancedAttempts.push({ id: `h${i % 6}`, category: '高错', correct: false });
for (let i = 0; i < 4; i += 1) balancedAttempts.push({ id: `h${i}`, category: '高错', correct: true });
for (let i = 0; i < 20; i += 1) balancedAttempts.push({ id: `l${i % 6}`, category: '低错', correct: true });
let highCount = 0;
let lowCount = 0;
const proportionRuns = 80;
for (let run = 0; run < proportionRuns; run += 1) {
  const { queue, focusLine } = buildAdaptiveQueue({
    bank: [...high, ...low],
    stats: balancedStats,
    attempts: balancedAttempts,
    today,
    target: 8,
    vocabSlots: 0,
    rng: mulberry32(1000 + run),
  });
  assert(new Set(queue.map((item) => item.id)).size === queue.length, '同一组不重复');
  assert(queue.length === 8, '题量保持 8');
  assert(queue.some((item) => item.category === '高错'), '有错的类别至少一题');
  highCount += queue.filter((item) => item.category === '高错').length;
  lowCount += queue.filter((item) => item.category === '低错').length;
  if (run === 0) {
    assert(focusLine.includes('高错（错误率 80%）'), `重点行写出错误率：${focusLine}`);
    assert(focusLine.startsWith('本次重点：'), '重点行以固定说法开头');
  }
}
assert(highCount > lowCount * 1.8, `高错误率类别得到更多名额（${highCount} vs ${lowCount}）`);

const due = { id: 'due-item', category: '到期', answer: 'a', type: 'fix' };
const fresh = Array.from({ length: 24 }, (_, index) => ({
  id: `fresh-${index}`,
  category: '新题类',
  answer: 'a',
  type: 'fill',
}));
const dueStats = {
  'due-item': { attempts: 1, wrong: 1, streak: 0, lastSeen: yesterday, lastWrong: yesterday },
};
const dueAttempts = [{ id: 'due-item', category: '到期', correct: false, at: isoOf(2026, 12, 9) }];
for (let run = 0; run < 20; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: [due, ...fresh],
    stats: dueStats,
    attempts: dueAttempts,
    today,
    target: 8,
    vocabSlots: 0,
    rng: mulberry32(2000 + run),
  });
  assert(queue.some((item) => item.id === 'due-item'), '错后 1 天的题一定入选');
}

const sameDay = { id: 'same-day', category: '刚错', answer: 'a', type: 'fix' };
const siblings = Array.from({ length: 5 }, (_, index) => ({
  id: `sib-${index}`,
  category: '刚错',
  answer: 'a',
  type: 'fill',
}));
const sameStats = {
  'same-day': { attempts: 1, wrong: 1, streak: 0, lastSeen: today, lastWrong: today },
};
const sameAttempts = [{ id: 'same-day', category: '刚错', correct: false }];
let sameHits = 0;
const sameRuns = 80;
for (let run = 0; run < sameRuns; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: [sameDay, ...siblings, ...fresh],
    stats: sameStats,
    attempts: sameAttempts,
    today,
    target: 6,
    vocabSlots: 0,
    rng: mulberry32(3000 + run),
  });
  assert(queue.some((item) => item.category === '刚错'), '刚错过的类别仍会练到别的题');
  if (queue.some((item) => item.id === 'same-day')) sameHits += 1;
}
assert(sameHits < sameRuns * 0.5, `当天刚错过的同一题不占优先（${sameHits}/${sameRuns}）`);

const mastered = Array.from({ length: 8 }, (_, index) => ({
  id: `master-${index}`,
  category: '已掌握',
  answer: 'a',
  type: 'fill',
}));
const newcomers = Array.from({ length: 8 }, (_, index) => ({
  id: `new-${index}`,
  category: '未做',
  answer: 'a',
  type: 'fill',
}));
const masteredStats = {};
for (const item of mastered) {
  masteredStats[item.id] = { attempts: 3, wrong: 0, streak: 3, lastSeen: today, lastWrong: null };
}
let masteredHits = 0;
for (let run = 0; run < 30; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: [...mastered, ...newcomers],
    stats: masteredStats,
    attempts: mastered.map((item) => ({ id: item.id, category: item.category, correct: true })),
    today,
    target: 6,
    vocabSlots: 0,
    rng: mulberry32(4000 + run),
  });
  assert(queue.every((item) => item.category === '未做'), '还有新题时，刚掌握的类别不会被硬塞进来');
  masteredHits += queue.filter((item) => item.category === '已掌握').length;
}
assert(masteredHits === 0, '连对 3 次后短期内不出现');

const review = { id: 'review', category: '复习', answer: 'a', type: 'fill' };
const reviewStats = {
  review: { attempts: 3, wrong: 0, streak: 3, lastSeen: twoWeeks, lastWrong: null },
};
let reviewHits = 0;
const reviewRuns = 120;
for (let run = 0; run < reviewRuns; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: [review, ...newcomers.slice(0, 6)],
    stats: reviewStats,
    attempts: [],
    today,
    target: 3,
    vocabSlots: 0,
    rng: mulberry32(5000 + run),
  });
  if (queue.some((item) => item.id === 'review')) reviewHits += 1;
}
assert(reviewHits > 0 && reviewHits < reviewRuns * 0.6, `两周后的复习只是偶尔出现（${reviewHits}/${reviewRuns}）`);

const overdue = Array.from({ length: 12 }, (_, index) => ({
  id: `over-${index}`,
  category: '欠账',
  answer: 'a',
  type: 'fix',
}));
const overdueStats = {};
for (const item of overdue) {
  overdueStats[item.id] = { attempts: 1, wrong: 1, streak: 0, lastSeen: threeDays, lastWrong: threeDays };
}
const overdueQueue = buildAdaptiveQueue({
  bank: [...overdue, ...fresh.slice(0, 10)],
  stats: overdueStats,
  attempts: overdue.map((item) => ({ id: item.id, category: '欠账', correct: false })),
  today,
  target: 12,
  vocabSlots: 0,
  rng: mulberry32(6),
}).queue;
assert(overdueQueue.every((item) => item.id.startsWith('over-')), '到期题优先于没做过的题');
assert(overdueQueue.length === 12, '到期题也能凑满 12');

const allMastered = Array.from({ length: 15 }, (_, index) => ({
  id: `all-${index}`,
  category: '全会',
  answer: 'a',
  type: 'fill',
}));
const allStats = {};
for (const item of allMastered) {
  allStats[item.id] = { attempts: 4, wrong: 0, streak: 4, lastSeen: today, lastWrong: null };
}
assert(
  buildAdaptiveQueue({
    bank: allMastered,
    stats: allStats,
    today,
    target: 12,
    vocabSlots: 0,
    rng: mulberry32(7),
  }).queue.length === 12,
  '题库都掌握了也仍然出满'
);

const retired = {
  id: 'retired-due',
  category: '退役',
  answer: 'a',
  type: 'fix',
  retired: true,
};
const retiredQueue = buildAdaptiveQueue({
  bank: [retired, ...fresh],
  stats: { 'retired-due': dueStats['due-item'] },
  attempts: [{ id: 'retired-due', category: '退役', correct: false }],
  today,
  target: 8,
  vocabSlots: 0,
  rng: mulberry32(8),
}).queue;
assert(!retiredQueue.some((item) => item.id === 'retired-due'), 'retired: true 不再抽');

const vocab = ['alpha', 'beta', 'gamma'].map((word) => ({
  id: `spell-${word}`,
  category: '生词本拼写',
  type: 'spelling',
  answer: word,
}));
for (let run = 0; run < 20; run += 1) {
  const { queue } = buildAdaptiveQueue({
    vocabItems: vocab,
    bank: fresh,
    stats: {},
    today,
    target: 12,
    rng: mulberry32(9000 + run),
  });
  assert(queue.length === 12, '加上生词本仍然 12 题');
  for (const item of vocab) assert(queue.some((queued) => queued.id === item.id), `${item.id} 作为生词本拼写入选`);
}
const masteredVocabStats = {};
for (const item of vocab) {
  masteredVocabStats[item.id] = { attempts: 3, wrong: 0, streak: 3, lastSeen: today, lastWrong: null };
}
const quietVocab = buildAdaptiveQueue({
  vocabItems: vocab,
  bank: fresh,
  stats: masteredVocabStats,
  today,
  target: 12,
  rng: mulberry32(9),
}).queue;
assert(quietVocab.every((item) => !item.id.startsWith('spell-')), '刚掌握的生词不占那 3 个名额');

let missedSomeCategory = false;
const realRuns = 40;
for (let run = 0; run < realRuns; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: BUILTIN_DRILLS,
    stats: {},
    attempts: [],
    today,
    target: 12,
    vocabSlots: 0,
    rng: mulberry32(11000 + run),
  });
  assert(queue.length === 12, '真实题库出 12 题');
  assert(new Set(queue.map((item) => item.id)).size === 12, '真实题库也不重复');
  assert(queue.every((item) => item.retired !== true), '真实题库不抽退役题');
  const present = new Set(queue.map((item) => item.category));
  const allCategories = new Set(BUILTIN_DRILLS.map((item) => item.category));
  if (present.size < allCategories.size) missedSomeCategory = true;
}
assert(missedSomeCategory, '没有错误记录时，不再每次强迫每个类别都出现');

const NEW_DRILL_IDS = [
  'be-are-like', 'be-is-have', 'be-is-can', 'be-am-know', 'be-am-read', 'be-are-play',
  'be-children-hungry', 'be-sister-teacher', 'be-weather-bad', 'be-smith-busy',
  'art-honest', 'art-university', 'art-cat-the', 'art-work', 'art-breakfast', 'art-moon', 'art-theatre', 'art-best',
  '3sg-does-like', '3sg-doesnt-go', '3sg-watches', '3sg-studies', '3sg-has-car', '3sg-dont-speak',
  'use-gave-pen', 'use-brought-coffee', 'use-showed-photo', 'use-sent-letter', 'use-made-cake',
  'pf-worked-for', 'pf-since-2019', 'pf-been-twice', 'pf-gone-shop', 'pf-saw-yesterday',
  'irr-bought-ticket', 'irr-met-friend', 'q-did-finish',
  'col-arrive-station', 'col-wait-bus', 'col-monday-morning', 'use-speak-well',
  'sp-because', 'sp-tomorrow', 'cap-yesterday-sunday',
];
const NEW_DRILL_WRONG = {
  'be-are-like': 'They are like this song.',
  'be-is-have': 'She is have a new bag.',
  'be-is-can': 'He is can swim.',
  'be-am-know': 'I am know the answer.',
  'be-am-read': 'I am read a newspaper every morning.',
  'be-are-play': 'The boys are play football after school.',
  'be-children-hungry': 'The children very hungry.',
  'be-sister-teacher': 'My sister a teacher.',
  'be-weather-bad': 'The weather very bad last Friday.',
  'be-smith-busy': 'Mr. Smith very busy today.',
  'art-honest': 'a',
  'art-university': 'an',
  'art-cat-the': 'a',
  'art-work': 'the',
  'art-breakfast': 'a',
  'art-moon': 'a',
  'art-theatre': 'They went to theatre on Saturday.',
  'art-best': 'a',
  '3sg-does-like': 'Does he likes coffee?',
  '3sg-doesnt-go': "She doesn't goes to the office.",
  '3sg-watches': 'He watch TV every evening.',
  '3sg-studies': 'She study English at night.',
  '3sg-has-car': 'Tom have a small car.',
  '3sg-dont-speak': "He don't speak French.",
  'use-gave-pen': 'She gave a me pen.',
  'use-brought-coffee': 'He brought a her cup of coffee.',
  'use-showed-photo': 'She showed a me photo.',
  'use-sent-letter': 'I sent a him letter last week.',
  'use-made-cake': 'My mother made a me cake yesterday.',
  'pf-worked-for': 'He works here for ten years.',
  'pf-since-2019': 'for',
  'pf-been-twice': 'She has gone to Beijing twice.',
  'pf-gone-shop': 'Where is Tom? He has been to the shop.',
  'pf-saw-yesterday': 'I have seen him yesterday.',
  'irr-bought-ticket': 'I buy a ticket yesterday.',
  'irr-met-friend': 'I meet an old friend last night.',
  'q-did-finish': 'You finished the work yesterday?',
  'col-arrive-station': 'in',
  'col-wait-bus': 'She is waiting the bus.',
  'col-monday-morning': 'in',
  'use-speak-well': 'She speaks English good.',
  'sp-because': 'becouse',
  'sp-tomorrow': 'tommorow',
  'cap-yesterday-sunday': ['yesterday was sunday.', 'Yesterday was sunday.', 'yesterday was Sunday.'],
};

function checkPatternsHit(item, text) {
  const texts = [normalizeAnswer(text), comparisonKey(text)];
  return item.check.every((pattern) => {
    const flags = pattern.flags.includes('i') ? 'i' : '';
    const re = new RegExp(pattern.source, flags);
    return texts.some((candidate) => re.test(candidate));
  });
}

assert(NEW_DRILL_IDS.length === 44, '本次新增 44 题');
for (const id of NEW_DRILL_IDS) {
  const item = itemById(id);
  assert(item && item.retired !== true, `${id} 是在役新题`);
  const texts = [item.answer, ...(item.answers || [])];
  for (const text of texts) {
    if (item.type === 'spelling') {
      assert(!item.check, `${id} 拼写题不加 check`);
    } else {
      assert(checkPatternsHit(item, text), `${id} 的 check 接受：${text}`);
    }
    const graded = gradeAnswer(item, text);
    assert(graded.correct, `${id} 的答案算对：${text}`);
  }
  const wrongs = [].concat(NEW_DRILL_WRONG[id] || []);
  assert(wrongs.length > 0, `${id} 有代表错答`);
  for (const wrong of wrongs) {
    assert(!gradeAnswer(item, wrong).correct, `${id} 的错答不算对：${wrong}`);
    if (item.check) assert(!checkPatternsHit(item, wrong), `${id} 的 check 拒绝错答：${wrong}`);
  }
}
assert(gradeAnswer(itemById('cap-yesterday-sunday'), 'Yesterday was Sunday').exact, '句末标点不影响大写题');
assert(gradeAnswer(itemById('sp-caught'), 'CAUGHT').exact, '原有拼写题仍然忽略大小写');
assert(drillAnswerMatches(itemById('art-work'), '不填'), 'go to work 写不填算对');
assert(drillAnswerMatches(itemById('art-breakfast'), 'x'), 'breakfast 写 x 算对');
assert(!gradeAnswer(itemById('be-weather-bad'), 'The weather was very bad on last Friday.').correct, 'last Friday 前多了 on 不算对');
assert(!gradeAnswer(itemById('use-sent-letter'), 'I sent him a letter at last week.').correct, 'last week 前多了 at 不算对');
assert(!gradeAnswer(itemById('irr-bought-ticket'), 'I bought a ticket on yesterday.').correct, 'yesterday 前多了 on 不算对');
assert(!gradeAnswer(itemById('pf-saw-yesterday'), 'I have saw him yesterday.').correct, 'have saw 仍然不算对');
assert(!gradeAnswer(itemById('pf-saw-yesterday'), "I've seen him yesterday.").correct, "I've seen 加 yesterday 不算对");
assert(!gradeAnswer(itemById('irr-bought-ticket'), "I've bought a ticket yesterday.").correct, '完成时不能和 yesterday 连用');
assert(!gradeAnswer(itemById('irr-met-friend'), 'I have met an old friend last night.').correct, '完成时不能和 last night 连用');
assert(!gradeAnswer(itemById('use-sent-letter'), "I've sent him a letter last week.").correct, '完成时不能和 last week 连用');
assert(!gradeAnswer(itemById('use-made-cake'), 'My mother has made me a cake yesterday.').correct, 'has made 不能和 yesterday 连用');
assert(gradeAnswer(itemById('be-is-have'), "She's got a new bag.").exact, "She's got 算对");
assert(gradeAnswer(itemById('pf-worked-for'), "He's worked here for ten years.").exact, "He's worked 算对");
assert(!gradeAnswer(itemById('q-did-finish'), 'Did you finished the work yesterday?').correct, 'did 后面不用过去式');

const WEEKLY_DRILL_IDS = [
  'sp-received', 'sp-bottle', 'sp-beautiful', 'sp-modern',
  'be-lives-nigeria', 'be-must-be-house', 'use-said-would', 'col-come-to-england',
  'use-built-five-months', 'col-letter-from', '3sg-if-comes', 'pf-never-seen-sea',
];
const WEEKLY_DRILL_WRONG = {
  'sp-received': ['recive', 'recived', 'receive'],
  'sp-bottle': 'bottal',
  'sp-beautiful': 'buitiful',
  'sp-modern': 'moden',
  'be-lives-nigeria': ['Her home in Nigeria.', 'Her lives in Nigeria.', 'She live in Nigeria.'],
  'be-must-be-house': 'It must the only modern house in the district.',
  'use-said-would': 'She said she will come to England next year.',
  'col-come-to-england': ['Last summer he came England.', 'Last summer he came to England on last summer.'],
  'use-built-five-months': ['This house was built last 5 month.', 'This house built five months ago.', 'This house was built last five months.'],
  'col-letter-from': ['Yesterday I received a letter by a girl.', 'Yesterday I received a letter by girl.'],
  '3sg-if-comes': ['If she come, and she will get a surprise.', 'If she come, she will get a surprise.', 'If she comes, and she will get a surprise.'],
  'pf-never-seen-sea': ['She has never saw the sea.', 'She has never saw snow.'],
};

assert(WEEKLY_DRILL_IDS.length === 12, '本周新增 12 题');
for (const id of WEEKLY_DRILL_IDS) {
  const item = itemById(id);
  assert(item && item.retired !== true, `${id} 是在役新题`);
  const texts = [item.answer, ...(item.answers || [])];
  for (const text of texts) {
    if (item.type === 'spelling') {
      assert(!item.check, `${id} 拼写题不加 check`);
    } else {
      assert(checkPatternsHit(item, text), `${id} 的 check 接受：${text}`);
    }
    const graded = gradeAnswer(item, text);
    assert(graded.correct, `${id} 的答案算对：${text}`);
  }
  const wrongs = [].concat(WEEKLY_DRILL_WRONG[id] || []);
  assert(wrongs.length > 0, `${id} 有代表错答`);
  for (const wrong of wrongs) {
    assert(!gradeAnswer(item, wrong).correct, `${id} 的错答不算对：${wrong}`);
    if (item.check) assert(!checkPatternsHit(item, wrong), `${id} 的 check 拒绝错答：${wrong}`);
  }
}
assert(!gradeAnswer(itemById('sp-received'), 'recived').correct, '过去式拼写 recived 不算对');
assert(!gradeAnswer(itemById('sp-bottle'), 'bottal').correct, 'bottal 不算对');
assert(!gradeAnswer(itemById('be-lives-nigeria'), 'Her lives in Nigeria.').correct, 'Her lives 不算对');
assert(!gradeAnswer(itemById('use-said-would'), 'She said she will come to England next year.').correct, 'said 后面不用 will');
assert(!gradeAnswer(itemById('3sg-if-comes'), 'If she comes, and she will get a surprise.').correct, '条件句中间的 and 不算对');
assert(!gradeAnswer(itemById('pf-never-seen-sea'), 'She has never saw the sea.').correct, 'has 后面不用 saw');
assert(itemById('irr-see-pp').prompt.includes('I have never'), '原有 see 填空题还在');
assert(itemById('sp-receive').answer === 'receive', '原有 receive 原形拼写题还在');

const weeklyMastered = {};
for (const item of BUILTIN_DRILLS) {
  if (!WEEKLY_DRILL_IDS.includes(item.id)) {
    weeklyMastered[item.id] = { attempts: 3, wrong: 0, streak: 3, lastSeen: today, lastWrong: null };
  }
}
let weeklyHits = 0;
for (let run = 0; run < 40; run += 1) {
  const { queue } = buildAdaptiveQueue({
    bank: BUILTIN_DRILLS,
    stats: weeklyMastered,
    attempts: [],
    today,
    target: 12,
    vocabSlots: 0,
    rng: mulberry32(12000 + run),
  });
  weeklyHits += queue.filter((item) => WEEKLY_DRILL_IDS.includes(item.id)).length;
  assert(queue.every((item) => item.retired !== true), '抽到的仍是在役题');
}
assert(weeklyHits > 0, '旧题都掌握后，本周新题能被弱项训练抽到');

if (failed) {
  console.error(`\n${failed} 项失败`);
  process.exit(1);
}
console.log('drill-adapt tests passed');
