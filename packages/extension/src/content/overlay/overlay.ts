/** Overlay tooltip for word translation */

import type { TranslationResult, DictionaryDefinition, ExtensionSettings } from '../../shared/types';
import { createShadowWidget } from './shadow-host';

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
  aiExplanation?: string;
  aiLoading?: boolean;
  aiError?: string;
}

type OverlayCallback = (action: 'save' | 'copy' | 'explain' | 'close', word: string) => void;

export class TranslationOverlay {
  private host: HTMLElement;
  private shadow: ShadowRoot;
  private container: HTMLDivElement;
  private tooltip: HTMLDivElement;
  private arrow: HTMLDivElement;
  private currentWord: string = '';
  private onAction?: OverlayCallback;
  private onHoverChange?: (hovering: boolean) => void;
  private isHovering = false;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;
  private settings: ExtensionSettings;

  constructor(settings: ExtensionSettings) {
    this.settings = settings;
    const widget = createShadowWidget('esl-overlay-host');
    this.host = widget.host;
    this.shadow = widget.shadow;
    this.host.style.setProperty('display', 'block', 'important');
    this.host.style.setProperty('position', 'fixed', 'important');
    this.host.style.setProperty('left', '0', 'important');
    this.host.style.setProperty('top', '0', 'important');
    this.host.style.setProperty('width', '0', 'important');
    this.host.style.setProperty('height', '0', 'important');
    this.container = this.createContainer();
    this.tooltip = this.createTooltip();
    this.arrow = this.createArrow();
    this.container.appendChild(this.arrow);
    this.container.appendChild(this.tooltip);
    this.shadow.appendChild(this.container);
    this.ensureMounted();
  }

  private createContainer(): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'esl-overlay';
    div.setAttribute('data-position', 'bottom');
    div.style.left = '0';
    div.style.top = '0';

    const setHovering = (hovering: boolean) => {
      if (hovering === this.isHovering) return;
      this.isHovering = hovering;
      this.onHoverChange?.(hovering);
    };

    div.addEventListener('mouseenter', () => {
      if (div.classList.contains('visible')) {
        setHovering(true);
      }
    });
    div.addEventListener('mousemove', () => {
      if (!this.isHovering && div.classList.contains('visible')) {
        setHovering(true);
      }
    });
    div.addEventListener('mouseleave', () => {
      setHovering(false);
    });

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

  setHoverCallback(callback: (hovering: boolean) => void): void {
    this.onHoverChange = callback;
  }

  isHovered(): boolean {
    return this.isHovering;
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
    this.isHovering = false;
  }

  private clearHideTimeout(): void {
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
  }

  private render(data: WordTranslationData): void {
    const {
      word,
      translation,
      definitions,
      contextSentence,
      isSaved,
      aiExplanation,
      aiLoading,
      aiError,
    } = data;
    const theme = this.settings.ui.theme;
    const hasOpenRouter = Boolean(this.settings.apiKeys?.openrouter?.trim());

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

    let aiHtml = '';
    if (aiExplanation) {
      aiHtml = `
        <div class="esl-tooltip__ai-box">
          <div class="esl-tooltip__ai-header">✨ Сленг и контекст</div>
          <div class="esl-tooltip__ai-text">${this.escapeHtml(aiExplanation).replace(/\n/g, '<br>')}</div>
        </div>
      `;
    } else if (aiError) {
      aiHtml = `
        <div class="esl-tooltip__ai-error">${this.escapeHtml(aiError)}</div>
      `;
    }

    this.tooltip.innerHTML = `
      <div class="esl-tooltip__header">
        <span class="esl-tooltip__word">${this.escapeHtml(word)}</span>
        ${translation.sourceLang !== translation.targetLang ? `
          <span class="esl-tooltip__phonetic">${translation.sourceLang} → ${translation.targetLang}</span>
        ` : ''}
      </div>
      <div class="esl-tooltip__translation">${this.escapeHtml(translation.translatedText)}</div>
      ${definitionsHtml}
      ${contextHtml}
      ${aiHtml}
      <div class="esl-tooltip__actions">
        <button class="esl-btn esl-btn--primary esl-action-save" ${isSaved ? 'disabled' : ''}>
          ${isSaved ? '✓ В словаре' : '+ В словарь'}
        </button>
        ${hasOpenRouter && !aiExplanation ? `
          <button class="esl-btn esl-btn--ai esl-action-ai" ${aiLoading ? 'disabled' : ''}>
            ${aiLoading ? '✨ Думаю...' : '✨ Сленг'}
          </button>
        ` : ''}
        <button class="esl-btn esl-btn--secondary esl-action-copy">Копировать</button>
      </div>
    `;

    // Attach event listeners
    this.tooltip.querySelector('.esl-action-save')?.addEventListener('click', () => {
      if (!isSaved && this.onAction) {
        this.onAction('save', word);
      }
    });

    this.tooltip.querySelector('.esl-action-ai')?.addEventListener('click', () => {
      if (!aiLoading && this.onAction) {
        this.onAction('explain', word);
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

    // Determine best position, flipping to bottom if there isn't enough room above
    let finalPosition = preferredPosition;
    if (preferredPosition === 'auto') {
      const spaceBelow = viewportHeight - y;
      const spaceAbove = y;
      finalPosition = spaceBelow > spaceAbove && spaceBelow > tooltipRect.height + 20 ? 'bottom' : 'top';
    } else if (finalPosition === 'top' && y - tooltipRect.height - 16 < 8 && viewportHeight - y > y) {
      finalPosition = 'bottom';
    }

    this.container.setAttribute('data-position', finalPosition);

    // Position container
    let left = x;
    let top = y;

    if (finalPosition === 'top') {
      top = y - tooltipRect.height - 16;
    } else {
      top = y + 20;
    }

    const maxTop = Math.max(8, viewportHeight - tooltipRect.height - 8);
    top = Math.max(8, Math.min(maxTop, top));

    // Horizontal centering with viewport bounds
    left = x - tooltipRect.width / 2;
    const minLeft = 8;
    const maxLeft = Math.max(minLeft, viewportWidth - tooltipRect.width - 8);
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

  isVisible(): boolean {
    return this.container.classList.contains('visible');
  }

  containsElement(target: Node | null): boolean {
    return !!target && (target === this.host || this.host.contains(target) || this.shadow.contains(target));
  }

  private ensureMounted(): void {
    const parent = document.fullscreenElement || document.body;
    if (parent && this.host.parentElement !== parent) {
      parent.appendChild(this.host);
    }
  }

  destroy(): void {
    this.clearHideTimeout();
    this.host.remove();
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

  /** Attach click (and optional hover) handlers to word elements in a container */
  attachToContainer(
    container: Element,
    onWordClick: (word: string, element: Element, event: MouseEvent) => void,
    trigger: 'click' | 'hover' | 'double-click' = 'click'
  ): void {
    const wordElements = container.querySelectorAll('.esl-subtitle-word');
    let hoverTimer: ReturnType<typeof setTimeout> | null = null;

    for (const el of wordElements) {
      el.addEventListener('click', (e) => {
        if (hoverTimer) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        e.stopPropagation();
        const word = el.getAttribute('data-word');
        if (word) {
          onWordClick(word, el, e as MouseEvent);
        }
      });

      if (trigger === 'hover') {
        el.addEventListener('mouseenter', (e) => {
          if (hoverTimer) clearTimeout(hoverTimer);
          const word = el.getAttribute('data-word');
          if (!word) return;
          hoverTimer = setTimeout(() => {
            hoverTimer = null;
            onWordClick(word, el, e as MouseEvent);
          }, 280);
        });

        el.addEventListener('mouseleave', () => {
          if (hoverTimer) {
            clearTimeout(hoverTimer);
            hoverTimer = null;
          }
        });
      }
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