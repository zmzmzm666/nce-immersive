/**
 * 用户认证模块
 * 负责登录 / 注册 / 本地演示模式与认证界面交互
 *
 * @module auth
 */

import { dataService } from './data.js';
import { mapAuthError } from './authMessages.js';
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
    this.forgotForm = document.getElementById('forgotForm');
    this.resetPasswordForm = document.getElementById('resetPasswordForm');
    this.forgotPasswordBtn = document.getElementById('forgotPasswordBtn');
    this.backToLoginBtn = document.getElementById('backToLoginBtn');
    this.demoBtn = document.getElementById('demoModeBtn');
    this.tabs = Array.from(document.querySelectorAll('.auth-tab'));
  }

  init() {
    this.tabs.forEach((tab) => {
      tab.addEventListener('click', () => this.switchTab(tab.dataset.authTab));
    });
    this.loginForm.addEventListener('submit', (event) => this.handleLogin(event));
    this.registerForm.addEventListener('submit', (event) => this.handleRegister(event));
    this.forgotForm?.addEventListener('submit', (event) => this.handleForgotPassword(event));
    this.resetPasswordForm?.addEventListener('submit', (event) => this.handleResetPassword(event));
    this.forgotPasswordBtn?.addEventListener('click', () => this.switchTab('forgot'));
    this.backToLoginBtn?.addEventListener('click', () => this.switchTab('login'));
    this.demoBtn.addEventListener('click', () => this.handleDemoMode());

    const divider = document.querySelector('.auth-divider');
    const hint = document.querySelector('.auth-hint');
    if (isSupabaseConfigured()) {
      this.demoBtn.classList.add('hidden');
      divider?.classList.add('hidden');
      hint?.classList.add('hidden');
    } else {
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
    this.forgotForm?.classList.toggle('hidden', name !== 'forgot');
    this.resetPasswordForm?.classList.toggle('hidden', name !== 'reset');
    this.setMessage('');
  }

  /** 通过邮箱重置链接回跳后：直接显示“设置新密码”表单 */
  showResetPassword() {
    this.screen.classList.remove('hidden');
    this.switchTab('reset');
    this.setMessage('已通过邮箱验证，请设置新密码。', 'success');
  }

  /** 重置完成后清理 URL 上的恢复参数，避免刷新后误判 */
  clearRecoveryParams() {
    try {
      if (window.location.hash || window.location.search) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {}
  }

  setMessage(text, type = 'info') {
    this.messageEl.textContent = text || '';
    this.messageEl.className = `auth-message ${type}`;
  }

  setBusy(button, loading) {
    if (!button) return;
    if (!button.dataset.originalText) {
      button.dataset.originalText = button.textContent;
    }
    button.disabled = loading;
    button.textContent = loading ? '请稍候...' : button.dataset.originalText;
  }

  setLoading(form, loading) {
    this.setBusy(form?.querySelector('button[type="submit"]'), loading);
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
      this.setMessage(mapAuthError(error.message, '登录失败，请重试。'), 'error');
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
      this.setMessage(mapAuthError(error.message, '注册失败，请重试。'), 'error');
    } finally {
      this.setLoading(form, false);
    }
  }

  async handleDemoMode() {
    this.setMessage('');
    this.setBusy(this.demoBtn, true);
    try {
      await dataService.enterDemoMode();
      this.onAuthenticated(dataService.user, dataService.mode);
    } catch (error) {
      this.setMessage(mapAuthError(error.message, '进入本地模式失败。'), 'error');
    } finally {
      this.setBusy(this.demoBtn, false);
    }
  }

  /** 忘记密码：发送重置邮件 */
  async handleForgotPassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get('email') || '').trim();

    this.setMessage('');
    this.setLoading(form, true);
    try {
      await dataService.resetPasswordForEmail(email);
      this.setMessage(
        `重置邮件已发送到 ${email}，请查收（若未收到请检查垃圾箱）。点击邮件中的链接即可设置新密码。`,
        'success'
      );
    } catch (error) {
      this.setMessage(mapAuthError(error.message, '发送重置邮件失败，请稍后重试。'), 'error');
    } finally {
      this.setLoading(form, false);
    }
  }

  /** 邮箱验证回跳后：设置新密码 */
  async handleResetPassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const password = String(formData.get('password') || '');
    const confirm = String(formData.get('confirm') || '');

    if (password.length < 6) {
      this.setMessage('新密码至少需要 6 位。', 'error');
      return;
    }
    if (password !== confirm) {
      this.setMessage('两次输入的密码不一致。', 'error');
      return;
    }

    this.setMessage('');
    this.setLoading(form, true);
    try {
      await dataService.updatePassword(password);
      // 重置成功后退出恢复会话，回到登录界面用新密码登录
      await dataService.signOut();
      this.clearRecoveryParams();
      this.switchTab('login');
      this.setMessage('密码已重置，请使用新密码登录。', 'success');
    } catch (error) {
      this.setMessage(mapAuthError(error.message, '重置密码失败，请重试或重新点击邮件中的链接。'), 'error');
    } finally {
      this.setLoading(form, false);
    }
  }

  show() {
    this.screen.classList.remove('hidden');
  }

  hide() {
    this.screen.classList.add('hidden');
  }
}
