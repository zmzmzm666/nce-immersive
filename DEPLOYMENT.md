# 🚀 NCE 沉浸学习 · v0.1.4 部署清单

v0.1.4 新增：AI 批错提取拼写生词的原句和中文译文；生词测验显示原句填空，中文译文默认模糊、点击显示。
> 找回密码依赖 Supabase Auth 默认的 "Reset Password" 邮件模板，无需额外配置；若收不到邮件，检查 Supabase Dashboard → Authentication → Emails 以及发送频率限制（默认 2 次/小时）。

本项目是纯静态站点 + 两个 Serverless 转发函数，全部使用免费额度即可运行：

- **GitHub**：私有仓库托管代码（免费）
- **Supabase**：数据库 + 用户认证（免费额度足够个人使用）
- **Vercel 或 Netlify**：前端静态托管 + AI 转发函数（免费额度足够）

> 本地仓库已经完成 v0.1.4 的所有准备（版本号、`vercel.json`、`netlify.toml`、环境变量注入脚本），
> 下面每一步都标注了“需要你操作”或“可以交给我”。

---

## 第 1 步：GitHub 私有仓库

**需要你操作**（约 2 分钟）

1. 登录 [github.com](https://github.com)，点右上角 **+ → New repository**；
2. 仓库名建议 `nce-immersive`，选择 **Private**，不要勾选 README/.gitignore（仓库里已有）；
3. 创建后把仓库地址复制给我（形如 `https://github.com/你的用户名/nce-immersive.git`），
   或者你自己在本地执行推送：

```bash
cd D:\AITools\NCEWeb
git remote add origin https://github.com/你的用户名/nce-immersive.git
git push -u origin main
git push --tags
```

> 如果你安装并登录了 GitHub CLI（`winget install GitHub.cli`，然后 `gh auth login`），
> 告诉我，我可以直接帮你创建仓库并推送。

---

## 第 2 步：Supabase 数据库

**需要你操作**（约 5 分钟）

1. 打开 [supabase.com](https://supabase.com) 注册/登录（支持 GitHub 账号一键登录）；
2. **New project**：
   - Organization：新建一个即可；
   - Project name：`nce`；
   - Database Password：设置一个密码（**记下来**，也可以点生成并保存）；
   - Region：选择 **Asia / Singapore**（国内访问相对稳定）；
   - 等待 1-2 分钟创建完成；
3. 进入项目后，左侧 **SQL Editor → New query**，把仓库里的 [supabase/schema.sql](supabase/schema.sql) 全部内容粘贴进去，点 **Run**；

> 如果之前已经执行过旧版 schema，重新执行一次即可：v0.1.4 的语句是可重复执行的，会新增 `vocabulary.focus`、`context_sentence`、`context_translation` 列，清理历史重复生词，并创建数据库唯一约束，不影响已有数据。跨设备同步一次任务还需要 `user_state` 表（schema.sql 第 5 段，可单独执行）；没建表之前进度只留在浏览器里。
4. 左侧 **Project Settings → API**（或 Dashboard 首页的 Connect 弹窗），复制：
   - **Project URL**（形如 `https://xxxx.supabase.co`）
   - **anon public key**（形如 `eyJhbGciOi...`）
5. 把这两个值发给我（anon key 是公开的，可安全共享），我来写入配置并重新提交；
   或者你自己选择下面任一方式：

**方式 A（最简单）**：编辑 [js/supabase-config.js](js/supabase-config.js)，替换两个占位值，提交推送。

**方式 B（环境变量注入）**：不修改文件，在第 3/4 步部署平台的 Environment Variables 中配置：

```text
NCE_SUPABASE_URL = https://xxxx.supabase.co
NCE_SUPABASE_ANON_KEY = eyJhbGciOi...
```

构建时会自动执行 `node scripts/inject-config.mjs` 生成配置。

---

## 第 3 步：部署到 Vercel（推荐）

**需要你操作**（约 5 分钟）

1. 打开 [vercel.com](https://vercel.com)，用 GitHub 账号注册/登录；
2. **Add New → Project**，Import 第 1 步的 `nce-immersive` 仓库；
3. 框架预设选 **Other**；
4. 按下面配置（仓库里的 `vercel.json` 已带默认值，确认一致即可）：

```text
Build Command   : npm run build
Output Directory: .
```

5. 展开 **Environment Variables**，如果采用“方式 B”就添加：
   `NCE_SUPABASE_URL`、`NCE_SUPABASE_ANON_KEY`；
6. 点 **Deploy**，等待 1-2 分钟；
7. 部署完成后会得到 `https://你的项目名.vercel.app`，先不着急，完成第 5 步验证。

> 仓库里的 `api/ai.js` 会自动部署为 `/api/ai`（OpenCode 等无 CORS 服务商的 AI 转发通道）。

---

## 第 4 步：Netlify（备选）

**需要你操作**（约 5 分钟）

1. 打开 [netlify.com](https://netlify.com)，用 GitHub 账号注册/登录；
2. **Add new site → Import an existing project**，选择 `nce-immersive` 仓库；
3. 配置：

```text
Build command   : npm run build
Publish directory: .
```

4. 在 **Site settings → Environment variables** 中添加 `NCE_SUPABASE_URL`、`NCE_SUPABASE_ANON_KEY`（方式 B）；
5. 点 **Deploy site**，完成后得到 `https://xxxx.netlify.app`。

> 仓库里的 `netlify/functions/ai.js` 会自动部署为 `/.netlify/functions/ai`，
> 前端会自动探测并改用该地址转发 AI 请求。

---

## 第 4.5 步：Cloudflare Pages（国内免代理访问推荐）

`*.vercel.app` 与 `*.netlify.app` 在国内经常需要代理才能访问；
`*.pages.dev` 一般可以直接访问（部分地区偶尔慢）。如果主要在国内使用，推荐部署一份到 Cloudflare Pages：

**需要你操作**（约 5 分钟）

1. 打开 [dash.cloudflare.com](https://dash.cloudflare.com) 注册/登录；
2. **Workers & Pages → Create → Pages → Connect to Git**，选择 `nce-immersive` 仓库；
3. 构建配置：

```text
Build command    : 留空
Build output directory: 留空（站点就在仓库根目录）
```

4. 点 **Save and Deploy**，完成后得到 `https://你的项目名.pages.dev`；
5. 后续推送 main 分支会自动重新部署。

> 仓库里的 `functions/api/ai.js` 会自动成为 `/api/ai` 转发函数（Cloudflare Pages Functions），
> 前端会自动探测并优先使用同源转发，OpenCode 等 AI 服务可正常使用。

---

## 第 5 步：上线验证

打开部署后的网址，检查：

- [ ] 首次打开显示登录/注册界面；
- [ ] 用邮箱注册一个账号，收到确认邮件并登录（或本地模式跳过）；
- [ ] 课程列表能正常加载（课文资源来自 nce.mleo.site 外站）；
- [ ] 查词模式点击单词有释义（内置离线词典）；
- [ ] 生词本添加 / 测验正常；
- [ ] 回译练习保存后列表可见；
- [ ] 设置中配置 OpenCode/DeepSeek Key → “🔌 测试连接”成功；
- [ ] AI 批错 / AI 总结能返回内容；
- [ ] 换一个浏览器登录同一账号，数据互通（Supabase 模式）。

---

## 需要你提供给我什么

按顺序提供即可，我会继续接手：

1. **GitHub 仓库地址**（或安装并登录 `gh` 后告诉我）；
2. **Supabase Project URL + anon public key**（我会写进配置、提交并推送）；
3. 部署后如果遇到报错，把 **Vercel/Netlify 的构建日志或页面报错** 发给我。
