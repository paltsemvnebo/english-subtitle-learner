/** Interactive dual-language subtitle bar rendered over the video player */

import type { SubtitleCue } from '../../shared/types';
import { getHighlighter } from './overlay';

export type SubtitleDisplayMode = 'dual' | 'en' | 'ru';

export interface SubtitleBarOptions {
  onWordClick: (word: string, cue: SubtitleCue, element: Element, event: MouseEvent) => void;
  onPhraseSelect?: (phrase: string, cue: SubtitleCue, rect: DOMRect) => void;
  onHoverChange?: (hovering: boolean) => void;
  onModeChange?: (mode: SubtitleDisplayMode) => void;
  onNavigateCue?: (direction: -1 | 1) => void;
}

export class SubtitleBar {
  private bar: HTMLDivElement;
  private contentEl: HTMLDivElement;
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private controls: HTMLDivElement;
  private pill: HTMLDivElement;
  private modeBtn: HTMLButtonElement;
  private video: HTMLVideoElement | null = null;
  private currentEnCue: SubtitleCue | null = null;
  private currentRuText: string | null = null;
  private mode: SubtitleDisplayMode = 'dual';
  private enabled = true;
  private hasSubtitles = false;
  private savedWords = new Set<string>();
  private onWordClick: SubtitleBarOptions['onWordClick'];
  private onPhraseSelect?: SubtitleBarOptions['onPhraseSelect'];
  private onHoverChange?: SubtitleBarOptions['onHoverChange'];
  private onModeChange?: SubtitleBarOptions['onModeChange'];
  private onNavigateCue?: SubtitleBarOptions['onNavigateCue'];
  private justSelectedPhrase = false;
  private hoverLeaveTimer: ReturnType<typeof setTimeout> | null = null;
  private boundHandleFullscreen: () => void;

  constructor(options: SubtitleBarOptions) {
    this.onWordClick = options.onWordClick;
    this.onPhraseSelect = options.onPhraseSelect;
    this.onHoverChange = options.onHoverChange;
    this.onModeChange = options.onModeChange;
    this.onNavigateCue = options.onNavigateCue;

    this.bar = document.createElement('div');
    this.bar.className = 'esl-subtitle-bar hidden';
    this.bar.addEventListener('mouseup', (e) => this.handleMouseUp(e));
    this.bar.addEventListener('mouseenter', () => {
      if (this.hoverLeaveTimer) {
        clearTimeout(this.hoverLeaveTimer);
        this.hoverLeaveTimer = null;
      }
      this.onHoverChange?.(true);
    });
    this.bar.addEventListener('mouseleave', () => {
      this.hoverLeaveTimer = setTimeout(() => {
        this.hoverLeaveTimer = null;
        this.onHoverChange?.(false);
      }, 100);
    });

    this.prevBtn = document.createElement('button');
    this.prevBtn.type = 'button';
    this.prevBtn.className = 'esl-nav-btn esl-nav-btn--prev';
    this.prevBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
    this.prevBtn.title = 'Предыдущий субтитр (←)';
    this.prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onNavigateCue?.(-1);
    });

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'esl-subtitle-content';

    this.nextBtn = document.createElement('button');
    this.nextBtn.type = 'button';
    this.nextBtn.className = 'esl-nav-btn esl-nav-btn--next';
    this.nextBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
    this.nextBtn.title = 'Следующий субтитр (→)';
    this.nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onNavigateCue?.(1);
    });

    this.bar.appendChild(this.prevBtn);
    this.bar.appendChild(this.contentEl);
    this.bar.appendChild(this.nextBtn);

    this.controls = document.createElement('div');
    this.controls.className = 'esl-controls-top-right';

    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'esl-mode-pill';
    this.modeBtn.title = 'Переключить режим субтитров: EN+RU / EN / RU';
    this.modeBtn.textContent = 'EN+RU';
    this.modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const order: SubtitleDisplayMode[] = ['dual', 'en', 'ru'];
      const next = order[(order.indexOf(this.mode) + 1) % order.length];
      this.setMode(next);
      this.onModeChange?.(next);
    });

    this.pill = document.createElement('div');
    this.pill.className = 'esl-status-pill';
    this.pill.textContent = 'ESL: поиск субтитров...';
    this.pill.title = 'English Subtitle Learner — нажмите, чтобы вкл/выкл субтитры';
    this.pill.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setEnabled(!this.enabled);
    });

    this.controls.appendChild(this.modeBtn);
    this.controls.appendChild(this.pill);

    this.boundHandleFullscreen = () => this.mountToTarget();
    document.addEventListener('fullscreenchange', this.boundHandleFullscreen);
  }

  attachToVideo(video: HTMLVideoElement): void {
    this.video = video;
    this.setPaused(video.paused);
    this.mountToTarget();
  }

  setPaused(paused: boolean): void {
    this.bar.classList.toggle('esl-paused', paused);
  }

  setMode(mode: SubtitleDisplayMode): void {
    this.mode = mode;
    this.modeBtn.textContent = mode === 'dual' ? 'EN+RU' : mode === 'en' ? 'EN' : 'RU';
    this.renderCurrent();
  }

  getMode(): SubtitleDisplayMode {
    return this.mode;
  }

  setStatusText(text: string, active: boolean): void {
    this.hasSubtitles = active;
    this.pill.classList.toggle('active', active);
    this.pill.textContent = this.enabled ? text : 'ESL: скрыто (нажмите)';
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.bar.classList.add('hidden');
      this.pill.textContent = 'ESL: скрыто (нажмите)';
    } else {
      this.pill.textContent = this.hasSubtitles ? 'ESL: субтитры активны' : 'ESL: включите CC';
      this.renderCurrent();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setSavedWords(words: string[]): void {
    this.savedWords = new Set(words.map((w) => w.toLowerCase()));
    if (this.enabled) {
      this.renderCurrent();
    }
  }

  markWordSaved(word: string): void {
    this.savedWords.add(word.toLowerCase());
    getHighlighter().markSaved(this.bar, word);
  }

  updateCue(cue: SubtitleCue | null, ruText: string | null = null): void {
    const nextEnText = cue?.text?.trim() || '';
    const nextRuText = ruText?.trim() || null;

    if (
      this.currentEnCue?.text === cue?.text &&
      this.currentEnCue?.startTime === cue?.startTime &&
      this.currentRuText === nextRuText
    ) {
      return;
    }

    this.currentEnCue = nextEnText ? cue : null;
    this.currentRuText = nextRuText;
    this.renderCurrent();
  }

  containsElement(target: Node | null): boolean {
    return !!target && (this.bar.contains(target) || this.controls.contains(target));
  }

  private renderCurrent(): void {
    if (!this.enabled) {
      this.bar.classList.add('hidden');
      return;
    }

    const showEn = (this.mode === 'dual' || this.mode === 'en') && !!this.currentEnCue;
    const showRu = (this.mode === 'dual' || this.mode === 'ru') && !!this.currentRuText;

    if (!showEn && !showRu) {
      this.bar.classList.add('hidden');
      this.contentEl.innerHTML = '';
      return;
    }

    this.mountToTarget();
    const highlighter = getHighlighter();
    let html = '';

    if (showEn && this.currentEnCue) {
      const cleanEn = this.currentEnCue.text.replace(/<[^>]+>/g, '');
      html += `<div class="esl-subtitle-line--en">${highlighter.processSubtitleText(cleanEn)}</div>`;
    }

    if (showRu && this.currentRuText) {
      const cleanRu = this.currentRuText.replace(/<[^>]+>/g, '');
      html += `<div class="esl-subtitle-line--ru">${this.escapeHtml(cleanRu)}</div>`;
    }

    this.contentEl.innerHTML = html;
    this.bar.classList.remove('hidden');

    if (showEn && this.currentEnCue) {
      const cueForClick = this.currentEnCue;
      const wordEls = this.contentEl.querySelectorAll('.esl-subtitle-word');
      wordEls.forEach((el) => {
        const w = el.getAttribute('data-word')?.toLowerCase();
        if (w && this.savedWords.has(w)) {
          el.classList.add('saved');
        }
      });

      highlighter.attachToContainer(this.contentEl, (word, el, event) => {
        if (this.justSelectedPhrase) return;
        this.onWordClick(word, cueForClick, el, event);
      });
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (!this.currentEnCue || !this.onPhraseSelect) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    if (!this.bar.contains(range.commonAncestorContainer)) return;

    const enContainer = this.bar.querySelector('.esl-subtitle-line--en') || this.bar;
    const wordEls = Array.from(enContainer.querySelectorAll('.esl-subtitle-word'));

    // Snap selection to full word boundaries for any word touched by the drag range
    const touchedWords = wordEls.filter((el) => {
      if (!range.intersectsNode(el)) return false;
      // Exclude edge-touch at offset 0 of endContainer or end of startContainer
      if (el.contains(range.endContainer) && range.endOffset === 0 && !el.contains(range.startContainer)) {
        return false;
      }
      const len = el.textContent?.length || 0;
      if (el.contains(range.startContainer) && range.startOffset >= len && !el.contains(range.endContainer)) {
        return false;
      }
      return true;
    });

    let phrase = '';
    let rect = range.getBoundingClientRect();

    if (touchedWords.length > 0) {
      const expanded = document.createRange();
      expanded.setStartBefore(touchedWords[0]);
      expanded.setEndAfter(touchedWords[touchedWords.length - 1]);
      phrase = expanded.toString().replace(/\s+/g, ' ').trim();
      rect = expanded.getBoundingClientRect();
      sel.removeAllRanges();
      sel.addRange(expanded);
    } else {
      phrase = sel.toString().replace(/\s+/g, ' ').trim();
    }

    if (!phrase || phrase.length < 2) return;
    if (touchedWords.length <= 1 && !/\s/.test(phrase)) return;

    e.stopPropagation();
    this.justSelectedPhrase = true;
    setTimeout(() => {
      this.justSelectedPhrase = false;
    }, 120);

    this.onPhraseSelect(phrase, this.currentEnCue, rect);
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  private findPlayerContainer(video: HTMLVideoElement | null): HTMLElement | null {
    if (!video) return null;
    const player = video.closest(
      '#movie_player, .html5-video-player, .video-js, .plyr, .jwplayer, [id*="player"], [class*="player"]'
    ) as HTMLElement | null;
    if (player) return player;
    return video.parentElement;
  }

  private mountToTarget(): void {
    const fsEl = document.fullscreenElement as HTMLElement | null;
    if (fsEl) {
      if (this.bar.parentElement !== fsEl) fsEl.appendChild(this.bar);
      if (this.controls.parentElement !== fsEl) fsEl.appendChild(this.controls);
      this.bar.style.position = 'fixed';
      this.controls.style.position = 'fixed';
      return;
    }

    const container = this.findPlayerContainer(this.video);
    if (container) {
      const style = window.getComputedStyle(container);
      if (style.position === 'static') {
        container.style.position = 'relative';
      }
      if (this.bar.parentElement !== container) container.appendChild(this.bar);
      if (this.controls.parentElement !== container) container.appendChild(this.controls);
      this.bar.style.position = 'absolute';
      this.controls.style.position = 'absolute';
      return;
    }

    if (document.body) {
      if (this.bar.parentElement !== document.body) document.body.appendChild(this.bar);
      if (this.controls.parentElement !== document.body) document.body.appendChild(this.controls);
      this.bar.style.position = 'fixed';
      this.controls.style.position = 'fixed';
    }
  }

  destroy(): void {
    if (this.hoverLeaveTimer) {
      clearTimeout(this.hoverLeaveTimer);
      this.hoverLeaveTimer = null;
    }
    document.removeEventListener('fullscreenchange', this.boundHandleFullscreen);
    this.bar.remove();
    this.controls.remove();
  }
}
