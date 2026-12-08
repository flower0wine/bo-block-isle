import { skinColors, type HatId, type SkinId } from '../scene/piggyActor';
import './wardrobe.css';

export interface PiggyOutfit {
  readonly skin: SkinId;
  readonly hat: HatId;
}

interface WardrobeOptions {
  getTotals(): { totalDaisies: number; totalStickers: number };
  onChange(outfit: PiggyOutfit): void;
  onDraw?(): void;
}

type OutfitItem = { slot: 'skin'; id: SkinId; label: string } |
  { slot: 'hat'; id: HatId; label: string; icon: string };

const skins = [
  { slot: 'skin', id: 'pink', label: '樱花粉' },
  { slot: 'skin', id: 'matcha', label: '抹茶奶绿' },
  { slot: 'skin', id: 'caramel', label: '焦糖布丁' },
  { slot: 'skin', id: 'berry', label: '草莓奶昔' },
] as const satisfies readonly OutfitItem[];

const hats = [
  { slot: 'hat', id: 'none', label: '无头饰', icon: '—' },
  { slot: 'hat', id: 'hat_straw', label: '小草帽', icon: '👒' },
  { slot: 'hat', id: 'hat_crown', label: '迷你金皇冠', icon: '👑' },
  { slot: 'hat', id: 'hat_bow', label: '糖果蝴蝶结', icon: '🎀' },
] as const satisfies readonly OutfitItem[];

const prizes = [...skins.slice(1), ...hats.slice(1)];
const defaultOutfit: PiggyOutfit = { skin: 'pink', hat: 'none' };
const drawCost = 3;
const storageKey = 'bo-block-isle.wardrobe.v1';

interface WardrobeSave {
  unlocked: OutfitItem['id'][];
  equipped: PiggyOutfit;
  freeUsed: boolean;
  spent: number;
}

function isSkin(id: unknown): id is SkinId {
  return skins.some((item) => item.id === id);
}

function isHat(id: unknown): id is HatId {
  return hats.some((item) => item.id === id);
}

function loadSave(): WardrobeSave {
  const fallback: WardrobeSave = { unlocked: [], equipped: defaultOutfit, freeUsed: false, spent: 0 };
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<WardrobeSave> | null;
    if (!stored) return fallback;
    const unlocked = prizes.filter((item) => Array.isArray(stored.unlocked) && stored.unlocked.includes(item.id))
      .map((item) => item.id);
    const saved = stored.equipped;
    return {
      unlocked,
      equipped: {
        skin: isSkin(saved?.skin) && (saved.skin === 'pink' || unlocked.includes(saved.skin)) ? saved.skin : 'pink',
        hat: isHat(saved?.hat) && (saved.hat === 'none' || unlocked.includes(saved.hat)) ? saved.hat : 'none',
      },
      freeUsed: stored.freeUsed === true,
      spent: typeof stored.spent === 'number' && Number.isSafeInteger(stored.spent) ? Math.max(0, stored.spent) : 0,
    };
  } catch {
    return fallback;
  }
}

export class Wardrobe {
  private readonly save = loadSave();
  private appearance = this.save.equipped;
  private readonly dialog = document.createElement('dialog');
  private readonly ticket: HTMLElement;
  private readonly drawButton: HTMLButtonElement;
  private readonly result: HTMLElement;
  private readonly capsule: HTMLElement;
  private readonly cards = new Map<OutfitItem, HTMLButtonElement>();
  private reveal?: Animation;

  constructor(private readonly options: WardrobeOptions) {
    this.dialog.className = 'wardrobe-dialog';
    this.dialog.setAttribute('aria-label', '小猪衣柜');
    this.dialog.innerHTML = `
      <header class="wardrobe-heading">
        <h2>小猪衣柜</h2>
        <form method="dialog"><button class="wardrobe-close" aria-label="关闭衣柜">×</button></form>
      </header>
      <section class="wardrobe-machine" aria-label="盲盒扭蛋">
        <button type="button" class="wardrobe-draw">
          <span class="wardrobe-machine-toy" aria-hidden="true">
            <span class="wardrobe-capsule"></span><span class="wardrobe-machine-base"></span>
          </span>
          <span class="wardrobe-draw-label"></span>
        </button>
        <div class="wardrobe-machine-info">
          <h3>盲盒扭蛋</h3>
          <p class="wardrobe-tickets"></p>
          <p class="wardrobe-result" role="status" aria-atomic="true"></p>
        </div>
      </section>
      <div class="wardrobe-collection">
        <section><h3>肤色</h3><div class="wardrobe-grid wardrobe-skins"></div></section>
        <section><h3>头饰</h3><div class="wardrobe-grid wardrobe-hats"></div></section>
      </div>`;
    this.ticket = this.dialog.querySelector('.wardrobe-tickets')!;
    this.drawButton = this.dialog.querySelector('.wardrobe-draw')!;
    this.result = this.dialog.querySelector('.wardrobe-result')!;
    this.capsule = this.dialog.querySelector('.wardrobe-machine-toy')!;
    this.addCards(this.dialog.querySelector('.wardrobe-skins')!, skins);
    this.addCards(this.dialog.querySelector('.wardrobe-hats')!, hats);
    this.drawButton.addEventListener('click', () => this.draw());
    document.body.append(this.dialog);
  }

  get outfit(): PiggyOutfit {
    return this.appearance;
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  get availableDraws(): number {
    const remaining = prizes.length - this.save.unlocked.length;
    const free = this.save.freeUsed ? 0 : 1;
    return Math.min(remaining, free + Math.floor(this.balance / drawCost));
  }

  open(): void {
    if (this.isOpen) return;
    this.refresh();
    this.dialog.showModal();
  }

  close(): void {
    this.dialog.close();
  }

  setAppearance(skin: SkinId, hat: HatId): boolean {
    if (!isSkin(skin) || !isHat(hat)) return false;
    const previous = this.save.equipped;
    const equipped = {
      skin: this.isUnlocked(skin) ? skin : previous.skin,
      hat: this.isUnlocked(hat) ? hat : previous.hat,
    };
    const changed = this.appearance.skin !== skin || this.appearance.hat !== hat;
    this.appearance = { skin, hat };
    if (equipped.skin !== previous.skin || equipped.hat !== previous.hat) {
      this.save.equipped = equipped;
      this.persist();
    }
    if (this.isOpen) this.refresh();
    if (changed) this.options.onChange(this.outfit);
    return true;
  }

  draw(): void {
    if (this.availableDraws === 0) return;
    const remaining = prizes.filter(({ id }) => !this.isUnlocked(id));
    const prize = remaining[Math.floor(Math.random() * remaining.length)];
    if (!prize) return;
    this.save.unlocked.push(prize.id);
    if (this.save.freeUsed) this.save.spent += drawCost;
    this.save.freeUsed = true;
    const { skin, hat } = this.appearance;
    this.setAppearance(prize.slot === 'skin' ? prize.id : skin, prize.slot === 'hat' ? prize.id : hat);
    this.result.textContent = `抽到了${prize.label}！`;
    this.options.onDraw?.();
    if (this.isOpen && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.reveal?.cancel();
      this.reveal = this.capsule.animate([
        { transform: 'rotate(-11deg)' },
        { transform: 'translateY(-10px) rotate(12deg)', offset: 0.28 },
        { transform: 'translateY(-5px) rotate(-14deg)', offset: 0.52 },
        { transform: 'translateY(-10px) rotate(8deg)', offset: 0.75 },
        { transform: 'rotate(-8deg)' },
      ], { duration: 440, easing: 'ease-out' });
    }
  }

  refresh(): void {
    const balance = this.balance;
    this.ticket.textContent = `盲盒积分 ${balance} · 已解锁 ${this.save.unlocked.length}/${prizes.length}`;
    this.drawButton.disabled = this.availableDraws === 0;
    const label = this.drawButton.querySelector('.wardrobe-draw-label')!;
    if (this.save.unlocked.length === prizes.length) label.textContent = '全图鉴收集达成！';
    else if (!this.save.freeUsed) label.textContent = '免费扭一次';
    else label.textContent = `扭一次 · ${drawCost} 积分`;
    for (const [item, button] of this.cards) {
      const unlocked = this.isUnlocked(item.id);
      const selected = this.appearance[item.slot] === item.id;
      button.disabled = !unlocked;
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', unlocked ? item.label : `${item.label}，未解锁`);
    }
  }

  private get balance(): number {
    const { totalDaisies, totalStickers } = this.options.getTotals();
    return Math.max(0, totalDaisies + totalStickers * 2 - this.save.spent);
  }

  private isUnlocked(id: OutfitItem['id']): boolean {
    return id === 'pink' || id === 'none' || this.save.unlocked.includes(id);
  }

  private persist(): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify(this.save));
    } catch {
      // Storage may be unavailable in a private or restricted session.
    }
  }

  private addCards(container: HTMLElement, items: readonly OutfitItem[]): void {
    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'wardrobe-card';
      const icon = document.createElement('span');
      icon.className = `wardrobe-icon wardrobe-icon-${item.slot}`;
      icon.setAttribute('aria-hidden', 'true');
      if (item.slot === 'skin') icon.style.backgroundColor = skinColors[item.id];
      else icon.textContent = item.icon;
      const label = document.createElement('span');
      label.textContent = item.label;
      button.append(icon, label);
      button.addEventListener('click', () => {
        const { skin, hat } = this.appearance;
        this.setAppearance(item.slot === 'skin' ? item.id : skin, item.slot === 'hat' ? item.id : hat);
      });
      this.cards.set(item, button);
      container.append(button);
    }
  }
}
