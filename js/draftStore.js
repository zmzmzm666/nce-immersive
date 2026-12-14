/**
 * 回译和理解题的本地草稿。只负责读写，不碰课文同步。
 */

export const BT_DRAFT_PREFIX = 'nce.bt.draft.';
export const READ_DRAFT_PREFIX = 'nce.read.draft.';

export function draftStorageKey(prefix, lessonId) {
  return `${prefix}${String(lessonId || '').trim()}`;
}

export function readDraft(storage, key) {
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function writeDraft(storage, key, payload) {
  if (!storage || !key) return;
  storage.setItem(
    key,
    JSON.stringify({
      ...payload,
      updatedAt: new Date().toISOString(),
    })
  );
}

export function clearDraft(storage, key) {
  if (!storage || !key) return;
  storage.removeItem(key);
}

/** 输入法组字时的回车不能当成“下一句”。 */
export function isImeKey(event) {
  if (!event) return false;
  if (event.isComposing) return true;
  return event.keyCode === 229;
}
