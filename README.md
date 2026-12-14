# 📚 NCE 沉浸式英语学习工具

基于开源项目 [iChochy/NCE](https://github.com/iChochy/NCE)（[在线演示](https://nce.ichochy.com/)）二次开发的个人英语学习工具。在原项目“课文点读 / 中英对照”基础上，扩展了 **查词、生词本、轮盘测验、回译练习、AI 批改** 等模块。

## ✨ 功能总览

- 🔐 **用户认证**：邮箱 + 密码注册/登录（Supabase Auth），数据按用户隔离（RLS）；支持**忘记密码**邮箱验证重置
- 🔊 **单词发音**：查词悬浮窗、生词本卡片、测验题中均有小喇叭，一键播放单词读音（有道词典语音，浏览器 TTS 兜底）
- 🎧 **课文点读**：继承原项目的单句点读、双语切换、倍速、循环、深浅主题
- 🔍 **查词模式**：开启后点击课文中任意英文单词，弹出悬浮查词窗（词性、中文释义、固定搭配），一键加入生词本
- 📚 **内置离线词典**：`data/dictionary.json` 覆盖 NCE 四册课文全部单词（7216 词条），无网络也能查词；配置 AI 后优先使用 AI 释义
- 📖 **生词本**：卡片流展示（学习中 / 待复习 / 已消灭），支持删除、来源课文与加入时间
- 🧪 **轮盘式测验**：选择题（英→中）+ 拼写题（中→英），基于简化记忆曲线自动晋级/消灭
- ✍️ **拼写生词**：AI 批错自动把拼写错误词提取进生词本并固定考拼写；查词自动附带时态/变体原词
- ✍️ **回译练习**：课文切换为“中文 + 输入框”模式，逐句回译并保存到云端
- 🤖 **AI 批改**：调用 OpenAI / DeepSeek 兼容 API，按固定格式逐句批改并保存结果
- 🤖 **AI 总结**：一键总结全部回译练习（优点 / 薄弱点 / 改进方向），保存为可回看条目
- ⚙️ **设置面板**：API Key（仅存浏览器）、Base URL、模型、测验参数、数据导入导出
- 🚀 **本地体验模式**：未配置 Supabase 时自动启用，数据存 localStorage，可离线体验全部功能

## 🚀 快速开始

### 1. 直接体验（本地模式）

项目是纯静态站点，无需安装依赖。任选一种方式启动：

```bash
# Python
python -m http.server 8080

# 或 Node
npx serve .
```

打开 `http://localhost:8080`，点击 **“🚀 本地体验模式（无需 Supabase）”** 即可使用全部功能。本地模式下数据保存在浏览器 localStorage，仅供体验。

### 2. 配置 Supabase（正式使用，多端同步）

1. 在 [supabase.com](https://supabase.com) 创建免费项目；
2. 打开 **SQL Editor**，执行 [supabase/schema.sql](supabase/schema.sql)（创建 `profiles`、`vocabulary`、`translation_exercises`、`ai_summaries`、`user_state` 并启用 RLS；**已执行过旧版的用户重新执行一次即可**，v0.1.4 会幂等追加 `vocabulary.focus`、`context_sentence`、`context_translation` 列，清理历史重复生词并创建唯一约束。`user_state` 存一次任务进度，不建这张表时进度仍只留在本机，不会报错）；
3. 打开 **Project Settings → API**，复制 `Project URL` 与 `anon public key`；
4. 编辑 [js/supabase-config.js](js/supabase-config.js)：

```js
export const SUPABASE_CONFIG = {
  url: 'https://你的项目.supabase.co',
  anonKey: 'eyJ...你的anon公钥',
};
```

> 也可以不修改文件，在 `index.html` 的 `<script>` 之前设置：
>
> ```html
> <script>
>   window.NCE_SUPABASE_URL = 'https://你的项目.supabase.co';
>   window.NCE_SUPABASE_ANON_KEY = 'eyJ...';
> </script>
> ```

5. 刷新页面，用邮箱注册/登录即可。anon key 是公开的（由 RLS 保护数据），可以安全地写在前端。

### 3. 配置 AI 批改 / 查词

登录后进入 **⚙️ 设置**：

- **API Key**：OpenAI 或 DeepSeek 的密钥（仅保存在浏览器 localStorage，经混淆存储，不经过任何服务器）
- **API Base URL**：默认 `https://api.deepseek.com`，兼容 OpenAI 接口
- **模型**：如 `deepseek-chat`、`gpt-4o-mini` 等

未配置 AI Key 时，查词会回退到免费在线词典接口；AI 批改按钮会提示先配置 Key。

#### OpenCode（Zen / Go）接入示例

OpenCode 提供 OpenAI 兼容接口，但**不允许浏览器跨域直连（无 CORS 头）**，应用会自动改走本站的同源转发接口：

```text
API Base URL：https://opencode.ai/zen/go/v1/chat/completions   # Go（订阅制）
              https://opencode.ai/zen/v1/chat/completions     # Zen（按量付费）
API Key：opencode.ai 后台生成的 OPENCODE_API_KEY
模型：点击设置里的“📋 获取模型列表”自动拉取，或直接填写，如：
      deepseek-v4-flash / deepseek-v4-pro / gpt-5.6-luna / glm-5.2 / qwen3.8-max
```

转发接口说明：

- 本地开发：`node serve.mjs` 已内置 `POST /api/ai`，无需额外配置；
- Vercel：仓库里的 [api/ai.mjs](api/ai.mjs) 会自动部署为 `/api/ai`；
- Netlify：[netlify/functions/ai.mjs](netlify/functions/ai.mjs) 会自动部署为 `/.netlify/functions/ai`；
- API Key 仅由浏览器在请求头中携带，转发服务不保存、不记录，仅做透传；
- 转发目标域名限制在允许列表（opencode.ai、api.openai.com、api.deepseek.com 等），可在 [api/relay-core.mjs](api/relay-core.mjs) 中调整。

设置面板提供 **🔌 测试连接** 按钮，可直接看到接口返回的真实错误（如 `401 Invalid API key`、`ModelError`），方便排查。

> 说明：查词优先级为 **AI（若已配置）→ 内置离线词典 → 在线词典兜底**。
> 内置词典基于 ECDICT 开源词库生成，覆盖 NCE1-4 全部课文词汇，因此离线环境下查词仍然可用；
> 如果课文资源更新出现生词查不到，可运行下面的命令重新生成：
>
> ```bash
> # 先克隆 ECDICT 词库：git clone --depth 1 https://github.com/skywind3000/ECDICT.git
> node scripts/build-dictionary.mjs ECDICT/ecdict.csv
> ```

## 🧠 生词测验机制

- 每个生词初始为 `learning`（学习中），连续答对 **N 次**（默认 3，可在设置中调整）→ 进入 `review`（待复习）
- 待复习单词在 **间隔 N 小时**（默认 24）后再次出现，答对 → 变为 `eliminated`（已消灭）
- 任何一次答错 → 连续答对次数归零，重新回到学习中并继续轮盘
- 测验只包含“学习中”以及“已到复习时间的待复习”单词

## 📁 项目结构

```
├── index.html                  # 主页面（认证 / 播放器 / 四个功能视图）
├── css/style.css               # 样式（继承原项目 CSS 变量与设计语言）
├── js/
│   ├── main.js                 # 入口
│   ├── app.js                  # 应用主控（视图切换 / 查词悬浮窗 / Toast）
│   ├── auth.js                 # 登录注册 + 找回密码（邮箱验证重置）
│   ├── data.js                 # 数据服务（Supabase + 本地演示模式）
│   ├── pronunciation.js        # 单词发音（小喇叭：有道语音 + TTS 兜底）
│   ├── supabase-config.js      # Supabase URL / anon key 配置
│   ├── ai.js                   # AI 调用（批改 / 查词 / 设置存储）
│   ├── dictionary.js           # 查词服务（AI + 在线词典兜底）
│   ├── vocabulary.js           # 生词本 + 轮盘测验
│   ├── translation.js          # 回译列表 / 详情 / AI 批改
│   ├── settings.js             # 设置面板 + 导入导出
│   ├── ReadingSystem.js        # 原播放器核心（已扩展查词/回译模式）
│   └── ...                     # 原项目模块
├── supabase/schema.sql         # 数据库表 + RLS 策略
└── data.json                   # 课本资源注册（外挂资源站）
```

## ☁️ 部署

完整的分步部署清单（GitHub 私有仓库 → Supabase → Vercel / Netlify → 上线验证）见
**[DEPLOYMENT.md](DEPLOYMENT.md)**。当前版本：**v0.1.4**（新增拼写生词原句填空、中文译文点击显示、AI 批改上下文提取）。

## 🔒 安全说明

- 所有用户数据由 Supabase **行级安全策略（RLS）** 保护，不同用户完全隔离；
- API Key 由用户自行配置，**仅保存在其浏览器**，前端直接调用大模型 API，不经过任何自建后端；
- 纯前端无法做到真正的“加密存储”，本项目对 API Key 做 XOR + Base64 混淆，避免明文直存，请勿在共享设备上使用。

## 📜 版权与致谢

- 原项目：[iChochy/NCE](https://github.com/iChochy/NCE)，MIT License，作者 iChochy
- 音频资源来自 [tangx/New-Concept-English](https://github.com/tangx/New-Concept-English)
- 中文字幕由原项目使用 Gemini AI 生成
- 本项目仅供个人学习研究使用，非商业用途，请支持正版教材

## 每日学习与 AI 周报（英语教官）

日常建议顺序（首页「今日学习」清单可勾选，按本地日期重置）：

1. 阅读 / 点读本课  
2. 今日补漏（拼写 + 句型短练）  
3. 回译本课  
4. 生词本测验  

设置 → **导出给 AI 的周报**：选择起止日期后导出 Markdown（给教练读）和同范围 JSON（可选解析）。  
这与「导出所有数据（JSON）」不同——后者是完整备份/迁移。
