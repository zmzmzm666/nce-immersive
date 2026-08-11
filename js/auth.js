/**
 * 用户认证模块
 * 负责登录 / 注册 / 本地演示模式与认证界面交互
 *
 * @module auth
 */

import { dataService } from './data.js';
import { isSupabaseConfigured } from './supabase-config.js';

export class AuthManager {
  /**
   * @param {Object} options
   * @param {(user: Object, mode: string) => void} options.onAuthenticated
   */
  constructor({ onAuthenticated }) {
    this.onAuthenticated = onAuthenticated;
    this.screen = document.getElementById('authScreen');
    this.messageEl = document.getElementById('authMessage');
    this.loginForm = document.getElementById('loginForm');
    this.registerForm = document.getElementById('registerForm');
    this.demoBtn = document.getElementById('demoModeBtn');
    this.tabs = Array.from(document.querySelectorAll('.auth-tab'));
  }

  init() {
    this.tabs.forEach((tab) => {
      tab.addEventListener('click', () => this.switchTab(tab.dataset.authTab));
    });
    this.loginForm.addEventListener('submit', (event) => this.handleLogin(event));
    this.registerForm.addEventListener('submit', (event) => this.handleRegister(event));
    this.demoBtn.addEventListener('click', () => this.handleDemoMode());

    // 未配置 Supabase 时突出显示本地体验模式
    if (!isSupabaseConfigured()) {
      this.demoBtn.classList.add('highlight');
    }
  }

  switchTab(name) {
    this.tabs.forEach((tab) => {
      const active = tab.dataset.authTab === name;
      tab.classList.toggle('active', active);
    });
    this.loginForm.classList.toggle('hidden', name !== 'login');
    this.registerForm.classList.toggle('hidden', name !== 'register');
    this.setMessage('');
  }

  setMessage(text, type = 'info') {
    this.messageEl.textContent = text || '';
    this.messageEl.className = `auth-message ${type}`;
  }

  setLoading(form, loading) {
    const submitBtn = form.querySelector('button[type="submit"]');
    if (!submitBtn) return;
    submitBtn.disabled = loading;
    submitBtn.textContent = loading ? '请稍候...' : submitBtn.dataset.originalText || submitBtn.textContent;
    if (!submitBtn.dataset.originalText) {
      submitBtn.dataset.originalText = submitBtn.textContent;
    }
  }

  async handleLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');

    this.setMessage('');
    this.setLoading(form, true);
    try {
      await dataService.signIn({ email, password });
      this.onAuthenticated(dataService.user, dataService.mode);
    } catch (error) {
      this.setMessage(error.message || '登录失败，请重试。', 'error');
    } finally {
      this.setLoading(form, false);
    }
  }

  async handleRegister(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const username = String(formData.get('username') || '').trim();
    const email = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');

    if (password.length < 6) {
      this.setMessage('密码至少需要 6 位。', 'error');
      return;
    }

    this.setMessage('');
    this.setLoading(form, true);
    try {
      const result = await dataService.signUp({ email, password, username });
      if (result.confirmationRequired) {
        this.setMessage(`注册成功！请前往 ${result.email} 查收确认邮件后登录。`, 'success');
        this.switchTab('login');
        this.loginForm.elements.email.value = result.email;
        return;
      }
      this.onAuthenticated(dataService.user, dataService.mode);
    } catch (error) {
      this.setMessage(error.message || '注册失败，请重试。', 'error');
    } finally {
      this.setLoading(form, false);
    }
  }

  async handleDemoMode() {
    this.setMessage('');
    this.setLoading(this.loginForm, true);
    try {
      await dataService.enterDemoMode();
      this.onAuthenticated(dataService.user, dataService.mode);
    } catch (error) {
      this.setMessage(error.message || '进入本地模式失败。', 'error');
    } finally {
      this.setLoading(this.loginForm, false);
    }
  }

  show() {
    this.screen.classList.remove('hidden');
  }

  hide() {
    this.screen.classList.add('hidden');
  }
}
