/**
 * 回译练习模块
 * 练习列表 / 详情对照 / AI 批改
 *
 * @module translation
 */

import { dataService } from './data.js';
import { hasApiKey, generateCorrection } from './ai.js';

function formatDate(value) {
  if (!value) return '未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeHTML(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class TranslationManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   * @param {() => import('./ReadingSystem.js').ReadingSystem} deps.getReadingSystem
   * @param {(message: string) => Promise<boolean>} [deps.confirm] - 确认对话框，返回是否确认
   */
  constructor({ toast, switchView, getReadingSystem, confirm }) {
    this.toast = toast;
    this.switchView = switchView;
    this.getReadingSystem = getReadingSystem;
    this.confirm = confirm || ((message) => window.confirm(message));
    this.items = [];
    this.currentDetailId = null;

    this.listEl = document.getElementById('translationList');
    this.countEl = document.getElementById('translationCount');
    this.backBtn = document.getElementById('translationBackBtn');
    this.detailTitle = document.getElementById('translationDetailTitle');
    this.detailTime = document.getElementById('translationDetailTime');
    this.detailContent = document.getElementById('translationDetailContent');
    this.aiContent = document.getElementById('aiFeedbackContent');
  }

  init() {
    this.backBtn.addEventListener('click', () => this.switchView('translations'));
  }

  async refresh() {
    try {
      this.items = await dataService.listTranslations();
      this.renderList();
    } catch (error) {
      this.toast(error.message || '加载回译记录失败', 'error');
    }
  }

  renderList() {
    if (!this.listEl) return;
    this.countEl.textContent = this.items.length ? `共 ${this.items.length} 次练习` : '';

    if (!this.items.length) {
      this.listEl.innerHTML = `<p class="placeholder">还没有回译记录。打开任意课文，点击“✍️ 回译练习”开始吧。</p>`;
      return;
    }

    const html = this.items
      .map((item) => {
        const corrected = item.ai_feedback?.result ? ' <span class="badge-corrected">🤖 已批改</span>' : '';
        return `
          <div class="translation-item" data-id="${item.id}">
            <div class="translation-item-main">
              <h3>${escapeHTML(item.lesson_title || item.lesson_id || '未知课文')}${corrected}</h3>
              <p>🕒 ${formatDate(item.completed_at)} · ${Array.isArray(item.user_translations) ? item.user_translations.length : 0} 句</p>
            </div>
            <div class="translation-item-actions">
              <button type="button" class="nav-btn small" data-action="detail" data-id="${item.id}">📄 查看详情</button>
              <button type="button" class="primary-btn small" data-action="feedback" data-id="${item.id}">🤖 AI批错</button>
              <button type="button" class="danger-btn small" data-action="delete" data-id="${item.id}">🗑️ 删除</button>
            </div>
          </div>`;
      })
      .join('');

    this.listEl.innerHTML = html;

    this.listEl.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (btn.dataset.action === 'detail') this.showDetail(id);
        if (btn.dataset.action === 'feedback') this.runAIFeedback(id, btn);
        if (btn.dataset.action === 'delete') this.deleteItem(id);
      });
    });
  }

  async deleteItem(id) {
    const item = this.findItem(id);
    if (!item) return;

    const confirmed = await this.confirm(
      `确定要删除「${item.lesson_title || item.lesson_id || '这条回译练习'}」吗？删除后无法恢复。`
    );
    if (!confirmed) return;

    try {
      await dataService.removeTranslation(id);
      this.items = this.items.filter((entry) => entry.id !== id);
      this.renderList();
      this.toast('🗑️ 回译记录已删除');
    } catch (error) {
      this.toast(error.message || '删除失败', 'error');
    }
  }

  async saveExercise(lessonMeta, sentences) {
    const filled = sentences.filter((sentence) => sentence.userEnglish.trim());
    if (!filled.length) {
      this.toast('请至少填写一句回译内容', 'error');
      return null;
    }
    try {
      const record = await dataService.addTranslation({
        lesson_id: lessonMeta.lessonId,
        lesson_title: lessonMeta.lessonTitle,
        user_translations: sentences,
      });
      this.toast('✅ 回译已保存');
      this.refresh();
      return record;
    } catch (error) {
      this.toast(error.message || '保存失败', 'error');
      return null;
    }
  }

  findItem(id) {
    return this.items.find((item) => item.id === id) || null;
  }

  async showDetail(id) {
    const item = this.findItem(id);
    if (!item) {
      this.toast('未找到该记录', 'error');
      return;
    }
    this.currentDetailId = id;
    this.detailTitle.textContent = item.lesson_title || item.lesson_id || '回译详情';
    this.detailTime.textContent = `完成于 ${formatDate(item.completed_at)}`;

    const sentences = Array.isArray(item.user_translations) ? item.user_translations : [];
    this.detailContent.innerHTML = sentences.length
      ? sentences
          .map(
            (sentence, index) => `
            <div class="sentence-pair">
              <div class="sentence-pair-head"><span class="bt-number">${index + 1}</span><span class="sentence-label">中文原文</span></div>
              <p class="sentence-chinese">${escapeHTML(sentence.chinese || '(无)')}</p>
              <div class="sentence-pair-head"><span class="sentence-label">我的回译</span></div>
              <p class="sentence-user">${escapeHTML(sentence.userEnglish || '(未填写)')}</p>
              <details class="sentence-standard">
                <summary>标准英文原文</summary>
                <p>${escapeHTML(sentence.standardEnglish || '(无)')}</p>
              </details>
            </div>`
          )
          .join('')
      : '<p class="placeholder">没有回译内容</p>';

    this.renderAIFeedback(item.ai_feedback);
    this.switchView('translationDetail');
  }

  renderAIFeedback(feedback) {
    if (!feedback?.result) {
      this.aiContent.innerHTML = `<p class="placeholder">尚未批改，请在列表中点击“🤖 AI批错”。</p>`;
      return;
    }
    this.aiContent.innerHTML = this.formatFeedback(feedback.result);
  }

  /**
   * 将 AI 固定格式文本渲染为卡片
   */
  formatFeedback(text) {
    const blocks = String(text)
      .split(/\n?\s*---\s*\n?/)
      .map((block) => block.trim())
      .filter(Boolean);

    let html = '';
    for (const block of blocks) {
      // 完全正确短句
      if (block.includes('完全正确') && !block.includes('句子')) {
        html += `<div class="feedback-card correct">${escapeHTML(block)}</div>`;
        continue;
      }

      // 总体评价
      if (block.includes('总体评价') || /^总体评价[:：]/.test(block)) {
        html += `<div class="feedback-summary">${escapeHTML(block)}</div>`;
        continue;
      }

      // 逐句批改块
      const lines = block.split('\n').map((line) => line.trim());
      const titleLine = lines.find((line) => /^句子\s*\d+/.test(line));
      const isPerfect = block.includes('完全正确') && !titleLine;

      if (!titleLine) {
        html += `<div class="feedback-card plain">${escapeHTML(block)}</div>`;
        continue;
      }

      const title = titleLine.replace(/^句子\s*(\d+)\s*[:：]?\s*/, '句子 $1');
      const fields = [
        ['用户译文', '用户译文'],
        ['标准原文', '标准原文'],
        ['错误类型', '错误类型'],
        ['错误分析', '错误分析'],
        ['修改建议', '修改建议'],
      ]
        .map(([label]) => {
          const prefix = `${label}：`;
          const match = block.match(new RegExp(`${label}\\s*[:：]\\s*([\\s\\S]*?)(?=(?:用户译文|标准原文|错误类型|错误分析|修改建议|句子)\\s*[:：]|$)`));
          return match ? { label, value: match[1].trim() } : null;
        })
        .filter(Boolean);

      const perfectLine = lines.find((line) => line.includes('完全正确'));
      html += `
        <div class="feedback-card ${perfectLine ? 'perfect' : ''}">
          <h4>${escapeHTML(title)}</h4>
          ${perfectLine ? `<p class="feedback-perfect">${escapeHTML(perfectLine)}</p>` : ''}
          ${fields
            .map(
              (field) =>
                `<p class="feedback-field"><span class="feedback-label">${field.label}</span>${escapeHTML(field.value)}</p>`
            )
            .join('')}
        </div>`;
    }
    return html || `<p class="placeholder">批改结果为空</p>`;
  }

  async runAIFeedback(id, btn) {
    const item = this.findItem(id);
    if (!item) {
      this.toast('未找到该记录', 'error');
      return;
    }

    if (!hasApiKey()) {
      this.toast('请先在设置中配置API Key', 'error');
      return;
    }

    const originalText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 批改中...';
    }

    try {
      const sentences = Array.isArray(item.user_translations) ? item.user_translations : [];
      const result = await generateCorrection({
        chinese: sentences.map((s) => s.chinese),
        userEnglish: sentences.map((s) => s.userEnglish),
        standardEnglish: sentences.map((s) => s.standardEnglish),
      });

      const feedback = { processedAt: new Date().toISOString(), result };
      const updated = await dataService.updateTranslation(id, { ai_feedback: feedback });
      const index = this.items.findIndex((entry) => entry.id === id);
      if (index !== -1) this.items[index] = updated;

      this.toast('✅ AI 批改完成');
      this.renderList();
      if (this.currentDetailId === id) {
        this.renderAIFeedback(feedback);
      }
    } catch (error) {
      this.toast(error.message || 'AI 批改失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = originalText || '🤖 AI批错';
      }
    }
  }
}
