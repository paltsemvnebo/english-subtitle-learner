/** Interactive subtitle bar rendered over the video player */

import type { SubtitleCue } from '../../shared/types';
import { getHighlighter } from './overlay';

export interface SubtitleBarOptions {
  onWordClick: (word: string, cue: SubtitleCue, element: Element, event: MouseEvent) => void;
}

export class SubtitleBar {
  private bar: HTMLDivElement;
  private pill: HTMLDivElement;
  private video: HTMLVideoElement | null = null;
  private currentCue: SubtitleCue | null = null;
  private enabled = true;
  private hasSubtitles = false;
  private savedWords = new Set<string>();
  private onWordClick: SubtitleBarOptions['onWordClick'];
  private boundHandleFullscreen: () => void;

  constructor(options: SubtitleBarOptions) {
    this.onWordClick = options.onWordClick;

    this.bar = document.createElement('div');
    this.bar.className = 'esl-subtitle-bar hidden';

    this.pill = document.createElement('div');
    this.pill.className = 'esl-status-pill';
    this.pill.textContent = 'ESL: поиск субтитров...';
    this.pill.title = 'English Subtitle Learner — нажмите, чтобы вкл/выкл субтитры';
    this.pill.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setEnabled(!this.enabled);
    });

    this.boundHandleFullscreen = () => this.mountToTarget();
    document.addEventListener('fullscreenchange', this.boundHandleFullscreen);
  }

  attachToVideo(video: HTMLVideoElement): void {
    this.video = video;
    this.mountToTarget();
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
      if (this.currentCue) {
        this.renderCue(this.currentCue);
      }
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setSavedWords(words: string[]): void {
    this.savedWords = new Set(words.map((w) => w.toLowerCase()));
    if (this.currentCue && this.enabled) {
      this.renderCue(this.currentCue);
    }
  }

  markWordSaved(word: string): void {
    this.savedWords.add(word.toLowerCase());
    getHighlighter().markSaved(this.bar, word);
  }

  updateCue(cue: SubtitleCue | null): void {
    if (!this.enabled || !cue || !cue.text.trim()) {
      this.currentCue = null;
      this.bar.classList.add('hidden');
      this.bar.innerHTML = '';
      return;
    }

    if (
      this.currentCue &&
      this.currentCue.startTime === cue.startTime &&
      this.currentCue.text === cue.text
    ) {
      return;
    }

    this.currentCue = cue;
    this.renderCue(cue);
  }

  containsElement(target: Node | null): boolean {
    return !!target && (this.bar.contains(target) || this.pill.contains(target));
  }

  private renderCue(cue: SubtitleCue): void {
    this.mountToTarget();
    const highlighter = getHighlighter();
    const cleanText = cue.text.replace(/<[^>]+>/g, '');
    this.bar.innerHTML = highlighter.processSubtitleText(cleanText);
    this.bar.classList.remove('hidden');

    const wordEls = this.bar.querySelectorAll('.esl-subtitle-word');
    wordEls.forEach((el) => {
      const w = el.getAttribute('data-word')?.toLowerCase();
      if (w && this.savedWords.has(w)) {
        el.classList.add('saved');
      }
    });

    highlighter.attachToContainer(this.bar, (word, el, event) => {
      this.onWordClick(word, cue, el, event);
    });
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
      if (this.pill.parentElement !== fsEl) fsEl.appendChild(this.pill);
      this.bar.style.position = 'fixed';
      this.pill.style.position = 'fixed';
      return;
    }

    const container = this.findPlayerContainer(this.video);
    if (container) {
      const style = window.getComputedStyle(container);
      if (style.position === 'static') {
        container.style.position = 'relative';
      }
      if (this.bar.parentElement !== container) container.appendChild(this.bar);
      if (this.pill.parentElement !== container) container.appendChild(this.pill);
      this.bar.style.position = 'absolute';
      this.pill.style.position = 'absolute';
      return;
    }

    if (document.body) {
      if (this.bar.parentElement !== document.body) document.body.appendChild(this.bar);
      if (this.pill.parentElement !== document.body) document.body.appendChild(this.pill);
      this.bar.style.position = 'fixed';
      this.pill.style.position = 'fixed';
    }
  }

  destroy(): void {
    document.removeEventListener('fullscreenchange', this.boundHandleFullscreen);
    this.bar.remove();
    this.pill.remove();
  }
}
