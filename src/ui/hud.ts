export type HudTheme = 'mint' | 'peach' | 'twilight';
export type HudThemeMode = 'auto' | HudTheme;

export interface HudActions {
  onHint(): void;
  onThemeToggle(): void;
  onLevelSelect(index: number): void;
  onUndo(): void;
  onReset(): void;
  onCameraReset(): void;
  onRotate(direction: -1 | 1): void;
  onSoundToggle(): void;
  onQualityToggle(): void;
  onMove(direction: 'N' | 'S' | 'E' | 'W'): void;
  onWarp(): void;
  onReplay(): void;
  onContinue(): void;
  onNext(): void;
  onWardrobe(): void;
  onWorkshop(): void;
  onSwitchActor(): void;
  onAlign(): void;
  onDescend(): void;
}

export interface HudLevel {
  title: string;
  chapter: 1 | 2 | 3 | 4;
  bestDaisies?: number;
  bestMoves?: number | null;
  sticker?: boolean;
  crown?: boolean;
}

export interface HudState {
  levelIndex: number;
  levels: readonly HudLevel[];
  daisies: number;
  moves: number;
  canUndo: boolean;
  soundEnabled: boolean;
  qualityEnabled: boolean;
  themeMode: HudThemeMode;
  activeTheme: HudTheme;
  hint?: string;
  daisyTarget: number;
  title: string;
  custom: boolean;
  dual: boolean;
  buddyActive: boolean;
  illusions: boolean;
  canDescend: boolean;
  draws: number;
}

export interface HudWin {
  daisies: number;
  moves: number;
  parMoves: number;
  final: boolean;
  custom: boolean;
  daisyTarget: number;
}

const daisy = '<span class="daisy" aria-hidden="true"></span>';
const paw = '<span class="paw" aria-hidden="true"></span>';
const brand = '<span class="bo-mark" aria-hidden="true"><span></span><span></span></span>';
const defaultHint = '点击积木，或用方向键移动';
const themeNames: Record<HudThemeMode, string> = { auto: '自动', mint: '晴空', peach: '黄昏', twilight: '星夜' };
const chapters = [
  { number: 1, title: '第 1 章 · 薄荷晴空', theme: 'mint' },
  { number: 2, title: '第 2 章 · 蜜桃黄昏', theme: 'peach' },
  { number: 3, title: '第 3 章 · 星梦紫夜', theme: 'twilight' },
  { number: 4, title: '第 4 章 · 奇想旗舰', theme: 'flagship' },
] as const;

function flowers(count: number, target = 3): string {
  return Array.from({ length: target }, (_, index) =>
    `<span class="flower-slot${index < count ? ' is-earned' : ''}">${daisy}</span>`,
  ).join('');
}

function actionButton(id: string, icon: string, label: string, caption = ''): string {
  return `<button type="button" class="tool-button capsule" data-hud="${id}" aria-label="${label}" title="${label}"><span class="tool-icon" aria-hidden="true">${icon}</span>${caption ? `<span class="tool-label">${caption}</span>` : ''}</button>`;
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

export class Hud {
  private readonly levelButton: HTMLButtonElement;
  private readonly drawer: HTMLElement;
  private readonly levelList: HTMLElement;
  private readonly hintMessage: HTMLElement;
  private readonly themeButton: HTMLButtonElement;
  private readonly movePad: HTMLElement;
  private readonly padButton: HTMLButtonElement;
  private readonly win: HTMLDialogElement;
  private levelSignature = '';

  constructor(private readonly root: HTMLElement, private readonly actions: HudActions) {
    root.innerHTML = `
      <header class="hud-header">
        <div class="hud-level">
          <div class="hud-brand" role="img" aria-label="BO! 方糖浮岛" title="BO! 方糖浮岛">${brand}</div>
          <button type="button" class="level-picker capsule" data-hud="level" aria-expanded="false" aria-controls="hud-level-drawer">
            <span class="level-number" data-hud="level-number"></span><span class="level-title" data-hud="level-title"></span><span class="level-chevron" aria-hidden="true"></span>
          </button>
          <section class="level-drawer" id="hud-level-drawer" data-hud="level-drawer" aria-labelledby="hud-drawer-title" hidden>
            <div class="drawer-heading">
              <h2 id="hud-drawer-title">选择浮岛</h2>
              <span class="drawer-collection" role="status">
                 <span>🌼 <span class="sr-only">总收集雏菊 </span><strong data-hud="total-daisies"></strong></span>
                 <span>⭐ <span class="sr-only">隐藏贴纸 </span><strong data-hud="total-stickers"></strong></span>
                 <span>👑 <span class="sr-only">金皇冠 </span><strong data-hud="total-crowns"></strong></span>
               </span>
            </div>
            <div class="level-chapters" data-hud="level-list"></div>
          </section>
        </div>
        <div class="hud-tools">
          <div class="hud-stats capsule" role="status" aria-live="polite" aria-atomic="true">
            <span class="stat" data-hud="flower-stat">${daisy}<span class="sr-only">雏菊 </span><strong data-hud="flower-count">0/3</strong></span>
            <span class="stats-divider" aria-hidden="true"></span>
            <span class="stat">${paw}<span class="sr-only">步数 </span><strong data-hud="moves">0</strong></span>
          </div>
          <div class="tool-group" aria-label="游戏工具" role="group">
            ${actionButton('undo', '↶', '撤销一步（Z）', '撤销')}
            ${actionButton('reset', '↻', '重置关卡（R）', '重置')}
            ${actionButton('camera', '<span class="camera-icon"></span>', '视角复位')}
            ${actionButton('quality', '<span class="quality-icon"></span>', '景深与接触阴影')}
            ${actionButton('sound', '<span class="sound-icon"></span>', '音效')}
            ${actionButton('hint-request', '💡', '提示下一步', '提示')}
            <button type="button" class="tool-button capsule theme-button" data-hud="theme" aria-label="氛围：自动" title="氛围：自动（点击切换）">
              <span class="tool-icon" aria-hidden="true">🎨</span><span class="theme-name" aria-hidden="true">氛围</span><span class="theme-mode" data-hud="theme-mode" aria-hidden="true">自动</span>
            </button>
            <button type="button" class="tool-button capsule wardrobe-button" data-hud="wardrobe" aria-label="盲盒" title="盲盒"><span class="tool-icon" aria-hidden="true">🎁</span><span class="tool-label">盲盒</span><span class="draw-badge" data-hud="draw-badge" hidden></span></button>
            ${actionButton('workshop', '🛠️', '工坊', '工坊')}
          </div>
        </div>
        <div class="hint-status" role="status" aria-atomic="true"><p class="hint-message capsule" data-hud="hint-message"></p></div>
      </header>
      <div class="hud-footer">
        <div class="move-pad capsule" id="hud-move-pad" data-hud="move-pad" aria-label="方向键" role="group" hidden>
          <button type="button" class="move-up" data-hud="move-up" aria-label="向上">↑</button>
          <button type="button" class="move-left" data-hud="move-left" aria-label="向左">←</button>
          <button type="button" class="move-warp" data-hud="warp" aria-label="钻入脚下的管道" title="钻入脚下的管道（空格）"><span class="warp-icon" aria-hidden="true"></span></button>
          <button type="button" class="move-right" data-hud="move-right" aria-label="向右">→</button>
          <button type="button" class="move-down" data-hud="move-down" aria-label="向下">↓</button>
        </div>
        <div class="mechanism-actions" role="group" aria-label="本关机关">
          <button type="button" class="capsule" data-hud="switch-actor" hidden>🔄 切换角色 (Tab)</button>
          <button type="button" class="capsule" data-hud="align" hidden>👁 对齐错觉视角</button>
          <button type="button" class="capsule" data-hud="descend" hidden>💧 下降水柱 (空格)</button>
        </div>
        <div class="control-bar capsule">
          <div class="rotate-group" role="group" aria-label="旋转视角">
            <button type="button" class="rotate-button" data-hud="rotate-left" aria-label="向左旋转视角（Q）" title="向左旋转视角（Q）"><span aria-hidden="true">⟲</span><kbd aria-hidden="true">Q</kbd></button>
            <button type="button" class="rotate-button" data-hud="rotate-right" aria-label="向右旋转视角（E）" title="向右旋转视角（E）"><kbd aria-hidden="true">E</kbd><span aria-hidden="true">⟳</span></button>
          </div>
          <p class="hud-hint" data-hud="hint"></p>
          <button type="button" class="pad-toggle" data-hud="pad-toggle" aria-label="方向键" aria-expanded="false" aria-controls="hud-move-pad" title="方向键"><span class="pad-icon" aria-hidden="true"></span></button>
        </div>
      </div>
      <dialog class="win-dialog" data-hud="win" aria-labelledby="hud-win-title" aria-describedby="hud-win-description">
        <h2 id="hud-win-title" data-hud="win-title"></h2>
        <p class="win-crown" data-hud="win-crown" hidden>👑 金皇冠</p>
        <p class="win-description" id="hud-win-description" data-hud="win-description"></p>
        <div class="win-flowers" data-hud="win-flowers" role="img"></div>
        <dl class="win-stats">
          <div><dt>本次步数</dt><dd data-hud="win-moves"></dd></div>
          <div><dt>推荐步数</dt><dd data-hud="win-par"></dd></div>
        </dl>
        <div class="win-actions">
          <button type="button" class="capsule win-replay" data-hud="replay">重玩</button>
          <button type="button" class="capsule win-continue" data-hud="continue">继续采花</button>
          <button type="button" class="capsule" data-hud="edit-custom" hidden>✏ 返回编辑</button>
          <button type="button" class="capsule win-next" data-hud="next">下一关 <span aria-hidden="true">→</span></button>
        </div>
      </dialog>`;

    this.levelButton = this.element('level');
    this.drawer = this.element('level-drawer');
    this.levelList = this.element('level-list');
    this.hintMessage = this.element('hint-message');
    this.themeButton = this.element('theme');
    this.movePad = this.element('move-pad');
    this.padButton = this.element('pad-toggle');
    this.win = this.element('win');
    setText(this.element('hint'), defaultHint);

    this.bind('level', () => this.setDrawerOpen(Boolean(this.drawer.hidden)));
    this.bind('undo', () => actions.onUndo());
    this.bind('reset', () => actions.onReset());
    this.bind('camera', () => actions.onCameraReset());
    this.bind('quality', () => actions.onQualityToggle());
    this.bind('sound', () => actions.onSoundToggle());
    this.bind('hint-request', () => actions.onHint());
    this.bind('theme', () => actions.onThemeToggle());
    this.bind('rotate-left', () => actions.onRotate(-1));
    this.bind('rotate-right', () => actions.onRotate(1));
    this.bind('pad-toggle', () => this.setPadOpen(Boolean(this.movePad.hidden)));
    this.bind('move-up', () => actions.onMove('N'));
    this.bind('move-left', () => actions.onMove('W'));
    this.bind('move-right', () => actions.onMove('E'));
    this.bind('move-down', () => actions.onMove('S'));
    this.bind('warp', () => actions.onWarp());
    this.bind('replay', () => actions.onReplay());
    this.bind('continue', () => actions.onContinue());
    this.bind('next', () => actions.onNext());
    this.bind('wardrobe', () => actions.onWardrobe());
    this.bind('workshop', () => actions.onWorkshop());
    this.bind('edit-custom', () => actions.onWorkshop());
    this.bind('switch-actor', () => actions.onSwitchActor());
    this.bind('align', () => actions.onAlign());
    this.bind('descend', () => actions.onDescend());
    this.levelList.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-level]');
      if (!button) return;
      this.setDrawerOpen(false);
      this.levelButton.focus();
      this.actions.onLevelSelect(Number(button.dataset.level));
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (!this.drawer.contains(target) && !this.levelButton.contains(target)) this.setDrawerOpen(false);
    });
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!this.drawer.hidden) {
        this.setDrawerOpen(false);
        this.levelButton.focus();
      } else if (!this.movePad.hidden && this.movePad.contains(event.target as Node)) {
        this.setPadOpen(false);
        this.padButton.focus();
      }
    });
    this.win.addEventListener('cancel', (event) => event.preventDefault());
  }

  update(state: HudState): void {
    const { levelIndex, levels, daisies, moves, canUndo, soundEnabled, qualityEnabled, themeMode, activeTheme, hint } = state;
    const title = state.title;
    this.root.dataset.theme = activeTheme;
    const themeName = themeNames[themeMode];
    setText(this.element('theme-mode'), themeName);
    this.themeButton.setAttribute('aria-label', `氛围：${themeName}`);
    this.themeButton.title = `氛围：${themeName}（点击切换）`;
    setText(this.element('level-number'), state.custom ? '自制' : `${levelIndex + 1} / ${levels.length}`);
    setText(this.element('level-title'), title.split(' · ')[0]);
    this.levelButton.title = title;
    setText(this.element('flower-count'), `${daisies}/${state.daisyTarget}`);
    setText(this.element('moves'), String(moves));
    setText(this.element('hint'), hint || defaultHint);
    this.element<HTMLButtonElement>('undo').disabled = !canUndo;
    this.element('flower-stat').classList.toggle('has-flowers', daisies > 0);
    this.element('sound').setAttribute('aria-pressed', String(soundEnabled));
    this.element('quality').setAttribute('aria-pressed', String(qualityEnabled));

    this.element('switch-actor').hidden = !state.dual;
    this.element('switch-actor').setAttribute('aria-label', `切换角色 (Tab)，当前为${state.buddyActive ? '小熊' : '小猪'}`);
    this.element('align').hidden = !state.illusions;
    this.element('descend').hidden = !state.canDescend;
    setText(this.element('draw-badge'), String(state.draws));
    this.element('draw-badge').hidden = state.draws === 0;
    this.element('wardrobe').setAttribute('aria-label', state.draws ? `盲盒，可扭 ${state.draws} 次` : '盲盒');
    const workshop = this.element('workshop');
    workshop.setAttribute('aria-label', state.custom ? '返回编辑' : '工坊');
    workshop.title = state.custom ? '返回编辑' : '工坊';
    setText(workshop.querySelector('.tool-label')!, state.custom ? '返回编辑' : '工坊');

    const levelSignature = JSON.stringify([levelIndex, levels]);
    if (levelSignature === this.levelSignature) return;
    this.levelSignature = levelSignature;
    const totalDaisies = levels.reduce((sum, level) => sum + (level.bestDaisies ?? 0), 0);
    setText(this.element('total-daisies'), `${totalDaisies} / ${levels.length * 3}`);
    setText(this.element('total-stickers'), `${levels.filter(level => level.sticker).length} / ${levels.length}`);
    setText(this.element('total-crowns'), `${levels.filter(level => level.crown).length} / ${levels.length}`);
    const groups = chapters.flatMap(({ number, title, theme }) => {
      const entries = levels.flatMap((level, index) =>
        level.chapter === number ? [this.createLevelEntry(level, index, levelIndex)] : [],
      );
      if (!entries.length) return [];
      const section = document.createElement('section');
      section.className = 'level-chapter';
      section.dataset.chapter = theme;
      const heading = document.createElement('h3');
      heading.id = `hud-chapter-${theme}`;
      heading.textContent = title;
      section.setAttribute('aria-labelledby', heading.id);
      const list = document.createElement('ol');
      list.className = 'level-list';
      list.append(...entries);
      section.append(heading, list);
      return [section];
    });
    this.levelList.replaceChildren(...groups);
  }

  setEditing(editing: boolean): void {
    this.root.toggleAttribute('data-editing', editing);
    if (editing) {
      this.setDrawerOpen(false);
      this.setPadOpen(false);
      this.hideWin();
    }
  }

  showHint(message: string): void {
    setText(this.hintMessage, message);
  }

  hideHint(): void {
    this.showHint('');
  }

  private createLevelEntry(level: HudLevel, index: number, levelIndex: number): HTMLLIElement {
    const entry = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.level = String(index);
    if (index === levelIndex) button.setAttribute('aria-current', 'step');
    button.innerHTML = `
      <span class="level-tile-number">${String(index + 1).padStart(2, '0')}</span>
      <span class="level-entry-label"><span class="level-entry-title"></span><span class="level-entry-best"></span></span>
      <span class="level-achievements">${level.sticker ? '<span title="隐藏贴纸" aria-label="隐藏贴纸">⭐</span>' : ''}${level.crown ? '<span title="金皇冠" aria-label="金皇冠">👑</span>' : ''}<span class="level-flowers" role="img" aria-label="${level.bestDaisies ?? 0} 朵雏菊">${flowers(level.bestDaisies ?? 0)}</span></span>`;
    button.querySelector('.level-entry-title')!.textContent = level.title;
    button.querySelector('.level-entry-best')!.textContent = level.bestMoves == null ? '尚未通关' : `最佳 ${level.bestMoves} 步`;
    entry.append(button);
    return entry;
  }

  showWin({ daisies, moves, parMoves, final, custom, daisyTarget }: HudWin): void {
    this.hideHint();
    const flowerCount = this.element('win-flowers');
    flowerCount.innerHTML = flowers(daisies, daisyTarget);
    this.element('win-crown').hidden = daisies !== 3 || moves > parMoves;
    flowerCount.setAttribute('aria-label', `收集了 ${daisies} 朵雏菊，共 ${daisyTarget} 朵`);
    setText(this.element('win-title'), final ? '浮岛庆典完成！' : '到家啦！');
    setText(this.element('win-description'), final ? '恭喜通关《BO! 方糖浮岛》' : '小猪回到了气球小屋');
    setText(this.element('win-moves'), String(moves));
    setText(this.element('win-par'), String(parMoves));
    this.element<HTMLButtonElement>('next').hidden = final || custom;
    this.element<HTMLButtonElement>('edit-custom').hidden = !custom;
    this.element<HTMLButtonElement>('continue').hidden = daisies >= daisyTarget;
    this.setDrawerOpen(false);
    this.setPadOpen(false);
    if (!this.win.open) {
      this.win.showModal();
      const focusAction = daisies < daisyTarget ? 'continue' : custom ? 'edit-custom' : final ? 'replay' : 'next';
      this.element<HTMLButtonElement>(focusAction).focus();
    }
  }

  hideWin(): void {
    this.win.close();
  }

  private setDrawerOpen(open: boolean): void {
    if (open === !this.drawer.hidden) return;
    this.drawer.hidden = !open;
    this.levelButton.setAttribute('aria-expanded', String(open));
  }

  private setPadOpen(open: boolean): void {
    this.movePad.hidden = !open;
    this.padButton.setAttribute('aria-expanded', String(open));
  }

  private element<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.root.querySelector<T>(`[data-hud="${name}"]`)!;
  }

  private bind(name: string, handler: () => void): void {
    this.element<HTMLButtonElement>(name).addEventListener('click', handler);
  }
}
