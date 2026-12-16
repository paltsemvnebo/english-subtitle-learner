/** Interactive dual-language subtitle bar rendered over the video player */

import type { SubtitleCue } from '../../shared/types';
import { getHighlighter } from './overlay';
import { createShadowWidget } from './shadow-host';

export type SubtitleDisplayMode = 'dual' | 'en' | 'ru';

export interface SubtitleBarOptions {
  onWordClick: (word: string, cue: SubtitleCue, element: Element, event: MouseEvent) => void;
  onPhraseSelect?: (phrase: string, cue: SubtitleCue, rect: DOMRect) => void;
  onHoverChange?: (hovering: boolean) => void;
  onModeChange?: (mode: SubtitleDisplayMode) => void;
  onBlurChange?: (blur: boolean) => void;
  onNavigateCue?: (direction: -1 | 1) => void;
  onScaleChange?: (scale: number) => void;
  onOffsetChange?: (offset: { x: number; y: number }) => void;
  onControlsOffsetChange?: (offset: { x: number; y: number }) => void;
}

export class SubtitleBar {
  private barHost: HTMLElement;
  private barShadow: ShadowRoot;
  private bar: HTMLDivElement;
  private contentEl: HTMLDivElement;
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private controlsHost: HTMLElement;
  private controlsShadow: ShadowRoot;
  private controls: HTMLDivElement;
  private launcherBtn: HTMLButtonElement;
  private drawer: HTMLDivElement;
  private pill: HTMLDivElement;
  private modeBtn: HTMLButtonElement;
  private blurBtn: HTMLButtonElement;
  private moveBtn: HTMLButtonElement;
  private scaleLabel: HTMLSpanElement;
  private video: HTMLVideoElement | null = null;
  private currentEnCue: SubtitleCue | null = null;
  private currentRuText: string | null = null;
  private mode: SubtitleDisplayMode = 'dual';
  private blurRu = false;
  private triggerMode: 'click' | 'hover' | 'double-click' = 'click';
  private scale = 1;
  private offset = { x: 0, y: 0 };
  private controlsOffset = { x: 0, y: 0 };
  private suppressLauncherClick = false;
  private moveMode = false;
  private drawerExpanded = false;
  private collapseTimer: ReturnType<typeof setTimeout> | null = null;
  private pluginEnabled = true;
  private enabled = true;
  private hasSubtitles = false;
  private savedWords = new Set<string>();
  private onWordClick: SubtitleBarOptions['onWordClick'];
  private onPhraseSelect?: SubtitleBarOptions['onPhraseSelect'];
  private onHoverChange?: SubtitleBarOptions['onHoverChange'];
  private onModeChange?: SubtitleBarOptions['onModeChange'];
  private onBlurChange?: SubtitleBarOptions['onBlurChange'];
  private onNavigateCue?: SubtitleBarOptions['onNavigateCue'];
  private onScaleChange?: SubtitleBarOptions['onScaleChange'];
  private onOffsetChange?: SubtitleBarOptions['onOffsetChange'];
  private onControlsOffsetChange?: SubtitleBarOptions['onControlsOffsetChange'];
  private justSelectedPhrase = false;
  private hoverLeaveTimer: ReturnType<typeof setTimeout> | null = null;
  private boundHandleFullscreen: () => void;
  private resizeObserver: ResizeObserver | null = null;
  private observedTarget: HTMLElement | null = null;
  private autoScale = 1;

  constructor(options: SubtitleBarOptions) {
    this.onWordClick = options.onWordClick;
    this.onPhraseSelect = options.onPhraseSelect;
    this.onHoverChange = options.onHoverChange;
    this.onModeChange = options.onModeChange;
    this.onBlurChange = options.onBlurChange;
    this.onNavigateCue = options.onNavigateCue;
    this.onScaleChange = options.onScaleChange;
    this.onOffsetChange = options.onOffsetChange;
    this.onControlsOffsetChange = options.onControlsOffsetChange;

    const barWidget = createShadowWidget('esl-subtitle-host');
    this.barHost = barWidget.host;
    this.barShadow = barWidget.shadow;
    this.initBarHostStyles();

    this.bar = document.createElement('div');
    this.bar.id = 'esl-subtitle-bar';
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

    this.setupDragging();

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
    this.barShadow.appendChild(this.bar);

    const controlsWidget = createShadowWidget('esl-controls-host');
    this.controlsHost = controlsWidget.host;
    this.controlsShadow = controlsWidget.shadow;
    this.initControlsHostStyles();

    this.controls = document.createElement('div');
    this.controls.id = 'esl-controls-top-right';
    this.controls.className = 'esl-controls-top-right';
    this.controls.addEventListener('mouseenter', () => this.clearCollapseTimer());
    this.controls.addEventListener('mouseleave', () => this.scheduleCollapse());

    this.drawer = document.createElement('div');
    this.drawer.className = 'esl-controls-drawer';

    const scaleGroup = document.createElement('div');
    scaleGroup.className = 'esl-scale-group';
    scaleGroup.title = 'Размер субтитров (нажмите на % для сброса)';

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'esl-scale-btn';
    decBtn.textContent = 'A−';
    decBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.changeScale(-0.1);
      this.resetCollapseTimer();
    });

    this.scaleLabel = document.createElement('span');
    this.scaleLabel.className = 'esl-scale-label';
    this.scaleLabel.textContent = '100%';
    this.scaleLabel.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setScale(1);
      this.onScaleChange?.(1);
      this.resetCollapseTimer();
    });

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'esl-scale-btn';
    incBtn.textContent = 'A+';
    incBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.changeScale(0.1);
      this.resetCollapseTimer();
    });

    scaleGroup.appendChild(decBtn);
    scaleGroup.appendChild(this.scaleLabel);
    scaleGroup.appendChild(incBtn);

    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'esl-mode-pill';
    this.modeBtn.title = 'Режим субтитров: EN+RU / EN / RU';
    this.modeBtn.textContent = 'EN+RU';
    this.modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const order: SubtitleDisplayMode[] = ['dual', 'en', 'ru'];
      const next = order[(order.indexOf(this.mode) + 1) % order.length];
      this.setMode(next);
      this.onModeChange?.(next);
      this.resetCollapseTimer();
    });

    this.blurBtn = document.createElement('button');
    this.blurBtn.type = 'button';
    this.blurBtn.className = 'esl-move-btn';
    this.blurBtn.textContent = '👁';
    this.blurBtn.title = 'Спойлер-режим: размывать русский перевод до наведения';
    this.blurBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !this.blurRu;
      this.setBlurTranslation(next);
      this.onBlurChange?.(next);
      this.resetCollapseTimer();
    });

    this.moveBtn = document.createElement('button');
    this.moveBtn.type = 'button';
    this.moveBtn.className = 'esl-move-btn';
    this.moveBtn.textContent = '✥';
    this.moveBtn.title = 'Передвинуть субтитры (двойной клик по блоку — сброс позиции)';
    this.moveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMoveMode(!this.moveMode);
      this.resetCollapseTimer();
    });

    this.pill = document.createElement('div');
    this.pill.className = 'esl-status-pill';
    this.pill.textContent = 'ESL';
    this.pill.title = 'Вкл / выкл субтитры';
    this.pill.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setEnabled(!this.enabled);
      this.resetCollapseTimer();
    });

    this.drawer.appendChild(scaleGroup);
    this.drawer.appendChild(this.modeBtn);
    this.drawer.appendChild(this.blurBtn);
    this.drawer.appendChild(this.moveBtn);
    this.drawer.appendChild(this.pill);

    this.launcherBtn = document.createElement('button');
    this.launcherBtn.type = 'button';
    this.launcherBtn.className = 'esl-launcher-btn';
    this.launcherBtn.textContent = 'E';
    this.launcherBtn.title = 'Клик — меню · Перетащить — переместить · 2×клик — сбросить место';
    this.launcherBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.suppressLauncherClick) {
        this.suppressLauncherClick = false;
        return;
      }
      this.setDrawerExpanded(!this.drawerExpanded);
    });

    this.controls.appendChild(this.drawer);
    this.controls.appendChild(this.launcherBtn);

    const hintEl = document.createElement('div');
    hintEl.className = 'esl-no-subs-hint';
    hintEl.textContent =
      '💡 Субтитры не найдены. Включите их в плеере или выберите вариант «Оригинал / с субтитрами».';
    this.controls.appendChild(hintEl);
    this.controls.classList.add('no-subs');

    this.controlsShadow.appendChild(this.controls);
    this.setupControlsDragging();

    this.boundHandleFullscreen = () => this.mountToTarget();
    document.addEventListener('fullscreenchange', this.boundHandleFullscreen);
  }

  private initBarHostStyles(): void {
    const s = this.barHost.style;
    s.setProperty('display', 'none', 'important');
    s.setProperty('left', '50%', 'important');
    s.setProperty('bottom', 'calc(58px * var(--esl-auto-scale, 1))', 'important');
    s.setProperty('transform', 'translate(calc(-50% + var(--esl-offset-x, 0px)), var(--esl-offset-y, 0px))', 'important');
    s.setProperty('width', 'max-content', 'important');
    s.setProperty('max-width', 'min(calc(100% - 96px), 840px)', 'important');
    s.setProperty('z-index', '2147483647', 'important');
    s.setProperty('pointer-events', 'none', 'important');
  }

  private initControlsHostStyles(): void {
    const s = this.controlsHost.style;
    s.setProperty('display', this.pluginEnabled ? 'block' : 'none', 'important');
    s.setProperty('top', '12px', 'important');
    s.setProperty('right', '12px', 'important');
    s.setProperty('width', '32px', 'important');
    s.setProperty('height', '32px', 'important');
    s.setProperty('transform', 'translate(var(--esl-ctrl-x, 0px), var(--esl-ctrl-y, 0px))', 'important');
    s.setProperty('z-index', '2147483647', 'important');
    s.setProperty('pointer-events', 'none', 'important');
  }

  private setBarVisible(visible: boolean): void {
    this.bar.classList.toggle('hidden', !visible);
    this.barHost.style.setProperty('display', visible ? 'block' : 'none', 'important');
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

  setBlurTranslation(blur: boolean): void {
    this.blurRu = blur;
    this.blurBtn.classList.toggle('active', blur);
    this.bar.classList.toggle('esl-blur-ru', blur);
  }

  setTrigger(trigger: 'click' | 'hover' | 'double-click'): void {
    this.triggerMode = trigger;
  }

  getOffset(): { x: number; y: number } {
    return { ...this.offset };
  }

  setScale(scale: number): void {
    const clamped = Math.round(Math.min(1.6, Math.max(0.7, scale)) * 10) / 10;
    this.scale = clamped;
    this.applyEffectiveScale();
    this.scaleLabel.textContent = `${Math.round(clamped * 100)}%`;
  }

  private applyEffectiveScale(): void {
    const effective = Math.round(this.scale * this.autoScale * 100) / 100;
    const navScale = Math.round(Math.min(1, Math.max(0.78, this.autoScale)) * 100) / 100;
    this.barHost.style.setProperty('--esl-auto-scale', String(this.autoScale));
    this.bar.style.setProperty('--esl-scale', String(effective));
    this.bar.style.setProperty('--esl-auto-scale', String(this.autoScale));
    this.bar.style.setProperty('--esl-nav-scale', String(navScale));
  }

  private updateResponsiveLayout(): void {
    const { width } = this.getPlayerBounds();
    this.autoScale = width > 0 ? Math.round(Math.min(1, Math.max(0.68, width / 1080)) * 100) / 100 : 1;
    this.applyEffectiveScale();
    this.setOffset(this.offset);
    this.setControlsOffset(this.controlsOffset);
  }

  private observeContainer(target: HTMLElement | null): void {
    if (!target || this.observedTarget === target || typeof ResizeObserver === 'undefined') return;
    this.resizeObserver?.disconnect();
    this.observedTarget = target;
    this.resizeObserver = new ResizeObserver(() => {
      this.updateResponsiveLayout();
    });
    this.resizeObserver.observe(target);
  }

  private changeScale(delta: number): void {
    this.setScale(this.scale + delta);
    this.onScaleChange?.(this.scale);
  }

  setOffset(offset: { x: number; y: number }): void {
    const { width, height } = this.getPlayerBounds();
    const maxW = Math.max(80, Math.round(width * 0.35));
    const minY = -Math.max(40, Math.round(height - 110));
    const clampedX = Math.round(Math.max(-maxW, Math.min(maxW, offset.x || 0)));
    const clampedY = Math.round(Math.max(minY, Math.min(40, offset.y || 0)));
    this.offset = { x: clampedX, y: clampedY };
    this.barHost.style.setProperty('--esl-offset-x', `${clampedX}px`);
    this.barHost.style.setProperty('--esl-offset-y', `${clampedY}px`);
  }

  setControlsOffset(offset: { x: number; y: number }): void {
    const clamped = this.clampControlsOffset(offset);
    this.controlsOffset = clamped;
    this.controlsHost.style.setProperty('--esl-ctrl-x', `${clamped.x}px`);
    this.controlsHost.style.setProperty('--esl-ctrl-y', `${clamped.y}px`);
    this.updateControlsDrawerSide(clamped.x);
  }

  private getPlayerBounds(): { width: number; height: number } {
    const fsEl = document.fullscreenElement as HTMLElement | null;
    if (fsEl) {
      return { width: fsEl.clientWidth || window.innerWidth, height: fsEl.clientHeight || window.innerHeight };
    }
    const container = this.findPlayerContainer(this.video);
    if (container && container.clientWidth > 60 && container.clientHeight > 60) {
      return { width: container.clientWidth, height: container.clientHeight };
    }
    return { width: window.innerWidth, height: window.innerHeight };
  }

  private clampControlsOffset(offset: { x: number; y: number }): { x: number; y: number } {
    const { width, height } = this.getPlayerBounds();
    const minX = Math.min(0, -(width - 56));
    const maxX = 6;
    const minY = -6;
    const maxY = Math.max(0, height - 56);
    return {
      x: Math.round(Math.max(minX, Math.min(maxX, offset.x || 0))),
      y: Math.round(Math.max(minY, Math.min(maxY, offset.y || 0))),
    };
  }

  private updateControlsDrawerSide(offsetX: number): void {
    const { width } = this.getPlayerBounds();
    // Default center of 32px launcher at right: 12px is (width - 28)
    const centerX = width - 28 + offsetX;
    this.controls.classList.toggle('drawer-right', centerX < width * 0.48);
  }

  private setupControlsDragging(): void {
    let pointerDown = false;
    let dragged = false;
    let startX = 0;
    let startY = 0;
    let baseX = 0;
    let baseY = 0;

    this.launcherBtn.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.setControlsOffset({ x: 0, y: 0 });
      this.onControlsOffsetChange?.({ x: 0, y: 0 });
    });

    this.launcherBtn.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      pointerDown = true;
      dragged = false;
      startX = e.clientX;
      startY = e.clientY;
      baseX = this.controlsOffset.x;
      baseY = this.controlsOffset.y;
    });

    window.addEventListener('mousemove', (e) => {
      if (!pointerDown) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragged && Math.hypot(dx, dy) < 4) return;
      if (!dragged) {
        dragged = true;
        this.controls.classList.add('esl-controls-dragging');
        this.clearCollapseTimer();
      }
      this.setControlsOffset({ x: baseX + dx, y: baseY + dy });
    });

    window.addEventListener('mouseup', () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (dragged) {
        this.suppressLauncherClick = true;
        setTimeout(() => {
          this.suppressLauncherClick = false;
        }, 60);
        this.controls.classList.remove('esl-controls-dragging');
        this.onControlsOffsetChange?.(this.controlsOffset);
        this.scheduleCollapse();
      }
    });
  }

  private setDrawerExpanded(expanded: boolean): void {
    this.drawerExpanded = expanded;
    this.controls.classList.toggle('expanded', expanded);
    if (expanded) {
      this.scheduleCollapse();
    } else {
      this.clearCollapseTimer();
      if (this.moveMode) {
        this.setMoveMode(false);
      }
    }
  }

  private scheduleCollapse(): void {
    this.clearCollapseTimer();
    if (!this.drawerExpanded || this.moveMode) return;
    this.collapseTimer = setTimeout(() => {
      this.setDrawerExpanded(false);
    }, 6000);
  }

  private resetCollapseTimer(): void {
    if (this.drawerExpanded && !this.moveMode) {
      this.scheduleCollapse();
    }
  }

  private clearCollapseTimer(): void {
    if (this.collapseTimer) {
      clearTimeout(this.collapseTimer);
      this.collapseTimer = null;
    }
  }

  private setMoveMode(active: boolean): void {
    this.moveMode = active;
    this.moveBtn.classList.toggle('active', active);
    this.bar.classList.toggle('esl-move-mode', active);
    if (!active) {
      this.scheduleCollapse();
    } else {
      this.clearCollapseTimer();
    }
  }

  private setupDragging(): void {
    let startX = 0;
    let startY = 0;
    let baseX = 0;
    let baseY = 0;
    let dragging = false;

    this.bar.addEventListener('dblclick', (e) => {
      if (!this.moveMode) return;
      e.stopPropagation();
      this.setOffset({ x: 0, y: 0 });
      this.onOffsetChange?.({ x: 0, y: 0 });
    });

    this.bar.addEventListener('mousedown', (e) => {
      if (!this.moveMode) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseX = this.offset.x;
      baseY = this.offset.y;
      this.bar.classList.add('esl-dragging');
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const container = this.findPlayerContainer(this.video);
      const maxH = container ? container.clientHeight - 100 : window.innerHeight - 100;
      const maxW = container ? container.clientWidth * 0.35 : 300;
      const nextX = Math.max(-maxW, Math.min(maxW, baseX + dx));
      const nextY = Math.max(-maxH, Math.min(40, baseY + dy));
      this.setOffset({ x: Math.round(nextX), y: Math.round(nextY) });
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      this.bar.classList.remove('esl-dragging');
      this.onOffsetChange?.(this.offset);
    });
  }

  getMode(): SubtitleDisplayMode {
    return this.mode;
  }

  setStatusText(text: string, active: boolean): void {
    this.hasSubtitles = active;
    this.launcherBtn.classList.toggle('active', active);
    this.controls.classList.toggle('no-subs', !active);
    this.pill.classList.toggle('active', active);
    this.pill.textContent = this.enabled ? text : 'ESL: скрыто';
  }

  setPluginEnabled(enabled: boolean): void {
    this.pluginEnabled = enabled;
    this.controlsHost.style.setProperty('display', enabled ? 'block' : 'none', 'important');
    if (!enabled) {
      this.setDrawerExpanded(false);
      this.setBarVisible(false);
    } else {
      this.renderCurrent();
    }
  }

  isPluginEnabled(): boolean {
    return this.pluginEnabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.setBarVisible(false);
      this.pill.textContent = 'ESL: скрыто';
    } else {
      this.pill.textContent = this.hasSubtitles ? 'ESL: активны' : 'Нет субтитров';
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
    return (
      !!target &&
      (target === this.barHost ||
        target === this.controlsHost ||
        this.barHost.contains(target) ||
        this.controlsHost.contains(target) ||
        this.barShadow.contains(target) ||
        this.controlsShadow.contains(target))
    );
  }

  private renderCurrent(): void {
    if (!this.pluginEnabled || !this.enabled) {
      this.setBarVisible(false);
      return;
    }

    const showEn = (this.mode === 'dual' || this.mode === 'en') && !!this.currentEnCue;
    const showRu = (this.mode === 'dual' || this.mode === 'ru') && !!this.currentRuText;

    if (!showEn && !showRu) {
      this.setBarVisible(false);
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
    this.setBarVisible(true);

    if (showEn && this.currentEnCue) {
      const cueForClick = this.currentEnCue;
      const wordEls = this.contentEl.querySelectorAll('.esl-subtitle-word');
      wordEls.forEach((el) => {
        const w = el.getAttribute('data-word')?.toLowerCase();
        if (w && this.savedWords.has(w)) {
          el.classList.add('saved');
        }
      });

      highlighter.attachToContainer(
        this.contentEl,
        (word, el, event) => {
          if (this.justSelectedPhrase) return;
          this.onWordClick(word, cueForClick, el, event);
        },
        this.triggerMode
      );
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (!this.currentEnCue || !this.onPhraseSelect) return;
    const sel: Selection | null = (this.barShadow as any).getSelection?.() || window.getSelection();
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
      if (this.barHost.parentElement !== fsEl) fsEl.appendChild(this.barHost);
      if (this.controlsHost.parentElement !== fsEl) fsEl.appendChild(this.controlsHost);
      this.barHost.style.setProperty('position', 'fixed', 'important');
      this.controlsHost.style.setProperty('position', 'fixed', 'important');
      this.controlsHost.style.setProperty('display', this.pluginEnabled ? 'block' : 'none', 'important');
      this.observeContainer(fsEl);
      this.updateResponsiveLayout();
      return;
    }

    const container = this.findPlayerContainer(this.video);
    if (container) {
      const style = window.getComputedStyle(container);
      if (style.position === 'static') {
        container.style.position = 'relative';
      }
      if (this.barHost.parentElement !== container) container.appendChild(this.barHost);
      if (this.controlsHost.parentElement !== container) container.appendChild(this.controlsHost);
      this.barHost.style.setProperty('position', 'absolute', 'important');
      this.controlsHost.style.setProperty('position', 'absolute', 'important');
      this.controlsHost.style.setProperty('display', this.pluginEnabled ? 'block' : 'none', 'important');
      this.observeContainer(container);
      this.updateResponsiveLayout();
      return;
    }

    if (document.body) {
      if (this.barHost.parentElement !== document.body) document.body.appendChild(this.barHost);
      if (this.controlsHost.parentElement !== document.body) document.body.appendChild(this.controlsHost);
      this.barHost.style.setProperty('position', 'fixed', 'important');
      this.controlsHost.style.setProperty('position', 'fixed', 'important');
      this.controlsHost.style.setProperty('display', this.pluginEnabled ? 'block' : 'none', 'important');
      this.observeContainer(document.body);
      this.updateResponsiveLayout();
    }
  }

  destroy(): void {
    this.clearCollapseTimer();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observedTarget = null;
    if (this.hoverLeaveTimer) {
      clearTimeout(this.hoverLeaveTimer);
      this.hoverLeaveTimer = null;
    }
    document.removeEventListener('fullscreenchange', this.boundHandleFullscreen);
    this.barHost.remove();
    this.controlsHost.remove();
  }
}
