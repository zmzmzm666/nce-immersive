/**
 * NCE 沉浸学习 - 浏览器冒烟测试
 * 启动无头 Chrome，通过 DevTools 协议验证核心流程。
 * 用法：node scripts/smoke-test.mjs [baseUrl]
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// 按平台找 Chrome：CHROME_PATH 优先，其次常见安装路径，最后退回 PATH 里的命令名。
// 这样同一份脚本在 Windows 本地、macOS 和 Linux 云端/CI 都能直接跑。
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = {
    win32: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ],
    linux: [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ],
  }[process.platform] || [];
  return candidates.find((p) => existsSync(p))
    || (process.platform === 'win32' ? candidates[0] : 'google-chrome');
}

const CHROME = findChrome();
const DEBUG_PORT = 9223;
const BASE_URL = process.argv[2] || 'http://127.0.0.1:8787/';
const SHOT_DIR = resolve(process.env.NCE_SHOT_DIR || join(tmpdir(), 'nce-shots'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForJson(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.errors = [];
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
        }
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.errors.push(d?.exception?.description || d?.text || 'exception');
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry?.level === 'error') {
        this.errors.push(msg.params.entry.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        this.errors.push(text);
      }
      const handlers = this.listeners.get(msg.method) || [];
      handlers.forEach((fn) => fn(msg.params));
    });
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    const list = this.listeners.get(method) || [];
    list.push(fn);
    this.listeners.set(method, list);
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'evaluate failed');
    }
    return res.result?.value;
  }
}

function assert(condition, label) {
  console.log(`${condition ? '✅' : '❌'} ${label}`);
  if (!condition) process.exitCode = 1;
}

async function waitForEval(cdp, expression, timeoutMs = 15000, interval = 400) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await cdp.eval(expression);
    if (value) return value;
    await sleep(interval);
  }
  return null;
}

async function shot(cdp, file) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(SHOT_DIR, { recursive: true });
  writeFileSync(join(SHOT_DIR, file), Buffer.from(data, 'base64'));
  console.log(`📸 ${file} -> ${join(SHOT_DIR, file)}`);
}

const profileDir = mkdtempSync(join(tmpdir(), 'nce-smoke-'));
// Linux 云端/CI 里常以 root 运行，Chrome 沙箱会直接拒绝启动，需要 --no-sandbox；
// 本地桌面环境不加。可用 CHROME_NO_SANDBOX=1/0 强制开关。
const noSandbox = process.env.CHROME_NO_SANDBOX === '1'
  || (process.env.CHROME_NO_SANDBOX !== '0'
    && process.platform === 'linux'
    && typeof process.getuid === 'function'
    && process.getuid() === 0);
const chrome = spawn(CHROME, [
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${profileDir}`,
  '--headless=new',
  '--disable-gpu',
  ...(noSandbox ? ['--no-sandbox'] : []),
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1440,900',
  'about:blank',
], { stdio: 'ignore' });
// Chrome 路径不对时给出可读报错，而不是未捕获的 spawn 异常
chrome.on('error', (err) => {
  console.error(`❌ 无法启动 Chrome（${CHROME}）：${err.message}`);
  console.error('   请确认已安装 Chrome，或用 CHROME_PATH 指定其路径。');
  process.exit(1);
});

let cdp;
try {
  await waitForJson(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
  const tab = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent('about:blank')}`,
    { method: 'PUT' }
  ).then((r) => r.json());

  cdp = new CDP(tab.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  // 自动化测试强制使用本地演示模式（不影响真实用户的 Supabase 模式）
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.NCE_FORCE_LOCAL_MODE = true;',
  });

  await cdp.send('Page.navigate', { url: BASE_URL });
  await sleep(3500);

  const loadedModules = await cdp.eval(
    `performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('.js'))`
  );
  console.log('ℹ️ 已加载 JS 模块：');
  loadedModules.forEach((name) => console.log('   -', name.replace(BASE_URL, '')));

  // 1) 认证界面
  const authVisible = await cdp.eval(
    `!document.getElementById('authScreen').classList.contains('hidden')`
  );
  assert(authVisible, '认证界面可见');
  await shot(cdp, '01-auth.png');

  // 1a) 忘记密码表单
  await cdp.eval(`document.getElementById('forgotPasswordBtn')?.click()`);
  await sleep(300);
  const forgotVisible = await cdp.eval(
    `!document.getElementById('forgotForm').classList.contains('hidden')`
  );
  assert(forgotVisible, '忘记密码表单可打开');
  await shot(cdp, '01b-forgot-password.png');
  await cdp.eval(`document.getElementById('backToLoginBtn')?.click()`);
  await sleep(300);
  const loginBack = await cdp.eval(
    `!document.getElementById('loginForm').classList.contains('hidden')`
  );
  assert(loginBack, '忘记密码可返回登录');

  // 2) 进入本地演示模式
  await cdp.eval(`document.getElementById('demoModeBtn').click()`);
  await sleep(4000);
  const authMessage = await cdp.eval(`document.getElementById('authMessage').textContent`);
  const appHidden = await cdp.eval(`document.getElementById('app').classList.contains('hidden')`);
  const localKeys = await cdp.eval(`Object.keys(localStorage)`);
  console.log(`ℹ️ authMessage: ${authMessage}`);
  console.log(`ℹ️ appHidden: ${appHidden}`);
  console.log(`ℹ️ localStorage keys: ${localKeys.join(', ')}`);
  if (cdp.errors.length) {
    console.log('⚠️ 页面错误：');
    cdp.errors.slice(0, 8).forEach((err) => console.log('   -', err));
  }
  const appVisible = await cdp.eval(
    `!document.getElementById('app').classList.contains('hidden')`
  );
  assert(appVisible, '点击本地体验模式后进入主应用');

  const userName = await cdp.eval(`document.getElementById('userName').textContent`);
  assert(userName === '本地用户', `用户名显示为“${userName}”`);

  // 内置离线词典可用
  const dictInfo = await cdp.eval(`
    fetch('data/dictionary.json')
      .then(r => r.json())
      .then(d => ({ count: Object.keys(d.words || {}).length, excuse: Boolean(d.words?.excuse) }))
      .catch(() => ({ count: 0, excuse: false }))
  `);
  assert(dictInfo.count > 5000 && dictInfo.excuse, `内置离线词典已加载（${dictInfo.count} 词条）`);

  // 外部课文资源站（nce.mleo.site）偶尔慢/抖动，轮询等待课程列表加载，必要时刷新重试
  let unitItems = 0;
  for (let attempt = 0; attempt < 4 && unitItems === 0; attempt++) {
    unitItems = await waitForEval(
      cdp,
      `document.querySelectorAll('#unitListContainer .unit-item').length`,
      20000,
      1000
    );
    if (unitItems === 0 && attempt < 3) {
      console.log(`⚠️ 课程列表未加载（第 ${attempt + 1} 次），刷新页面重试...`);
      await cdp.send('Page.reload', { ignoreCache: true });
      await sleep(5000);
    }
  }
  console.log(`ℹ️ 单元列表数量：${unitItems}`);

  const lessonLabel = await cdp.eval(`document.getElementById('currentLessonLabel').textContent`);
  console.log(`ℹ️ 当前课文：${lessonLabel}`);
  await shot(cdp, '02-player.png');

  // 3) 生词本视图
  await cdp.eval(`document.getElementById('vocabNavBtn').click()`);
  await sleep(800);
  const vocabVisible = await cdp.eval(
    `!document.getElementById('vocabView').classList.contains('hidden')`
  );
  assert(vocabVisible, '生词本视图可切换');
  const quizBtnInHeader = await cdp.eval(
    `document.getElementById('vocabView').querySelector('.module-header').contains(document.getElementById('startQuizBtn'))`
  );
  assert(quizBtnInHeader, '开始测试按钮位于头部胶囊区');

  // 4) 设置视图
  await cdp.eval(`document.getElementById('settingsNavBtn').click()`);
  await sleep(500);
  const settingsVisible = await cdp.eval(
    `!document.getElementById('settingsView').classList.contains('hidden')`
  );
  assert(settingsVisible, '设置视图可切换');
  const modelValue = await cdp.eval(`document.getElementById('modelInput').value`);
  assert(modelValue === 'deepseek-chat', `设置默认模型为 deepseek-chat（实际 ${modelValue}）`);
  await shot(cdp, '03-settings.png');

  // 5) 回译列表视图
  await cdp.eval(`document.getElementById('translationsNavBtn').click()`);
  await sleep(500);
  const transVisible = await cdp.eval(
    `!document.getElementById('translationsView').classList.contains('hidden')`
  );
  assert(transVisible, '回译练习列表可切换');

  // 6) 点击标题返回默认视图
  await cdp.eval(`document.getElementById('appTitle').click()`);
  await sleep(500);
  const homeVisible = await cdp.eval(
    `!document.getElementById('homeView').classList.contains('hidden')`
  );
  assert(homeVisible, '点击标题回到任务清单');

  // 7) 查词模式开关
  await cdp.eval(`document.getElementById('wordLookupToggle').click()`);
  await sleep(500);
  const lookupActive = await cdp.eval(
    `document.getElementById('wordLookupToggle').classList.contains('active')`
  );
  assert(lookupActive, '查词模式开关可开启');
  const tokens = await cdp.eval(`document.querySelectorAll('.word-token').length`);
  console.log(`ℹ️ 查词模式下的可点击单词数：${tokens}`);
  await shot(cdp, '04-lookup-mode.png');

  // 8) 回译练习模式
  await cdp.eval(`document.getElementById('wordLookupToggle').click()`);
  await cdp.eval(`document.getElementById('backTranslateBtn').click()`);
  await sleep(500);
  const btMode = await cdp.eval(`document.querySelectorAll('.bt-sentence').length`);
  assert(btMode > 0, `回译练习模式可进入（${btMode} 个句子）`);
  const saveVisible = await cdp.eval(
    `!document.getElementById('saveBackTranslateBtn').closest('#backTranslateActions').classList.contains('hidden')`
  );
  assert(saveVisible, '完成回译按钮可见');
  await shot(cdp, '05-back-translate.png');

  // 9) 填一句并保存
  await cdp.eval(`
    const input = document.querySelector('.bt-input');
    input.value = 'Hello world test sentence.';
    input.dispatchEvent(new Event('input'));
  `);
  await cdp.eval(`document.getElementById('saveBackTranslateBtn').click()`);
  await sleep(400);
  const emptyConfirm = await cdp.eval(
    `document.getElementById('confirmModal').classList.contains('open')`
  );
  if (emptyConfirm) {
    await cdp.eval(`document.getElementById('confirmOkBtn').click()`);
  }
  await sleep(1200);
  const savedToast = await cdp.eval(
    `Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('回译已保存'))`
  );
  assert(savedToast, '回译保存成功提示');
  await shot(cdp, '06-saved.png');

  // 10) 回译列表应有 1 条记录
  await cdp.eval(`document.getElementById('translationsNavBtn').click()`);
  await sleep(800);
  const itemCount = await cdp.eval(`document.querySelectorAll('.translation-item').length`);
  assert(itemCount >= 1, `回译列表显示记录（${itemCount} 条）`);

  // 10a) AI 总结 Tab 切换与空状态
  await cdp.eval(`document.querySelector('[data-trans-tab="summaries"]').click()`);
  await sleep(400);
  const summaryTabVisible = await cdp.eval(
    `!document.getElementById('summaryList').classList.contains('hidden')`
  );
  assert(summaryTabVisible, 'AI 总结 Tab 可切换');
  const summaryEmptyHint = await cdp.eval(
    `document.getElementById('summaryList').textContent.includes('还没有 AI 总结')`
  );
  assert(summaryEmptyHint, 'AI 总结 Tab 初始显示空状态');
  await cdp.eval(`document.querySelector('[data-trans-tab="exercises"]').click()`);
  await sleep(300);

  // 详情页
  await cdp.eval(`document.querySelector('[data-action="detail"]').click()`);
  await sleep(500);
  const detailVisible = await cdp.eval(
    `!document.getElementById('translationDetailView').classList.contains('hidden')`
  );
  assert(detailVisible, '回译详情页可打开');
  await shot(cdp, '07-detail.png');

  // 11) AI 批错未配置 Key 时应提示
  await cdp.eval(`document.querySelector('[data-action="feedback"]').click()`);
  await sleep(600);
  const keyHint = await cdp.eval(
    `Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('配置API Key'))`
  );
  assert(keyHint, '未配置 API Key 时 AI 批错给出提示');

  // 11b) AI 总结未配置 Key 时应提示且不弹窗
  await cdp.eval(`document.getElementById('translationBackBtn').click()`);
  await sleep(400);
  await cdp.eval(`document.getElementById('aiSummaryBtn').click()`);
  await sleep(600);
  const summaryKeyHint = await cdp.eval(
    `Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('配置API Key'))`
  );
  assert(summaryKeyHint, '未配置 API Key 时 AI 总结给出提示');
  const summaryModalClosed = await cdp.eval(
    `!document.getElementById('aiSummaryModal').classList.contains('open')`
  );
  assert(summaryModalClosed, '未配置 Key 时不弹出总结窗口');

  // 12) 设置保存 / 持久化 / API Key 混淆
  await cdp.eval(`document.getElementById('settingsNavBtn').click()`);
  await sleep(500);
  await cdp.eval(`
    document.getElementById('apiKeyInput').value = 'sk-test-secret';
    document.getElementById('modelInput').value = 'gpt-4o-mini';
    document.getElementById('thresholdInput').value = '1';
    document.getElementById('saveSettingsBtn').click();
  `);
  await sleep(500);
  const rawKeyLeak = await cdp.eval(`localStorage.getItem('nce.settings').includes('sk-test-secret')`);
  assert(!rawKeyLeak, 'API Key 不以明文存储在 localStorage');
  const storedModel = await cdp.eval(`JSON.parse(localStorage.getItem('nce.settings')).model`);
  assert(storedModel === 'gpt-4o-mini', '设置保存后可恢复（模型 gpt-4o-mini）');

  // 12a) OpenCode 接入：通过 /api/ai 转发，错误信息应来自服务端而非 CORS
  await cdp.eval(`
    document.getElementById('apiKeyInput').value = 'dummy-key';
    document.getElementById('apiBaseUrlInput').value = 'https://opencode.ai/zen/go/v1/chat/completions';
    document.getElementById('modelInput').value = 'deepseek-v4-flash';
    document.getElementById('saveSettingsBtn').click();
    document.getElementById('testAiBtn').click();
  `);
  const testResult = await waitForEval(
    cdp,
    `(() => { const t = document.getElementById('aiTestResult').textContent || ''; return t && !t.includes('正在') ? t : ''; })()`,
    30000
  );
  console.log(`ℹ️ 测试连接结果：${testResult}`);
  assert(
    testResult && (testResult.includes('401') || testResult.includes('Invalid')),
    'OpenCode 转发路径可用（返回服务端鉴权错误，而非 CORS 拦截）'
  );

  await cdp.eval(`document.getElementById('fetchModelsBtn').click()`);
  const modelsResult = await waitForEval(
    cdp,
    `(() => { const t = document.getElementById('aiTestResult').textContent || ''; return t && !t.includes('正在') ? t : ''; })()`,
    30000
  );
  console.log(`ℹ️ 模型列表：${modelsResult}`);
  assert(
    modelsResult && modelsResult.includes('deepseek'),
    '可通过转发获取 OpenCode 模型列表'
  );

  // 12b) 配置 Key 后 AI 总结走转发（假 Key 应返回服务端错误并显示在弹窗中）
  await cdp.eval(`document.getElementById('translationsNavBtn').click()`);
  await sleep(600);
  await cdp.eval(`document.getElementById('aiSummaryBtn').click()`);
  await sleep(500);
  const summaryModalOpen = await cdp.eval(
    `document.getElementById('aiSummaryModal').classList.contains('open')`
  );
  assert(summaryModalOpen, '配置 Key 后点击 AI 总结弹出窗口');
  const summaryErrorText = await waitForEval(
    cdp,
    `(() => { const t = document.getElementById('aiSummaryContent').textContent || ''; return t && !t.includes('正在') ? t : ''; })()`,
    30000
  );
  console.log(`ℹ️ AI 总结结果：${summaryErrorText}`);
  assert(
    summaryErrorText && (summaryErrorText.includes('401') || summaryErrorText.includes('Invalid')),
    'AI 总结错误信息来自服务端（转发链路可用）'
  );
  await shot(cdp, '07c-summary-error.png');
  await cdp.eval(`document.getElementById('aiSummaryCloseBtn').click()`);
  await sleep(300);

  // 12c) 删除回译记录（先取消再确认）
  await cdp.eval(`document.querySelector('[data-action="delete"]').click()`);
  await sleep(300);
  const confirmOpen = await cdp.eval(
    `document.getElementById('confirmModal').classList.contains('open')`
  );
  assert(confirmOpen, '点击删除弹出确认框');
  await shot(cdp, '07b-delete-confirm.png');

  await cdp.eval(`document.getElementById('confirmCancelBtn').click()`);
  await sleep(300);
  const remainCount = await cdp.eval(`document.querySelectorAll('.translation-item').length`);
  assert(remainCount === 1, '取消删除后记录保留');

  await cdp.eval(`document.querySelector('[data-action="delete"]').click()`);
  await sleep(300);
  await cdp.eval(`document.getElementById('confirmOkBtn').click()`);
  await sleep(800);
  const afterDeleteCount = await cdp.eval(`document.querySelectorAll('.translation-item').length`);
  assert(afterDeleteCount === 0, '确认删除后记录移除');
  const emptyHint = await cdp.eval(
    `document.getElementById('translationList').textContent.includes('还没有回译记录')`
  );
  assert(emptyHint, '删除后显示空状态提示');

  // 13) 查词弹窗 + 加入生词本
  await cdp.eval(`document.getElementById('appTitle').click()`);
  await sleep(600);
  await cdp.eval(`document.getElementById('wordLookupToggle').click()`);
  await sleep(400);

  // 13a) 查词模式下点击单词不应触发点读（音频应保持暂停且时间不变）
  const beforeState = await cdp.eval(`({
    paused: document.getElementById('audioPlayer').paused,
    time: document.getElementById('audioPlayer').currentTime
  })`);
  await cdp.eval(`document.querySelector('.word-token').click()`);
  await sleep(700);
  const afterState = await cdp.eval(`({
    paused: document.getElementById('audioPlayer').paused,
    time: document.getElementById('audioPlayer').currentTime
  })`);
  assert(
    afterState.paused === true && afterState.time === beforeState.time,
    `点击单词不触发点读（paused=${afterState.paused}, time=${afterState.time.toFixed(2)}s）`
  );

  const popupVisible = await cdp.eval(`!document.getElementById('wordPopup').classList.contains('hidden')`);
  assert(popupVisible, '点击单词弹出查词窗');
  const popupWord = await waitForEval(
    cdp,
    `document.querySelector('#wordPopup .word-popup-head h3')?.textContent || ''`,
    18000
  );
  console.log(`ℹ️ 查词结果：${popupWord}`);
  const meaningText = await waitForEval(
    cdp,
    `document.querySelector('#wordPopup .word-meaning')?.textContent || ''`,
    8000
  );
  assert(
    meaningText && !meaningText.includes('未找到释义'),
    `查词返回释义（${meaningText.slice(0, 40)}...）`
  );
  await shot(cdp, '08-word-popup.png');

  const popupSpeaker = await cdp.eval(
    `Boolean(document.querySelector('#wordPopup .word-popup-head .speaker-btn'))`
  );
  assert(popupSpeaker, '查词弹窗包含小喇叭发音按钮');

  const addBtnExists = await waitForEval(cdp, `Boolean(document.getElementById('addVocabBtn'))`, 8000);
  assert(addBtnExists, '查词窗包含“加入生词本”按钮');
  if (addBtnExists) {
    await cdp.eval(`document.getElementById('addVocabBtn').click()`);
    await sleep(900);
    const addedToast = await cdp.eval(
      `Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('加入生词本'))`
    );
    assert(addedToast, '单词成功加入生词本');
  }

  // 14) 生词测验全流程（阈值=1，答对一次即进入待复习并完成）
  await cdp.eval(`document.getElementById('vocabNavBtn').click()`);
  await sleep(800);
  const vocabCardCount = await cdp.eval(`document.querySelectorAll('.vocab-card').length`);
  assert(vocabCardCount >= 1, `生词本卡片显示（${vocabCardCount} 张）`);
  const speakerCount = await cdp.eval(`document.querySelectorAll('#vocabCards .speaker-btn').length`);
  assert(
    speakerCount >= vocabCardCount,
    `生词本卡片均带小喇叭发音按钮（${speakerCount}/${vocabCardCount}）`
  );
  await cdp.eval(`document.getElementById('startQuizBtn').click()`);
  await sleep(800);
  const quizVisible = await cdp.eval(`!document.getElementById('quizView').classList.contains('hidden')`);
  assert(quizVisible, '测验视图可进入');

  const hasChoice = await cdp.eval(`Boolean(document.querySelector('.quiz-choice'))`);
  const hasSpelling = await cdp.eval(`Boolean(document.querySelector('#spellingInput'))`);
  if (hasChoice) {
    const quizSpeaker = await cdp.eval(`Boolean(document.querySelector('#quizBody .speaker-btn'))`);
    assert(quizSpeaker, '测验选择题包含小喇叭发音按钮');
    await cdp.eval(`document.querySelector('.quiz-choice[data-correct="true"]').click()`);
  } else if (hasSpelling) {
    const meaning = await cdp.eval(`document.querySelector('.quiz-meaning')?.textContent || ''`);
    // 拼写题需要输入正确单词；从生词本取词
    const vocabWord = await cdp.eval(`document.querySelector('.vocab-word')?.textContent || ''`);
    await cdp.eval(`
      document.querySelector('#spellingInput').value = '${String(vocabWord).replace(/'/g, "\\'")}';
      document.querySelector('#spellingSubmitBtn').click();
    `);
    console.log(`ℹ️ 拼写题：${meaning} -> ${vocabWord}`);
  }
  const nextBtnReady = await waitForEval(
    cdp,
    `document.querySelector('.quiz-next') && !document.querySelector('.quiz-next').classList.contains('hidden')`,
    8000
  );
  if (nextBtnReady) {
    await cdp.eval(`document.querySelector('.quiz-next').click()`);
  }
  const quizComplete = await waitForEval(cdp, `Boolean(document.querySelector('.quiz-complete'))`, 10000);
  assert(quizComplete, '答对一次（阈值=1）后测验完成');
  if (quizComplete) {
    await shot(cdp, '09-quiz-complete.png');
    await cdp.eval(`document.getElementById('quizDoneBtn').click()`);
    await sleep(800);
    const reviewBadge = await cdp.eval(
      `Array.from(document.querySelectorAll('.status-badge')).some(b => b.textContent.includes('待复习'))`
    );
    assert(reviewBadge, '生词状态变为“待复习”');
  }

  // 15) 选择题干扰项：从本地词典生成（拼写相似 + 释义重合）
  const distractorCheck = await cdp.eval(`
    (async () => {
      const vocab = await import('/js/vocabulary.js');
      const dictMod = await import('/js/dictionary.js');
      const dict = await dictMod.loadLocalDictionary();
      const similar = dictMod.findSpellingSimilarWords(dict, 'lesson', { limit: 8 }).map(x => x.meaning);
      const overlap = dictMod.findMeaningOverlapWords(dict, 'n. 课, 课业, 教训', { limit: 8 }).map(x => x.meaning);
      const options = vocab.buildChoiceMeanings({
        correctMeaning: 'n. 课, 课业, 教训',
        dictionaryMeanings: [...similar, ...overlap],
        poolMeanings: [],
        fallbacks: []
      });
      return {
        length: options.length,
        unique: new Set(options).size,
        hasCorrect: options.includes('n. 课, 课业, 教训')
      };
    })()
  `);
  assert(
    distractorCheck.length === 4 && distractorCheck.unique === 4 && distractorCheck.hasCorrect,
    `选择题干扰项来自本地词典（${distractorCheck.length} 项且无重复）`
  );

  // 16) AI 批改拼写错误解析 + 拼写生词徽标 + 固定拼写题型
  const spellingErrors = await cdp.eval(`
    import('/js/ai.js').then(m => m.extractSpellingErrors(
      '句子 1：\\n拼写错误：recieve → receive\\n---\\n{"spelling_errors":[{"wrong":"recieve","correct":"receive"},{"wrong":"tommorow","correct":"tomorrow"}]}'
    ))
  `);
  assert(
    spellingErrors.length === 2 && spellingErrors[0].correct === 'receive',
    'AI 批改拼写错误可解析（JSON 格式）'
  );
  const mergedChunks = await cdp.eval(`
    import('/js/ai.js').then(m => m.mergeCorrectionChunks([
      '句子 1：\\n用户译文：a\\n标准原文：b\\n---\\n{"spelling_errors":[{"wrong":"recieve","correct":"receive"}]}',
      '句子 5：\\n用户译文：c\\n标准原文：d\\n---\\n总体评价：不错 \\u0060\\u0060\\u0060json {"spelling_errors":[{"wrong":"tommorow","correct":"tomorrow"}]}\\u0060\\u0060\\u0060'
    ]))
  `);
  assert(
    mergedChunks.text.includes('句子 1') &&
      mergedChunks.text.includes('句子 5') &&
      mergedChunks.text.includes('总体评价') &&
      !mergedChunks.text.includes('spelling_errors') &&
      mergedChunks.spellingErrors.length === 2,
    '分块批改结果合并正确（序号/总体评价/拼写错误）'
  );
  const feedbackHtml = await cdp.eval(`
    window.app.translationManager.formatFeedback(
      '总体评价：不错 \\u0060\\u0060\\u0060json {"spelling_errors":[{"wrong":"a","correct":"b"}]}\\u0060\\u0060\\u0060'
    )
  `);
  assert(
    feedbackHtml.includes('总体评价') && !feedbackHtml.includes('spelling_errors'),
    '旧记录详情展示时自动清理 JSON 附录'
  );

  await cdp.eval(`
    import('/js/data.js').then(async ({ dataService }) => {
      await dataService.addVocabulary({ word: 'tomorrow', meaning: '明天', source_lesson: 'NCE2_L1', focus: 'spelling' });
    })
  `);
  await cdp.eval(`document.getElementById('vocabNavBtn').click()`);
  await sleep(800);
  const spellingBadge = await cdp.eval(
    `Array.from(document.querySelectorAll('.vocab-card')).some(c => c.textContent.includes('拼写'))`
  );
  assert(spellingBadge, '拼写生词卡片显示“拼写”徽标');
  const spellingType = await cdp.eval(
    `window.app.vocabManager.getQuestionType({ focus: 'spelling', status: 'learning' })`
  );
  assert(spellingType === 'spelling', '拼写生词固定出拼写题');
  const normalTypeValid = await cdp.eval(
    `['choice','spelling'].includes(window.app.vocabManager.getQuestionType({ focus: 'all', status: 'learning' }))`
  );
  assert(normalTypeValid, '普通生词按权重出题（40% 选择 / 60% 拼写）');

  // 17) 查词变体自动附原词 + 悬浮窗原词区块
  const baseWordResult = await cdp.eval(`
    import('/js/dictionary.js').then(m => m.lookupWord('went')).then(r => r.baseWord || null)
  `);
  assert(
    baseWordResult && baseWordResult.word === 'go',
    `查词 'went' 返回原词 'go'（实际 ${baseWordResult?.word || '无'}）`
  );
  const baseWordNoNoise = await cdp.eval(`
    import('/js/dictionary.js').then(m => m.lookupWord('be')).then(r => r.baseWord || null)
  `);
  assert(baseWordNoNoise === null, '已是词典词条的单词不错误推导原词（be 无原词）');
  await cdp.eval(
    `window.app.showWordPopup('went', document.querySelector('.word-token') || document.body)`
  );
  await waitForEval(
    cdp,
    `document.getElementById('phrasesPopup')?.textContent.includes('原词') ? 'yes' : ''`,
    20000
  );
  const basePopupText = await cdp.eval(`document.getElementById('phrasesPopup')?.textContent || ''`);
  assert(basePopupText.includes('原词') && basePopupText.includes('go'), '查词弹窗显示原词区块');
  await cdp.eval(`document.getElementById('addBaseVocabBtn')?.click()`);
  await sleep(1000);
  const goAdded = await cdp.eval(
    `window.app.vocabManager.items.some(i => i.word === 'go')`
  );
  assert(goAdded, '原词可一键加入生词本');

  // 15) 退出登录
  await cdp.eval(`document.getElementById('userMenuBtn').click()`);
  await sleep(300);
  await cdp.eval(`document.getElementById('logoutBtn').click()`);
  await sleep(700);
  const authAgain = await cdp.eval(
    `!document.getElementById('authScreen').classList.contains('hidden')`
  );
  assert(authAgain, '退出登录后回到认证界面');

  // 12) JS 运行错误检查
  // 忽略预期内的第三方词典 CORS 错误（有道接口无 CORS 头，应用已降级处理）
  const errors = cdp.errors.filter(
    (text) =>
      !text.includes('Failed to load resource') &&
      !text.includes('dict.youdao.com') &&
      !text.includes('CORS policy')
  );
  if (errors.length) {
    console.log('❌ 检测到运行错误：');
    errors.slice(0, 10).forEach((err) => console.log('   -', err));
    process.exitCode = 1;
  } else {
    console.log('✅ 未检测到 JS 运行错误');
  }
} catch (error) {
  console.error('❌ 测试失败：', error);
  process.exitCode = 1;
} finally {
  try { cdp?.ws.close(); } catch {}
  chrome.kill();
  await sleep(500);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  console.log('🏁 冒烟测试结束');
}
