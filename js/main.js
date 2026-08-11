/**
 * 新概念英语播放器 - 应用入口
 * 轻量级入口文件，负责初始化核心模块
 * 
 * @module main
 */

import { ReadingSystem } from './ReadingSystem.js';
import { ThemeManager } from './ui/theme.js';
import { SupportModal } from './ui/modal.js';
import { App } from './app.js';

/**
 * 应用主类
 */
class NCEPlayer {
  /**
   * 初始化应用
   */
  static async init() {
    try {
      // 初始化主题管理器
      const themeManager = new ThemeManager({
        toggleBtn: document.getElementById('themeToggle'),
      });
      themeManager.init();

      // 初始化打赏弹窗
      const supportModal = new SupportModal({
        modal: document.getElementById('supportModal'),
        openBtn: document.getElementById('supportBtn'),
        closeBtn: document.getElementById('supportCloseBtn'),
      });
      supportModal.init();

      // 初始化沉浸学习主应用（内部按需创建阅读系统）
      const app = new App();
      await app.init();

      // 暴露到全局作用域，方便调试
      if (window.__DEV__) {
        window.app = app;
        window.themeManager = themeManager;
        window.supportModal = supportModal;
        console.log('NCE Player initialized. [DEV MODE]');
        console.log('Access: window.app, window.themeManager, window.supportModal');
      } else {
        console.log('NCE Player initialized.');
      }

      return { app, themeManager, supportModal };
    } catch (error) {
      console.error('Failed to initialize NCE Player:', error);
      document.body.innerHTML =
        '<div style="padding: 20px; color: red; font-family: sans-serif;">' +
        '<h2>应用初始化失败</h2>' +
        '<p>请检查浏览器控制台了解详细错误信息。</p>' +
        '</div>';
      throw error;
    }
  }
}

/**
 * 应用启动入口 - 等待所有资源（样式表、字体等）加载完成后初始化
 * 避免布局抖动和 FOUC
 */
if (document.readyState === 'loading' || document.readyState === 'interactive') {
  window.addEventListener('load', () => {
    NCEPlayer.init();
  }, { once: true });
} else {
  NCEPlayer.init();
}
