/**
 * 单词发音模块
 * - 优先播放有道词典语音（高质量 TTS 音频，即查即播）
 * - 失败时回退到浏览器内置语音合成（speechSynthesis，离线可用）
 * - 提供 createSpeakerButton() 生成统一的“小喇叭”按钮
 *
 * @module pronunciation
 */

const SPEAKER_ICON = `
  <svg class="speaker-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 9.5v5h3.2L12 19V5L7.2 9.5H4z" fill="currentColor" stroke="none"/>
    <path class="speaker-wave wave-1" d="M15.5 8.8a4.6 4.6 0 0 1 0 6.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path class="speaker-wave wave-2" d="M18 6.2a8 8 0 0 1 0 11.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

let currentAudio = null;
let currentButton = null;
let stopRequested = false;

function normalizeWord(word) {
  return String(word || '')
    .trim()
    .replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, '')
    .toLowerCase();
}

function clearPlayingState() {
  if (currentAudio) {
    const audio = currentAudio;
    currentAudio = null;
    try {
      // 手动派发 ended，让等待中的播放 Promise 尽快结束
      audio.dispatchEvent(new Event('ended'));
      audio.pause();
      audio.currentTime = 0;
    } catch {}
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (currentButton) {
    currentButton.classList.remove('playing');
    currentButton = null;
  }
}

/** 播放在线词典音频（有道 dictvoice，美音） */
function playWithOnlineAudio(word) {
  return new Promise((resolve, reject) => {
    const audio = new Audio(
      `https://dict.youdao.com/dictvoice?type=0&audio=${encodeURIComponent(word)}`
    );
    currentAudio = audio;

    const cleanup = () => {
      audio.removeEventListener('canplaythrough', onReady);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('ended', onEnded);
    };
    const onReady = () => audio.play().catch(onError);
    const onError = () => {
      cleanup();
      if (currentAudio === audio) currentAudio = null;
      reject(new Error('online audio failed'));
    };
    const onEnded = () => {
      cleanup();
      if (currentAudio === audio) currentAudio = null;
      resolve(true);
    };

    audio.addEventListener('canplaythrough', onReady, { once: true });
    audio.addEventListener('error', onError, { once: true });
    audio.addEventListener('ended', onEnded, { once: true });

    // 8 秒仍未成功则放弃，走 TTS 兜底
    const timer = setTimeout(() => {
      if (currentAudio === audio && audio.paused) onError();
      clearTimeout(timer);
    }, 8000);
    audio.addEventListener('playing', () => clearTimeout(timer), { once: true });

    audio.load();
  });
}

/** 浏览器语音合成兜底（离线可用） */
function playWithSpeechSynthesis(word) {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('speechSynthesis unavailable'));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = 'en-US';
    utterance.rate = 0.92;

    const voices = window.speechSynthesis.getVoices();
    const voice =
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => String(v.lang || '').startsWith('en'));
    if (voice) utterance.voice = voice;

    let settled = false;
    const settle = (ok) => {
      if (settled) return;
      settled = true;
      ok ? resolve(true) : reject(new Error('tts failed'));
    };
    utterance.onend = () => settle(true);
    utterance.onerror = () => settle(false);
    window.speechSynthesis.speak(utterance);
  });
}

/**
 * 播放单词读音（在线音频优先，TTS 兜底）
 * @param {string} word
 * @returns {Promise<boolean>} 是否成功播放
 */
export async function speakWord(word) {
  const normalized = normalizeWord(word);
  if (!normalized) return false;

  clearPlayingState();
  stopRequested = false;

  try {
    await playWithOnlineAudio(normalized);
    return true;
  } catch {
    if (stopRequested) return false;
    try {
      await playWithSpeechSynthesis(normalized);
      return true;
    } catch {
      return false;
    }
  }
}

/** 停止当前播放并复位按钮状态 */
export function stopSpeaking() {
  stopRequested = true;
  clearPlayingState();
}

/**
 * 创建统一的“小喇叭”发音按钮
 * @param {string} word 目标单词
 * @param {Object} [options]
 * @param {string} [options.title] 悬停提示文案
 * @param {string} [options.className] 追加的 class
 * @returns {HTMLButtonElement}
 */
export function createSpeakerButton(word, options = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `speaker-btn${options.className ? ` ${options.className}` : ''}`;
  button.title = options.title || `播放 “${word}” 的读音`;
  button.setAttribute('aria-label', button.title);
  button.innerHTML = SPEAKER_ICON;

  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    event.preventDefault();

    // 正在播放时再次点击 → 停止
    if (button.classList.contains('playing')) {
      stopSpeaking();
      return;
    }

    clearPlayingState();
    currentButton = button;
    button.classList.add('playing');
    const ok = await speakWord(word);
    if (!ok) {
      button.classList.add('failed');
      setTimeout(() => button.classList.remove('failed'), 1600);
    }
    button.classList.remove('playing');
    if (currentButton === button) currentButton = null;
  });

  return button;
}
