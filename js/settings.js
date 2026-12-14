/**
 * 设置面板
 * AI Key / Base URL / 模型 / 记忆曲线参数 / 数据导入导出 / AI 周报
 *
 * @module settings
 */

import { getSettings, saveSettings, testConnection, fetchModels } from './ai.js';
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
    this.testAiBtn = document.getElementById('testAiBtn');
    this.fetchModelsBtn = document.getElementById('fetchModelsBtn');
    this.testResult = document.getElementById('aiTestResult');
    this.aiReportStart = document.getElementById('aiReportStartDate');
    this.aiReportEnd = document.getElementById('aiReportEndDate');
    this.exportAiReportBtn = document.getElementById('exportAiReportBtn');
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
    this.testAiBtn.addEventListener('click', () => this.runConnectionTest());
    this.fetchModelsBtn.addEventListener('click', () => this.runFetchModels());
    this.exportAiReportBtn?.addEventListener('click', () => this.exportAiReport());
    this.fillDefaultAiReportDates();
  }

  /** 本地日期 YYYY-MM-DD */
  localDateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  fillDefaultAiReportDates() {
    if (!this.aiReportStart || !this.aiReportEnd) return;
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 6);
    this.aiReportEnd.value = this.localDateKey(end);
    this.aiReportStart.value = this.localDateKey(start);
  }

  /** 用当前表单值静默保存，返回设置对象 */
  collectAndSave() {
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
    return settings;
  }

  /** 进入设置视图时填充当前值 */
  load() {
    const settings = getSettings();
    this.inputs.apiKey.value = settings.apiKey || '';
    this.inputs.apiBaseUrl.value = settings.apiBaseUrl || '';
    this.inputs.model.value = settings.model || '';
    this.inputs.threshold.value = settings.consecutiveCorrectThreshold || 3;
    this.inputs.interval.value = settings.reviewIntervalHours || 24;
    this.fillDefaultAiReportDates();
  }

  save() {
    this.collectAndSave();
    this.toast('✅ 设置已保存（仅存储在本浏览器）');
  }

  setTestResult(message, type = 'info') {
    this.testResult.textContent = message;
    this.testResult.className = `ai-test-result ${type}`;
  }

  async runConnectionTest() {
    this.collectAndSave();
    this.setTestResult('⏳ 正在测试连接，请稍候...');
    this.testAiBtn.disabled = true;
    try {
      const reply = await testConnection();
      this.setTestResult(`✅ 连接成功！模型回复：${reply}`, 'success');
    } catch (error) {
      this.setTestResult(`❌ ${error.message}`, 'error');
    } finally {
      this.testAiBtn.disabled = false;
    }
  }

  async runFetchModels() {
    this.collectAndSave();
    this.setTestResult('⏳ 正在获取模型列表...');
    this.fetchModelsBtn.disabled = true;
    try {
      const models = await fetchModels();
      const datalist = document.getElementById('modelOptions');
      datalist.innerHTML = models
        .map((model) => `<option value="${escapeHTML(model)}"></option>`)
        .join('');
      this.setTestResult(
        `✅ 获取到 ${models.length} 个模型：${models.slice(0, 12).join('、')}${models.length > 12 ? '…' : ''}`,
        'success'
      );
    } catch (error) {
      this.setTestResult(`❌ ${error.message}`, 'error');
    } finally {
      this.fetchModelsBtn.disabled = false;
    }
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

  downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async exportAiReport(range = {}) {
    try {
      const startDate = range.startDate || this.aiReportStart?.value;
      const endDate = range.endDate || this.aiReportEnd?.value;
      const { markdown, json, filenameBase } = await dataService.exportAiReport({
        startDate,
        endDate,
      });
      this.downloadText(`${filenameBase}.md`, markdown, 'text/markdown;charset=utf-8');
      this.downloadText(
        `${filenameBase}.json`,
        JSON.stringify(json, null, 2),
        'application/json'
      );
      this.toast('✅ 已导出给 AI 的周报（Markdown + JSON）');
    } catch (error) {
      this.toast(error.message || '周报导出失败', 'error');
    }
  }

  exportLastWeek() {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 6);
    return this.exportAiReport({
      startDate: this.localDateKey(start),
      endDate: this.localDateKey(end),
    });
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

function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
