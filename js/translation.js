/**
 * 回译练习模块
 * 练习列表 / 详情对照 / AI 批改
 *
 * @module translation
 */

import { dataService } from './data.js';
import {
  hasApiKey,
  generateCorrection,
  generateSummary,
  mergeCorrectionChunks,
  stripJsonFragments,
} from './ai.js';
import { lookupLocalMeaning, lookupWord } from './dictionary.js';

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

/** 把句子里 AI 指出的错误拼写替换成填空占位符。 */
function blankWordInSentence(sentence, ...candidates) {
  const text = String(sentence || '').trim();
  if (!text) return '';
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (!value) continue;
    const index = text.toLowerCase().indexOf(value.toLowerCase());
    if (index !== -1) {
      return `${text.slice(0, index)}______${text.slice(index + value.length)}`;
    }
  }
  return text;
}

/** AI 没返回上下文时，从这条回译练习里用错误单词反查原句和中文译文。 */
function buildSpellingContext(exercise, error) {
  const list = Array.isArray(exercise?.user_translations) ? exercise.user_translations : [];
  const wrong = String(error?.wrong || '').toLowerCase();
  const correct = String(error?.correct || '').toLowerCase();
  const matched = list.find((sentence) => {
    const text = String(sentence?.userEnglish || '').toLowerCase();
    return (wrong && text.includes(wrong)) || (correct && text.includes(correct));
  });
  const sourceSentence = String(error?.sentence || matched?.userEnglish || '').trim();
  const translation = String(error?.translation || matched?.chinese || '').trim();
  return {
    sentence: blankWordInSentence(sourceSentence, error?.wrong, error?.correct),
    translation,
  };
}

export class TranslationManager {
  /**
   * @param {Object} deps
   * @param {(message: string, type?: string) => void} deps.toast
   * @param {(view: string) => void} deps.switchView
   * @param {() => import('./ReadingSystem.js').ReadingSystem} deps.getReadingSystem
   * @param {(message: string) => Promise<boolean>} [deps.confirm] - 确认对话框，返回是否确认
   * @param {() => void} [deps.onVocabularyChanged] - 生词本变化回调
   */
  constructor({ toast, switchView, getReadingSystem, confirm, onVocabularyChanged }) {
    this.toast = toast;
    this.switchView = switchView;
    this.getReadingSystem = getReadingSystem;
    this.confirm = confirm || ((message) => window.confirm(message));
    this.onVocabularyChanged = onVocabularyChanged || (() => {});
    this.items = [];
    this.summaries = [];
    this.activeTab = 'exercises';
    this.currentDetailId = null;

    this.listEl = document.getElementById('translationList');
    this.summaryListEl = document.getElementById('summaryList');
    this.countEl = document.getElementById('translationCount');
    this.backBtn = document.getElementById('translationBackBtn');
    this.detailTitle = document.getElementById('translationDetailTitle');
    this.detailTime = document.getElementById('translationDetailTime');
    this.detailContent = document.getElementById('translationDetailContent');
    this.aiContent = document.getElementById('aiFeedbackContent');
    this.summaryBtn = document.getElementById('aiSummaryBtn');
    this.summaryModal = document.getElementById('aiSummaryModal');
    this.summaryContent = document.getElementById('aiSummaryContent');
    this.summaryCloseBtn = document.getElementById('aiSummaryCloseBtn');
    this.summaryCopyBtn = document.getElementById('aiSummaryCopyBtn');
    this.lastSummaryText = '';
    this.tabs = Array.from(document.querySelectorAll('.module-tab[data-trans-tab]'));
  }

  init() {
    this.backBtn.addEventListener('click', () => this.switchView('translations'));
    this.summaryBtn.addEventListener('click', () => this.runSummary());
    this.summaryCloseBtn.addEventListener('click', () => this.closeSummary());
    this.summaryModal.addEventListener('click', (event) => {
      if (event.target === this.summaryModal) this.closeSummary();
    });
    this.summaryCopyBtn.addEventListener('click', () => this.copySummary());
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.summaryModal.classList.contains('open')) {
        this.closeSummary();
      }
    });

    this.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        this.activeTab = tab.dataset.transTab;
        this.tabs.forEach((item) => item.classList.toggle('active', item === tab));
        this.renderList();
      });
    });
  }

  async refresh() {
    try {
      const [translations, summaries] = await Promise.all([
        dataService.listTranslations(),
        dataService.listSummaries(),
      ]);
      this.items = translations;
      this.summaries = summaries;
      this.renderList();
    } catch (error) {
      this.toast(error.message || '加载回译记录失败', 'error');
    }
  }

  renderList() {
    if (!this.listEl) return;
    const isExercisesTab = this.activeTab === 'exercises';

    this.countEl.textContent = isExercisesTab
      ? this.items.length
        ? `共 ${this.items.length} 次练习`
        : ''
      : this.summaries.length
        ? `共 ${this.summaries.length} 次总结`
        : '';

    // AI总结按钮只在“回译练习”Tab 显示，无练习时禁用
    this.summaryBtn.classList.toggle('hidden', !isExercisesTab);
    this.summaryBtn.disabled = this.items.length === 0;
    this.summaryBtn.title =
      this.items.length === 0 ? '暂无回译记录' : 'AI 总结全部回译练习';

    this.listEl.classList.toggle('hidden', !isExercisesTab);
    this.summaryListEl.classList.toggle('hidden', isExercisesTab);

    if (isExercisesTab) {
      this.renderExerciseList();
    } else {
      this.renderSummaryList();
    }
  }

  renderExerciseList() {
    if (!this.listEl) return;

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
        if (btn.dataset.action === 'feedback') this.runAIFeedback(id, btn, { openWhenDone: true });
        if (btn.dataset.action === 'delete') this.deleteItem(id);
      });
    });
  }

  renderSummaryList() {
    if (!this.summaryListEl) return;

    if (!this.summaries.length) {
      this.summaryListEl.innerHTML = `<p class="placeholder">还没有 AI 总结。在“回译练习”Tab 点击“🤖 AI总结”生成第一份总结。</p>`;
      return;
    }

    const html = this.summaries
      .map((item) => {
        const title = item.title || `AI 总结 · ${formatDate(item.created_at)}`;
        return `
          <div class="translation-item summary-item" data-id="${item.id}">
            <div class="translation-item-main">
              <h3>🤖 ${escapeHTML(title)}</h3>
              <p>🕒 ${formatDate(item.created_at)} · 基于 ${item.exercise_count || 0} 次回译练习</p>
            </div>
            <div class="translation-item-actions">
              <button type="button" class="nav-btn small" data-action="detail" data-id="${item.id}">📄 查看详情</button>
              <button type="button" class="danger-btn small" data-action="delete" data-id="${item.id}">🗑️ 删除</button>
            </div>
          </div>`;
      })
      .join('');

    this.summaryListEl.innerHTML = html;

    this.summaryListEl.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (btn.dataset.action === 'detail') this.showSummaryDetail(id);
        if (btn.dataset.action === 'delete') this.deleteSummary(id);
      });
    });
  }

  findSummary(id) {
    return this.summaries.find((item) => item.id === id) || null;
  }

  showSummaryDetail(id) {
    const item = this.findSummary(id);
    if (!item) {
      this.toast('未找到该总结', 'error');
      return;
    }
    const cleanedSummary = stripJsonFragments(item.summary || '');
    this.lastSummaryText = cleanedSummary;
    this.summaryContent.innerHTML = this.lastSummaryText
      ? renderMarkdown(cleanedSummary)
      : '<p class="placeholder">总结内容为空</p>';
    this.summaryCopyBtn.disabled = !this.lastSummaryText;
    this.openSummary();
  }

  async deleteSummary(id) {
    const item = this.findSummary(id);
    if (!item) return;
    const confirmed = await this.confirm('确定要删除这份 AI 总结吗？删除后无法恢复。');
    if (!confirmed) return;
    try {
      await dataService.removeSummary(id);
      this.summaries = this.summaries.filter((entry) => entry.id !== id);
      this.renderList();
      this.toast('🗑️ AI 总结已删除');
    } catch (error) {
      this.toast(error.message || '删除失败', 'error');
    }
  }

  // =========================================================================
  // AI 总结（全部回译练习）
  // =========================================================================

  openSummary() {
    this.summaryModal.classList.add('open');
    this.summaryModal.setAttribute('aria-hidden', 'false');
  }

  closeSummary() {
    this.summaryModal.classList.remove('open');
    this.summaryModal.setAttribute('aria-hidden', 'true');
  }

  setSummaryLoading() {
    this.summaryContent.innerHTML = `
      <div class="summary-loading">
        <p>⏳ 正在分析最近的 ${Math.min(this.items.length, 10)} 次回译练习（共 ${this.items.length} 次），请稍候...</p>
      </div>
    `;
  }

  async runSummary() {
    if (!this.items.length) {
      this.toast('暂无回译练习可总结');
      return;
    }
    if (!hasApiKey()) {
      this.toast('请先在设置中配置API Key', 'error');
      return;
    }

    this.openSummary();
    this.setSummaryLoading();
    this.summaryCopyBtn.disabled = true;
    this.summaryBtn.disabled = true;

    try {
      let summary;
        try {
          summary = await generateSummary(this.items);
        } catch (summaryError) {
          const summaryErrorMessage = summaryError.message || '';
          // 练习较多时可能超出模型上下文/请求大小，自动降级为最近 5 条再试一次
          if (
            this.items.length > 5 &&
            /(context|token|too large|请求过大|超长|maximum)/i.test(summaryErrorMessage)
          ) {
            summary = await generateSummary(this.items.slice(0, 5), { maxExercises: 5 });
          } else {
            throw summaryError;
          }
        }
        const cleanedSummary = stripJsonFragments(summary);
      this.lastSummaryText = cleanedSummary;
      this.summaryContent.innerHTML = renderMarkdown(cleanedSummary);
      this.summaryCopyBtn.disabled = false;

      // 保存为可回看的用户数据条目
      try {
        const saved = await dataService.addSummary({
          summary: cleanedSummary,
          exercise_count: Math.min(this.items.length, 10),
        });
        this.summaries = [saved, ...this.summaries];
        this.renderList();
        this.toast('✅ 总结已保存，可在“AI 总结”Tab 中查看');
      } catch (saveError) {
        this.toast(`总结已生成，但保存失败：${saveError.message}`, 'error');
      }
    } catch (error) {
      this.lastSummaryText = '';
      this.summaryContent.innerHTML = `
        <div class="summary-error">
          <p>❌ ${escapeHTML(error.message || 'AI 总结失败')}</p>
        </div>
      `;
      this.summaryCopyBtn.disabled = true;
    } finally {
      this.summaryBtn.disabled = this.items.length === 0;
    }
  }

  async copySummary() {
    if (!this.lastSummaryText) return;
    try {
      await navigator.clipboard.writeText(this.lastSummaryText);
      this.toast('✅ 总结已复制到剪贴板');
    } catch (error) {
      this.toast('复制失败，请手动选择文本复制', 'error');
    }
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
    const filled = sentences.filter(
      (sentence) => sentence.userEnglish && String(sentence.userEnglish).trim()
    );
    if (!filled.length) {
      this.toast('请至少填写一句回译内容', 'error');
      return null;
    }
    try {
      const record = await dataService.addTranslation({
        lesson_id: lessonMeta.lessonId,
        lesson_title: lessonMeta.lessonTitle,
        user_translations: filled,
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

    const detailSentences = Array.isArray(item.user_translations) ? item.user_translations : [];
    this.detailContent.innerHTML = detailSentences.length
      ? detailSentences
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
    // 兼容旧记录：剔除内嵌的 JSON 代码块 / spelling_errors 对象
    const cleaned = stripJsonFragments(text);
      
      ;

    const blocks = cleaned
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

  async runAIFeedback(id, btn, options = {}) {
    const { onProgress, openWhenDone = false } = options;
    const item = this.findItem(id);
    if (!item) {
      this.toast('未找到该记录', 'error');
      return;
    }

    if (!hasApiKey()) {
      this.toast('请先在设置中配置API Key', 'error');
      this.onNeedApiKey?.();
      return;
    }

    const originalText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 批改中...';
    }

    try {
      const rawSentences = Array.isArray(item.user_translations) ? item.user_translations : [];
        const sentences = rawSentences.filter((s) => s.userEnglish && String(s.userEnglish).trim());
        if (!sentences.length) {
          this.toast('该条回译记录没有可批改的句子', 'error');
          return;
        }
        const toOriginalIndex = (sentence, fallback) =>
          Number.isFinite(Number(sentence?.sentenceIndex))
            ? Number(sentence.sentenceIndex) + 1
            : fallback;
      // 分块批改：避免长课文单次生成超过托管函数时限（如 Cloudflare 免费额度 30 秒）
      const CHUNK_SIZE = 4;
      const results = [];
      if (sentences.length > CHUNK_SIZE) {
        const chunks = [];
        for (let i = 0; i < sentences.length; i += CHUNK_SIZE) {
          chunks.push(sentences.slice(i, i + CHUNK_SIZE));
        }
        let finished = 0;
        onProgress?.({ done: 0, total: chunks.length });
        const settled = await Promise.all(
          chunks.map(async (chunk, chunkIndex) => {
            const base = chunkIndex * CHUNK_SIZE;
            try {
              const value = await generateCorrection({
                chinese: chunk.map((s) => s.chinese),
                userEnglish: chunk.map((s) => s.userEnglish),
                standardEnglish: chunk.map((s) => s.standardEnglish),
                indices: chunk.map((s, j) => toOriginalIndex(s, base + j + 1)),
              });
              finished += 1;
              onProgress?.({ done: finished, total: chunks.length });
              return { status: 'fulfilled', value };
            } catch (reason) {
              finished += 1;
              onProgress?.({ done: finished, total: chunks.length });
              return { status: 'rejected', reason };
            }
          })
        );
        for (const result of settled) {
          if (result.status === 'fulfilled') results.push(result.value);
          else throw result.reason;
        }
      } else {
        onProgress?.({ done: 0, total: 1 });
        results.push(
          await generateCorrection({
            chinese: sentences.map((s) => s.chinese),
            userEnglish: sentences.map((s) => s.userEnglish),
            standardEnglish: sentences.map((s) => s.standardEnglish),
            indices: sentences.map((s, i) => toOriginalIndex(s, i + 1)),
          })
        );
        onProgress?.({ done: 1, total: 1 });
      }

      const merged = mergeCorrectionChunks(results);
      const result = merged.text;

      const feedback = { processedAt: new Date().toISOString(), result };
      const updated = await dataService.updateTranslation(id, { ai_feedback: feedback });
      const index = this.items.findIndex((entry) => entry.id === id);
      if (index !== -1) this.items[index] = updated;

      this.toast('✅ AI 批改完成');

      // 提取拼写错误，自动加入生词本（focus=spelling，测验固定考拼写）
      const spellingErrors = merged.spellingErrors;
      let added = 0;
      let skipped = 0;
      for (const error of spellingErrors) {
        try {
          let meaning = await lookupLocalMeaning(error.correct);
            if (!meaning) {
              try {
                const looked = await lookupWord(error.correct);
                meaning = looked?.meaning || '';
              } catch (lookupError) {
                // 保持无释义状态，由下方跳过逻辑处理
              }
            }
            if (!meaning) {
              skipped += 1;
              continue;
            }
          const context = buildSpellingContext(item, error);
          await dataService.addVocabulary({
            word: error.correct,
            meaning,
            source_lesson: item.lesson_id || '',
            focus: 'spelling',
            context_sentence: context.sentence,
            context_translation: context.translation,
          });
          added += 1;
        } catch (err) {
          skipped += 1;
        }
      }
      if (spellingErrors.length) {
        this.onVocabularyChanged();
        this.toast(
          added
            ? `✍️ 已从批错中提取 ${added} 个拼写生词${skipped ? `，跳过 ${skipped} 个重复` : ''}`
            : `✍️ 拼写生词已在生词本中（${skipped} 个），无需重复添加`
        );
      }

      this.renderList();
      if (openWhenDone) {
        this.showDetail(updated.id || id);
        this.renderAIFeedback(feedback);
      } else if (this.currentDetailId === id) {
        this.renderAIFeedback(feedback);
      }
    } catch (error) {
      const message = error.message || 'AI 批改失败';
      this.lastAIFeedbackError = message;
      if (this.currentDetailId === id) {
        this.renderAIFeedbackError(message);
      }
      this.toast(message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = originalText || '🤖 AI批错';
      }
    }
  }

  /** 批改失败时在详情页右侧栏常驻显示完整错误信息 */
  renderAIFeedbackError(message) {
    this.aiContent.innerHTML = `
      <div class="feedback-error">
        <p>❌ AI 批改失败：</p>
        <pre>${escapeHTML(message)}</pre>
        <p class="feedback-error-hint">
          请复制上面的完整信息发给开发者；也可先在设置中点击“🔌 测试连接”确认 Key / 模型可用。
        </p>
      </div>
    `;
  }
}

/**
 * 将 AI 返回的轻量 Markdown 文本渲染为 HTML（仅支持标题/列表/加粗/段落）
 */
function renderMarkdown(text) {
  const lines = String(text || '').split('\n');
  let html = '';
  let listType = null;

  const closeList = () => {
    if (listType) {
      html += `</${listType}>`;
      listType = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    const heading = line.match(/^#{2,4}\s+(.+)$/);
    if (heading) {
      closeList();
      html += `<h4>${inlineMarkdown(heading[1])}</h4>`;
      continue;
    }

    const bullet = line.match(/^[-*•]\s+(.+)$/);
    if (bullet) {
      if (listType !== 'ul') {
        closeList();
        html += '<ul>';
        listType = 'ul';
      }
      html += `<li>${inlineMarkdown(bullet[1])}</li>`;
      continue;
    }

    const numbered = line.match(/^\d+[.、)]\s+(.+)$/);
    if (numbered) {
      if (listType !== 'ol') {
        closeList();
        html += '<ol>';
        listType = 'ol';
      }
      html += `<li>${inlineMarkdown(numbered[1])}</li>`;
      continue;
    }

    closeList();
    html += `<p>${inlineMarkdown(line)}</p>`;
  }
  closeList();
  return html;
}

function inlineMarkdown(text) {
  return escapeHTML(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}
