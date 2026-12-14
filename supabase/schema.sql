-- ============================================================
-- NCE 沉浸式英语学习工具 - Supabase Schema
-- 在 Supabase Dashboard -> SQL Editor 中依次执行本文件即可。
-- 执行后，所有表自动启用 RLS，只有登录用户能访问自己的数据。
-- ============================================================

-- 1) profiles：用户资料表（一条记录对应一个 auth 用户）
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null default '',
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- 注册时自动创建 profile（如果客户端漏插也不会丢）
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- profiles RLS：仅本人可见/修改
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- 2) vocabulary：生词本
create table if not exists public.vocabulary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  word text not null,
  meaning text not null default '',
  source_lesson text not null default '',
  added_at timestamptz not null default now(),
  status text not null default 'learning'
    check (status in ('learning', 'review', 'eliminated')),
  consecutive_correct int not null default 0,
  last_reviewed_at timestamptz,
  eliminated_at timestamptz,
  focus text not null default 'all' check (focus in ('all', 'spelling')),
  context_sentence text not null default '',
  context_translation text not null default ''
);

-- 兼容已建库：幂等追加 focus 列（v0.1.1 新增）
alter table public.vocabulary add column if not exists focus text not null default 'all'
  check (focus in ('all', 'spelling'));

-- v0.1.4：AI 批错提取的拼写生词保留原句和中文译文，用于测验中原句填空
alter table public.vocabulary
  add column if not exists context_sentence text not null default '';
alter table public.vocabulary
  add column if not exists context_translation text not null default '';

create index if not exists vocabulary_user_idx on public.vocabulary (user_id, status);
-- v0.1.2：清理历史重复生词，并增加数据库唯一约束，防止生词本重复
-- 保留每个用户/单词中最早一条；若最早一条无释义，则优先保留有释义的
with ranked as (
  select
    id,
    row_number() over (
      partition by user_id, lower(btrim(word))
      order by (meaning <> '') desc, added_at asc, id asc
    ) as rn
  from public.vocabulary
)
delete from public.vocabulary v
using ranked r
where v.id = r.id and r.rn > 1;

create unique index if not exists vocabulary_user_word_unique
  on public.vocabulary (user_id, lower(btrim(word)));

alter table public.vocabulary enable row level security;

drop policy if exists "vocabulary_select_own" on public.vocabulary;
create policy "vocabulary_select_own" on public.vocabulary
  for select using (auth.uid() = user_id);

drop policy if exists "vocabulary_insert_own" on public.vocabulary;
create policy "vocabulary_insert_own" on public.vocabulary
  for insert with check (auth.uid() = user_id);

drop policy if exists "vocabulary_update_own" on public.vocabulary;
create policy "vocabulary_update_own" on public.vocabulary
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "vocabulary_delete_own" on public.vocabulary;
create policy "vocabulary_delete_own" on public.vocabulary
  for delete using (auth.uid() = user_id);

-- 3) translation_exercises：回译练习记录
create table if not exists public.translation_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lesson_id text not null,
  lesson_title text not null default '',
  completed_at timestamptz not null default now(),
  user_translations jsonb not null default '[]'::jsonb,
  ai_feedback jsonb
);

create index if not exists translation_user_idx on public.translation_exercises (user_id, completed_at desc);

alter table public.translation_exercises enable row level security;

drop policy if exists "translation_select_own" on public.translation_exercises;
create policy "translation_select_own" on public.translation_exercises
  for select using (auth.uid() = user_id);

drop policy if exists "translation_insert_own" on public.translation_exercises;
create policy "translation_insert_own" on public.translation_exercises
  for insert with check (auth.uid() = user_id);

drop policy if exists "translation_update_own" on public.translation_exercises;
create policy "translation_update_own" on public.translation_exercises
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "translation_delete_own" on public.translation_exercises;
create policy "translation_delete_own" on public.translation_exercises
  for delete using (auth.uid() = user_id);

-- 4) ai_summaries：AI 回译总结记录
create table if not exists public.ai_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  summary text not null,
  exercise_count int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists ai_summaries_user_idx on public.ai_summaries (user_id, created_at desc);

alter table public.ai_summaries enable row level security;

drop policy if exists "ai_summaries_select_own" on public.ai_summaries;
create policy "ai_summaries_select_own" on public.ai_summaries
  for select using (auth.uid() = user_id);

drop policy if exists "ai_summaries_insert_own" on public.ai_summaries;
create policy "ai_summaries_insert_own" on public.ai_summaries
  for insert with check (auth.uid() = user_id);

drop policy if exists "ai_summaries_update_own" on public.ai_summaries;
create policy "ai_summaries_update_own" on public.ai_summaries
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "ai_summaries_delete_own" on public.ai_summaries;
create policy "ai_summaries_delete_own" on public.ai_summaries
  for delete using (auth.uid() = user_id);

-- ============================================================
-- 5) user_state：登录用户的一次任务 / 弱项训练进度（每用户一行 JSON）
-- 已有库只需把本段贴进 SQL Editor 执行（幂等），不必重跑整份文件。
-- 未执行前站点仍只用浏览器 localStorage，不会报错，也不会清掉本机进度。
-- ============================================================
create table if not exists public.user_state (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_state enable row level security;

drop policy if exists "user_state_select_own" on public.user_state;
create policy "user_state_select_own" on public.user_state
  for select using (auth.uid() = user_id);

drop policy if exists "user_state_insert_own" on public.user_state;
create policy "user_state_insert_own" on public.user_state
  for insert with check (auth.uid() = user_id);

drop policy if exists "user_state_update_own" on public.user_state;
create policy "user_state_update_own" on public.user_state
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "user_state_delete_own" on public.user_state;
create policy "user_state_delete_own" on public.user_state
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_state to authenticated;
