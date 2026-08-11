/**
 * 检查 Supabase SDK 是否能从本地 js/vendor/supabase.js 正常加载
 * 用法：node scripts/check-supabase-sdk.mjs [baseUrl]
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME =
  process.env.CHROME_PATH ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9225;
const BASE_URL = process.argv[2] || 'http://127.0.0.1:8787/';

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
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(
          msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
        );
      }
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

const profileDir = mkdtempSync(join(tmpdir(), 'nce-sdk-check-'));
const chrome = spawn(CHROME, [
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${profileDir}`,
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--disable-software-rasterizer',
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
], { stdio: 'ignore' });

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

  await cdp.send('Page.navigate', { url: BASE_URL });
  await sleep(5000);

  const sdkLoaded = await cdp.eval(
    `typeof window.supabase === 'object' && typeof window.supabase.createClient === 'function'`
  );
  console.log(`${sdkLoaded ? '✅' : '❌'} 本地 Supabase SDK 加载：${sdkLoaded}`);

  const authVisible = await cdp.eval(
    `!document.getElementById('authScreen').classList.contains('hidden')`
  );
  console.log(`${authVisible ? '✅' : '❌'} 认证界面正常显示：${authVisible}`);

  const sdkErrorShown = await cdp.eval(
    `document.getElementById('authMessage')?.textContent.includes('Supabase SDK 加载失败') || false`
  );
  if (sdkErrorShown) {
    console.log('❌ 页面仍提示 Supabase SDK 加载失败');
    process.exitCode = 1;
  }

  const fatalErrors = cdp.errors.filter(
    (text) => !text.includes('Failed to load resource') && !text.includes('CORS policy')
  );
  if (fatalErrors.length) {
    console.log('❌ 页面 JS 错误：');
    fatalErrors.slice(0, 8).forEach((err) => console.log('   -', err));
    process.exitCode = 1;
  } else {
    console.log('✅ 无 JS 运行错误');
  }
} catch (error) {
  console.error('❌ 检查失败：', error);
  process.exitCode = 1;
} finally {
  try { cdp?.ws.close(); } catch {}
  chrome.kill();
  await sleep(500);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
