/**
 * Supabase 配置
 * ---------------------------------------------------------------
 * 1. 在 https://supabase.com 创建一个免费项目；
 * 2. 打开 Project Settings -> API，复制 Project URL 与 anon public key；
 * 3. 将下面两个值替换为你的真实值（anon key 是公开的，可安全放在前端）；
 * 4. 在 SQL Editor 中执行 supabase/schema.sql。
 *
 * 也可以不修改本文件，而是在 index.html 的 <script> 标签之前设置：
 *   window.NCE_SUPABASE_URL = 'https://xxxx.supabase.co';
 *   window.NCE_SUPABASE_ANON_KEY = 'eyJ...';
 *
 * 未配置时，应用自动进入“本地演示模式”（数据保存在浏览器 localStorage），
 * 便于在配置 Supabase 之前体验全部功能。
 */
export const SUPABASE_CONFIG = {
  url: window.NCE_SUPABASE_URL || 'https://gqvhdgwnnypiejkdicxd.supabase.co',
  anonKey:
    window.NCE_SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdxdmhkZ3dubnlwaWVqa2RpY3hkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0MjgzODksImV4cCI6MjEwMjAwNDM4OX0.xTrXnPhWRNec8IwSa3uXvxDXYS6_X1ymuCWBy1XoNV8',
};

export const isSupabaseConfigured = () =>
  window.NCE_FORCE_LOCAL_MODE !== true &&
  Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey);
