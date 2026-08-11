/**
 * 设置面板
 * AI Key / Base URL / 模型 / 记忆曲线参数 / 数据导入导出
 *
 * @module settings
 */

import { getSettings, saveSettings } from './ai.js';
import { dataService } from './data.js';

export class SettingsManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   */
  constructor({ toast }) {
    this.toast = toast;
    this.inputs = {
      apiKey: document.getElementById('apiKeyInput'),
      apiBaseUrl: document.getElementById('apiBaseUrlInput'),
      model: document.getElementById('modelInput'),
      threshold: document.getElementById('thresholdInput'),
      interval: document.getElementById('intervalInput'),
    };
    this.toggleKeyBtn = document.getElementById('toggleApiKeyBtn');
    this.saveBtn = document.getElementById('saveSettingsBtn');
    this.exportBtn = document.getElementById('exportDataBtn');
    this.importBtn = document.getElementById('importDataBtn');
    this.importFile = document.getElementById('importFileInput');
  }

  init() {
    this.toggleKeyBtn.addEventListener('click', () => {
      const input = this.inputs.apiKey;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      this.toggleKeyBtn.textContent = show ? '隐藏' : '显示';
    });

    this.saveBtn.addEventListener('click', () => this.save());
    this.exportBtn.addEventListener('click', () => this.exportData());
    this.importBtn.addEventListener('click', () => this.importFile.click());
    this.importFile.addEventListener('change', () => this.importData(this.importFile.files[0]));
  }

  /** 进入设置视图时填充当前值 */
  load() {
    const settings = getSettings();
    this.inputs.apiKey.value = settings.apiKey || '';
    this.inputs.apiBaseUrl.value = settings.apiBaseUrl || '';
    this.inputs.model.value = settings.model || '';
    this.inputs.threshold.value = settings.consecutiveCorrectThreshold || 3;
    this.inputs.interval.value = settings.reviewIntervalHours || 24;
  }

  save() {
    const threshold = Math.max(1, Math.min(10, parseInt(this.inputs.threshold.value, 10) || 3));
    const interval = Math.max(1, Math.min(720, parseInt(this.inputs.interval.value, 10) || 24));
    const settings = {
      apiKey: this.inputs.apiKey.value.trim(),
      apiBaseUrl: this.inputs.apiBaseUrl.value.trim() || 'https://api.deepseek.com',
      model: this.inputs.model.value.trim() || 'deepseek-chat',
      consecutiveCorrectThreshold: threshold,
      reviewIntervalHours: interval,
    };
    saveSettings(settings);
    this.toast('✅ 设置已保存（仅存储在本浏览器）');
  }

  async exportData() {
    try {
      const payload = await dataService.exportAllData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `nce-data-${date}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.toast('✅ 数据已导出');
    } catch (error) {
      this.toast(error.message || '导出失败', 'error');
    }
  }

  async importData(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const vocabulary = Array.isArray(payload.vocabulary) ? payload.vocabulary : [];
      const translations = Array.isArray(payload.translations) ? payload.translations : [];

      await dataService.replaceAllData({ vocabulary, translations });
      this.toast(`✅ 已导入 ${vocabulary.length} 个生词、${translations.length} 条回译记录`);
    } catch (error) {
      this.toast('导入失败：文件格式不正确', 'error');
    } finally {
      this.importFile.value = '';
    }
  }
}
