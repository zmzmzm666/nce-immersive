/**
 * 构建时环境变量注入脚本
 *
 * 从环境变量 NCE_SUPABASE_URL / NCE_SUPABASE_ANON_KEY 生成 js/supabase-config.js。
 * 用于 Vercel / Netlify 部署（在项目设置中配置环境变量，构建时自动写入配置）。
 * 本地开发请直接编辑 js/supabase-config.js，本脚本无环境变量时不改动文件。
 *
 * 用法：
 *   NCE_SUPABASE_URL=https://xxx.supabase.co \
 *   NCE_SUPABASE_ANON_KEY=eyJ... \
 *   node scripts/inject-config.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target =
  process.env.NCE_CONFIG_OUTPUT || path.join(root, 'js', 'supabase-config.js');

const url = (process.env.NCE_SUPABASE_URL || '').trim();
const anonKey = (process.env.NCE_SUPABASE_ANON_KEY || '').trim();

if (!url || !anonKey) {
  console.log(
    '[inject-config] 未检测到 NCE_SUPABASE_URL / NCE_SUPABASE_ANON_KEY，保留现有配置。'
  );
  process.exit(0);
}

const content = `/**
 * Supabase 配置（由 scripts/inject-config.mjs 在构建时从环境变量生成）
 */
export const SUPABASE_CONFIG = {
  url: ${JSON.stringify(url)},
  anonKey: ${JSON.stringify(anonKey)},
};

export const isSupabaseConfigured = () =>
  Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey);
`;

fs.writeFileSync(target, content, 'utf8');
console.log(`[inject-config] ✅ 已写入 Supabase 配置：${target}`);
