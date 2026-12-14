/**
 * 把 Supabase / 网络返回的英文错误翻成学习者能看懂的中文。
 * 已经是中文的原文保持不动。
 */

const AUTH_ERROR_RULES = [
  [/invalid login credentials/i, '邮箱或密码不正确。'],
  [/email not confirmed/i, '邮箱还没验证，请先查收确认邮件。'],
  [/user already registered|already been registered/i, '这个邮箱已经注册过了。'],
  [/password should be at least|password is too short/i, '密码至少需要 6 位。'],
  [/unable to validate email|invalid email|email address.*invalid/i, '邮箱格式不正确。'],
  [/too many requests|rate limit/i, '尝试太频繁，请稍后再试。'],
  [/network|failed to fetch|load failed/i, '网络异常，请检查连接后重试。'],
];

export function mapAuthError(message, fallback = '操作失败，请重试。') {
  const text = String(message || '').trim();
  if (!text) return fallback;
  for (const [pattern, chinese] of AUTH_ERROR_RULES) {
    if (pattern.test(text)) return chinese;
  }
  if (/[\u4e00-\u9fff]/.test(text)) return text;
  return fallback;
}
