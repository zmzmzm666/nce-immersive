/**
 * 登录错误文案、草稿读写、弱项错题展示方式。
 * 运行：node tests/ux-helpers.test.mjs
 */

import { mapAuthError } from '../js/authMessages.js';
import {
  BT_DRAFT_PREFIX,
  READ_DRAFT_PREFIX,
  clearDraft,
  draftStorageKey,
  isImeKey,
  readDraft,
  writeDraft,
} from '../js/draftStore.js';
import { buildWordDiff, renderWrongAnswerHTML, shouldShowWordDiff } from '../js/drillAdapt.js';

let failed = 0;

function assert(condition, message) {
  if (!condition) {
    failed += 1;
    console.error(`FAIL ${message}`);
  }
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

assert(mapAuthError('Invalid login credentials') === '邮箱或密码不正确。', '登录失败翻成中文');
assert(mapAuthError('Email not confirmed') === '邮箱还没验证，请先查收确认邮件。', '未验证邮箱');
assert(mapAuthError('User already registered') === '这个邮箱已经注册过了。', '重复注册');
assert(mapAuthError('Failed to fetch') === '网络异常，请检查连接后重试。', '网络失败');
assert(mapAuthError('已配置 Supabase，请使用邮箱注册/登录。') === '已配置 Supabase，请使用邮箱注册/登录。', '中文原文保留');
assert(mapAuthError('Something unexpected') === '操作失败，请重试。', '未知英文走兜底');
assert(mapAuthError('', '登录失败，请重试。') === '登录失败，请重试。', '空消息用调用方兜底');

const storage = memoryStorage();
const key = draftStorageKey(BT_DRAFT_PREFIX, 'NCE2_L21');
assert(readDraft(storage, key) === null, '没有草稿时是空的');
writeDraft(storage, key, { values: ['Hello', ''] });
const saved = readDraft(storage, key);
assert(saved.values[0] === 'Hello' && saved.values[1] === '', '草稿按课文读回');
assert(typeof saved.updatedAt === 'string', '草稿带保存时间');
clearDraft(storage, key);
assert(readDraft(storage, key) === null, '成功保存后清掉草稿');
assert(draftStorageKey(READ_DRAFT_PREFIX, 'NCE2_L22').startsWith('nce.read.draft.'), '理解题草稿用另一把钥匙');

assert(isImeKey({ isComposing: true, keyCode: 13 }) === true, '组字中的回车不算提交');
assert(isImeKey({ isComposing: false, keyCode: 229 }) === true, 'keyCode 229 是输入法');
assert(isImeKey({ isComposing: false, keyCode: 13 }) === false, '普通回车可以下一句');

const closeDiff = buildWordDiff('She work in a bank.', 'She works in a bank.');
assert(shouldShowWordDiff(closeDiff) === true, '只差一个词时用词级对照');
const closeHTML = renderWrongAnswerHTML(
  { userText: 'She work in a bank.', reference: 'She works in a bank.', diff: closeDiff },
  escapeHTML
);
assert(closeHTML.includes('drill-diff'), '接近的答案保留 diff');
assert(!closeHTML.includes('你的答案'), '接近的答案不改成两行');

const farDiff = buildWordDiff('not-the-answer', 'She works in a bank.');
assert(shouldShowWordDiff(farDiff) === false, '差得很远时不用词级对照');
const farHTML = renderWrongAnswerHTML(
  {
    userText: 'not-the-answer',
    reference: 'She works in a bank.',
    diff: farDiff,
  },
  escapeHTML
);
assert(farHTML.includes('你的答案') && farHTML.includes('参考答案'), '差得远时分成两行');
assert(!farHTML.includes('not-the-answer in'), '无关词不再嵌进参考句');
assert(farHTML.includes('&lt;') === false, '普通答案不需要转义标记');
const hostile = renderWrongAnswerHTML(
  { userText: '<script>', reference: 'She works in a bank.', diff: buildWordDiff('<script>', 'She works in a bank.') },
  escapeHTML
);
assert(hostile.includes('&lt;script&gt;') && !hostile.includes('<script>'), '两行对照也要转义');

if (failed) {
  console.error(`ux helpers: ${failed} failed`);
  process.exit(1);
}
console.log('ux helpers: all assertions passed');
