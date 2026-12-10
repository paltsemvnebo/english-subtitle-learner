/** Overlay tooltip for word translation */

import type { TranslationResult, DictionaryDefinition, ExtensionSettings } from '../../shared/types';

// Inject styles once
let stylesInjected = false;

function injectStyles(): void {
  if (stylesInjected) return;
  try {
    // In development, we'll inject via CSS import; in production, inline
    if (typeof document !== 'undefined') {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = chrome.runtime.getURL('src/content/overlay/styles.css');
      document.head.appendChild(link);
      stylesInjected = true;
    }
  } catch {
    // Fallback: inline styles
  }
}

export interface OverlayPosition {
  x: number;
  y: number;
  preferredPosition: 'top' | 'bottom' | 'auto';
}

export interface WordTranslationData {
  word: string;
  translation: TranslationResult;
  definitions?: DictionaryDefinition[];
  contextSentence?: string;
  isSaved?: boolean;
}

type OverlayCallback = (action: 'save' | 'copy' | 'close', word: string) => void;

export class TranslationOverlay {
  private container: HTMLDivElement;
  private tooltip: HTMLDivElement;
  private arrow: HTMLDivElement;
  private currentWord: string = '';
  private onAction?: OverlayCallback;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;
  private settings: ExtensionSettings;

  constructor(settings: ExtensionSettings) {
    this.settings = settings;
    this.container = this.createContainer();
    this.tooltip = this.createTooltip();
    this.arrow = this.createArrow();
    this.container.appendChild(this.arrow);
    this.container.appendChild(this.tooltip);
    injectStyles();
  }

  private createContainer(): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'esl-overlay';
    div.setAttribute('data-position', 'bottom');
    div.style.left = '0';
    div.style.top = '0';
    document.body.appendChild(div);
    return div;
  }

  private createTooltip(): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'esl-tooltip';
    return div;
  }

  private createArrow(): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'esl-tooltip__arrow';
    return div;
  }

  setActionCallback(callback: OverlayCallback): void {
    this.onAction = callback;
  }

  updateSettings(settings: ExtensionSettings): void {
    this.settings = settings;
    this.tooltip.classList.toggle('light', settings.ui.theme === 'light' ||
      (settings.ui.theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches));
  }

  show(data: WordTranslationData, position: OverlayPosition): void {
    this.ensureMounted();
    this.currentWord = data.word;
    this.render(data);
    this.positionAt(position);
    this.container.classList.add('visible');
    this.clearHideTimeout();
  }

  hide(): void {
    this.container.classList.remove('visible');
    this.currentWord = '';
  }

  private clearHideTimeout(): void {
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
  }

  private render(data: WordTranslationData): void {
    const { word, translation, definitions, contextSentence, isSaved } = data;
    const theme = this.settings.ui.theme;

    this.tooltip.classList.toggle('light', theme === 'light' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches));

    let definitionsHtml = '';
    if (definitions && definitions.length > 0) {
      definitionsHtml = `
        <div class="esl-tooltip__definitions">
          ${definitions.slice(0, 3).map(def => `
            <div class="esl-tooltip__definition">
              ${def.partOfSpeech ? `<span class="esl-tooltip__pos">${def.partOfSpeech}</span>` : ''}
              <span class="esl-tooltip__def-text">${this.escapeHtml(def.definition)}</span>
            </div>
            ${def.examples && def.examples.length > 0 ? `
              <div class="esl-tooltip__examples">
                ${def.examples.slice(0, 2).map(ex => `
                  <div class="esl-tooltip__example">${this.escapeHtml(typeof ex === 'string' ? ex : ex.source || ex.target || '')}</div>
                `).join('')}
              </div>
            ` : ''}
          `).join('')}
        </div>
      `;
    }

    let contextHtml = '';
    if (contextSentence) {
      // Highlight the word in context
      const highlighted = this.highlightWordInContext(contextSentence, word);
      contextHtml = `
        <div class="esl-tooltip__context">
          <span class="esl-tooltip__context-text">${highlighted}</span>
        </div>
      `;
    }

    this.tooltip.innerHTML = `
      <div class="esl-tooltip__header">
        <span class="esl-tooltip__word">${this.escapeHtml(word)}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="esl-action-speak" title="Произнести (en-US)" style="border:none;background:rgba(148,163,184,0.16);color:#e2e8f0;border-radius:6px;padding:3px 7px;cursor:pointer;font-size:13px;line-height:1;">🔊</button>
          ${translation.sourceLang !== translation.targetLang ? `
            <span class="esl-tooltip__phonetic">${translation.sourceLang} → ${translation.targetLang}</span>
          ` : ''}
        </div>
      </div>
      <div class="esl-tooltip__translation">${this.escapeHtml(translation.translatedText)}</div>
      ${definitionsHtml}
      ${contextHtml}
      <div class="esl-tooltip__actions">
        <button class="esl-btn esl-btn--primary esl-action-save" ${isSaved ? 'disabled' : ''}>
          ${isSaved ? '✓ В словаре' : '+ Добавить в словарь'}
        </button>
        <button class="esl-btn esl-btn--secondary esl-action-copy">Копировать</button>
      </div>
    `;

    // Attach event listeners
    this.tooltip.querySelector('.esl-action-speak')?.addEventListener('click', (e) => {
      e.stopPropagation();
      try {
        const youdaoUrl = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.slice(0, 200))}&type=2`;
        const audio = new Audio(youdaoUrl);
        audio.onerror = () => {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(word);
          utter.lang = 'en-US';
          window.speechSynthesis.speak(utter);
        };
        audio.play().catch(() => {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(word);
          utter.lang = 'en-US';
          window.speechSynthesis.speak(utter);
        });
      } catch {}
    });

    this.tooltip.querySelector('.esl-action-save')?.addEventListener('click', () => {
      if (!isSaved && this.onAction) {
        this.onAction('save', word);
      }
    });

    this.tooltip.querySelector('.esl-action-copy')?.addEventListener('click', () => {
      if (this.onAction) {
        this.onAction('copy', word);
      }
    });
  }

  showLoading(position: OverlayPosition): void {
    this.ensureMounted();
    this.positionAt(position);
    this.tooltip.innerHTML = `
      <div class="esl-tooltip__loading">
        <div class="esl-spinner"></div>
        <span>Перевожу...</span>
      </div>
    `;
    this.container.classList.add('visible');
    this.clearHideTimeout();
  }

  private positionAt(position: OverlayPosition): void {
    const { x, y, preferredPosition } = position;
    const tooltipRect = this.tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Determine best position
    let finalPosition = preferredPosition;
    if (preferredPosition === 'auto') {
      const spaceBelow = viewportHeight - y;
      const spaceAbove = y;
      finalPosition = spaceBelow > spaceAbove && spaceBelow > tooltipRect.height + 20 ? 'top' : 'bottom';
    }

    this.container.setAttribute('data-position', finalPosition);

    // Position container
    let left = x;
    let top = y;

    if (finalPosition === 'top') {
      top = y - tooltipRect.height - 16;
    } else {
      top = y + 16;
    }

    // Horizontal centering with viewport bounds
    left = x - tooltipRect.width / 2;
    const minLeft = 8;
    const maxLeft = viewportWidth - tooltipRect.width - 8;
    left = Math.max(minLeft, Math.min(maxLeft, left));

    this.container.style.left = `${left}px`;
    this.container.style.top = `${top}px`;

    // Adjust arrow position
    const arrowOffset = x - left - 6; // 6 = half arrow width
    this.arrow.style.left = `${Math.max(8, Math.min(tooltipRect.width - 20, arrowOffset))}px`;
  }

  private highlightWordInContext(context: string, word: string): string {
    // Simple case-insensitive highlight
    const regex = new RegExp(`(\\b${this.escapeRegExp(word)}\\b)`, 'gi');
    return this.escapeHtml(context).replace(regex, '<span class="esl-tooltip__context-highlight">$1</span>');
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  private escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private ensureMounted(): void {
    const host = document.fullscreenElement || document.body;
    if (host && this.container.parentElement !== host) {
      host.appendChild(this.container);
    }
  }

  destroy(): void {
    this.clearHideTimeout();
    this.container.remove();
  }
}

/** Subtitle word highlighter - wraps words in subtitle elements */
export class SubtitleHighlighter {
  private highlightedElements: Map<Element, Set<string>> = new Map();

  /** Process subtitle text and return HTML with word spans */
  processSubtitleText(text: string): string {
    // Keep apostrophes inside contractions (I'm, don't, it's) as a single word
    const words = text.split(/(\s+|[.,!?;:()\[\]{}""«»—–-])/).filter(w => w.length > 0);

    return words.map(word => {
      // Check if it's a word (not just punctuation/whitespace)
      if (/^[\p{L}\p{N}'’-]+$/u.test(word)) {
        return `<span class="esl-subtitle-word" data-word="${this.escapeAttr(word)}">${this.escapeHtml(word)}</span>`;
      }
      return this.escapeHtml(word);
    }).join('');
  }

  /** Attach click handlers to word elements in a container */
  attachToContainer(container: Element, onWordClick: (word: string, element: Element, event: MouseEvent) => void): void {
    const wordElements = container.querySelectorAll('.esl-subtitle-word');

    for (const el of wordElements) {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const word = el.getAttribute('data-word');
        if (word) {
          onWordClick(word, el, e as MouseEvent);
        }
      });

      // Also support hover trigger
      el.addEventListener('mouseenter', (e) => {
        // Could trigger on hover if settings say so
      });
    }
  }

  /** Mark a word as saved */
  markSaved(container: Element, word: string): void {
    const elements = container.querySelectorAll(`.esl-subtitle-word[data-word="${this.escapeAttr(word)}"]`);
    for (const el of elements) {
      el.classList.add('saved');
    }
  }

  /** Remove saved mark */
  markUnsaved(container: Element, word: string): void {
    const elements = container.querySelectorAll(`.esl-subtitle-word[data-word="${this.escapeAttr(word)}"]`);
    for (const el of elements) {
      el.classList.remove('saved');
    }
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  private escapeAttr(text: string): string {
    return text.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
}

// Singleton instances
let overlayInstance: TranslationOverlay | null = null;
let highlighterInstance: SubtitleHighlighter | null = null;

export function getOverlay(settings: ExtensionSettings): TranslationOverlay {
  if (!overlayInstance) {
    overlayInstance = new TranslationOverlay(settings);
  } else {
    overlayInstance.updateSettings(settings);
  }
  return overlayInstance;
}

export function getHighlighter(): SubtitleHighlighter {
  if (!highlighterInstance) {
    highlighterInstance = new SubtitleHighlighter();
  }
  return highlighterInstance;
}

export function destroyOverlay(): void {
  if (overlayInstance) {
    overlayInstance.destroy();
    overlayInstance = null;
  }
}