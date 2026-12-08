import { directions, samePosition } from '../core/engine'
import type { Cardinal, LevelDef, Position, ThemeId } from '../core/types'
import type { AssetLoader } from '../scene/assetLoader'
import { encodeWorkshopHash } from './shareCodec'
import { WorkshopBoard } from './workshopBoard'
import { buildWorkshopLevel, emptyWorkshopDraft, isWorkshopPosition, workshopLayers, workshopTemplate, workshopThemes } from './workshopModel'
import type { WorkshopCell, WorkshopChannel, WorkshopDraft, WorkshopFixture, WorkshopLayer, WorkshopTile } from './workshopModel'
import './workshop.css'

const parts = [
  ['grass', '草块', '🟩'], ['bridge', '木桥', '🪵'], ['latch', '蓝按钮', '🔵'],
  ['hold', '琥珀踏板', '🟠'], ['spring', '弹簧垫', '↗'], ['crumble', '威化砖', '🧇'],
  ['ice', '冰砖', '🧊'], ['conveyor', '传送带', '➜'], ['pipe', '绿管道', '🟢'], ['crate', '木箱', '📦'],
  ['daisy', '小雏菊', '🌼'], ['start', '小猪起点', '🐷'], ['house', '气球小屋', '🏠'],
  ['eraser', '橡皮擦', '⌫'],
] as const
export type WorkshopTool = typeof parts[number][0]
const themeNames: Record<ThemeId, string> = { mint: '薄荷晴空', peach: '蜜桃黄昏', twilight: '星梦紫夜' }
const directionalTiles = ['bridge', 'spring', 'conveyor'] as readonly WorkshopTool[]
const nextDirection = (direction: Cardinal) => directions[(directions.indexOf(direction) + 1) % directions.length]
const labels: Record<Cardinal, string> = { N: '↑ 北', E: '→ 东', S: '↓ 南', W: '← 西' }
const layerName = (layer: WorkshopLayer) => layer > 0 ? '+1' : String(layer).replace('-', '−')
const markerAt = (marker: Position | undefined, position: Position) => marker && samePosition(marker, position)

export interface WorkshopOptions {
  readonly assets: Pick<AssetLoader, 'clone'>
  readonly onPlay: (level: LevelDef) => void
  readonly onExit: () => void
  readonly onThemeChange?: (theme: ThemeId) => void
}

interface Validation {
  readonly moves: number | null
  readonly threeDaisyMoves: number | null
}

export class Workshop {
  private readonly board: WorkshopBoard
  private readonly panel: HTMLElement
  private readonly status: HTMLElement
  private readonly coordinates: HTMLElement
  private readonly shareField: HTMLInputElement
  private readonly themeButton: HTMLButtonElement
  private readonly directionButton: HTMLButtonElement
  private readonly linkField: HTMLSelectElement
  private readonly linkLabel: HTMLLabelElement
  private readonly rangeLabel: HTMLLabelElement
  private readonly targetLabel: HTMLLabelElement
  private readonly targetField: HTMLSelectElement
  private readonly layerButtons = new Map<WorkshopLayer, HTMLButtonElement>()
  private readonly partButtons = new Map<WorkshopTool, HTMLButtonElement>()
  private draft = emptyWorkshopDraft()
  private layer: WorkshopLayer = 0
  private tool: WorkshopTool = 'grass'
  private direction: Cardinal = 'E'
  private lastPlacement?: Position
  private channel: WorkshopChannel = 1
  private houseChannel: WorkshopChannel = 0
  private distance = 2
  private targetY: WorkshopLayer = 0
  private worker?: Worker
  private revision = 0

  get root() { return this.board.root }
  get bounds() { return this.board.bounds }
  get pickTargets() { return this.board.pickTargets }
  get theme() { return this.draft.theme }
  get visible() { return !this.panel.hidden }

  constructor(host: HTMLElement, private readonly options: WorkshopOptions) {
    this.board = new WorkshopBoard(options.assets)
    this.panel = document.createElement('section')
    this.panel.className = 'workshop'
    this.panel.setAttribute('aria-label', '浮岛积木工坊')
    host.append(this.panel)
    this.panel.innerHTML = `
      <header class="workshop-header">
        <div class="workshop-bar" data-workshop="toolbar">
          <strong>浮岛工坊</strong>
        </div>
        <div class="workshop-result">
          <p data-workshop="status" role="status"></p>
          <input data-workshop="share-url" aria-label="工坊分享链接" readonly hidden />
        </div>
      </header>
      <section class="workshop-tray" aria-label="工坊零件托盘">
        <div class="workshop-settings" data-workshop="settings">
          <div class="workshop-layers" role="group" aria-label="编辑高度层"><span>高度</span></div>
          <div class="workshop-parameters" role="group" aria-label="零件设置"></div>
          <span class="workshop-coordinates" data-workshop="coordinates"></span>
        </div>
        <div class="workshop-parts" role="group" aria-label="选取零件"></div>
      </section>`

    const toolbar = this.panel.querySelector<HTMLElement>('.workshop-bar')!
    const actions = document.createElement('div')
    actions.className = 'workshop-actions'
    const template = this.select('template', '预设模板', [['', '↺ 预设模板'], ['bridge', '蓝钮木桥'], ['pipe', '双层绿管']])
    template.addEventListener('change', () => {
      if (template.value === 'bridge' || template.value === 'pipe') this.loadDraft(workshopTemplate(template.value))
      template.value = ''
    })
    this.themeButton = this.button('theme', '', () => this.cycleTheme())
    this.themeButton.setAttribute('aria-label', '切换主题')
    actions.append(this.themeButton, template, this.button('clear', '清空', () => this.clear()),
      this.button('validate', '✅ 自动验关', () => this.validate()), this.button('share', '🔗 分享链接', () => { void this.share() }),
      this.button('play', '▶ 立即试玩', () => this.play()), this.button('exit', '返回游戏', options.onExit))
    toolbar.append(actions)

    this.status = this.panel.querySelector('[data-workshop="status"]')!
    this.coordinates = this.panel.querySelector('[data-workshop="coordinates"]')!
    this.shareField = this.panel.querySelector<HTMLInputElement>('[data-workshop="share-url"]')!
    this.shareField.addEventListener('focus', () => this.shareField.select())
    const layers = this.panel.querySelector('.workshop-layers')!
    for (const layer of workshopLayers) {
      const button = this.button(`layer-${layer}`, layerName(layer), () => this.setLayer(layer))
      button.setAttribute('aria-label', `编辑高度 ${layerName(layer)}`)
      this.layerButtons.set(layer, button)
      layers.append(button)
    }
    const parameters = this.panel.querySelector('.workshop-parameters')!
    this.directionButton = this.button('direction', '', () => {
      this.direction = nextDirection(this.direction)
      this.lastPlacement = undefined
      this.refreshControls()
    })
    this.linkField = this.select('channel', '连接开关', [['0', '常开'], ...[1, 2, 3, 4].map(value => [String(value), `${value} 号`] as const)])
    this.linkField.addEventListener('change', () => {
      const channel = Number(this.linkField.value) as WorkshopChannel
      this.lastPlacement = undefined
      if (this.tool === 'house') this.houseChannel = channel
      else this.channel = channel
    })
    this.linkLabel = this.label('连接', this.linkField)
    const range = this.select('spring-distance', '弹跳距离', [1, 2, 3, 4, 5, 6].map(value => [String(value), `${value} 格`]))
    range.value = String(this.distance)
    range.addEventListener('change', () => {
      this.distance = Number(range.value)
      this.lastPlacement = undefined
    })
    this.rangeLabel = this.label('弹跳', range)
    this.targetField = this.select('spring-height', '落点高度', workshopLayers.map(layer => [String(layer), layerName(layer)]))
    this.targetField.addEventListener('change', () => {
      this.targetY = Number(this.targetField.value) as WorkshopLayer
      this.lastPlacement = undefined
    })
    this.targetLabel = this.label('落点', this.targetField)
    parameters.append(this.directionButton, this.linkLabel, this.rangeLabel, this.targetLabel)
    const tray = this.panel.querySelector('.workshop-parts')!
    for (const [tool, name, icon] of parts) {
      const button = this.button(`part-${tool}`, name, () => this.setTool(tool))
      const symbol = document.createElement('span')
      symbol.setAttribute('aria-hidden', 'true')
      symbol.textContent = icon
      button.prepend(symbol)
      this.partButtons.set(tool, button)
      tray.append(button)
    }
    this.draftChanged()
    this.setVisible(false)
  }

  setVisible(visible: boolean) {
    this.panel.hidden = !visible
    this.root.visible = visible
    if (visible) this.options.onThemeChange?.(this.theme)
    else this.setHover()
  }

  getDraft(): WorkshopDraft { return structuredClone(this.draft) }

  loadDraft(draft: WorkshopDraft) {
    this.draft = structuredClone(draft)
    this.lastPlacement = undefined
    this.layer = workshopLayers.find(layer => layer === draft.start?.y) ?? 0
    this.targetY = this.layer
    this.draftChanged()
    if (this.visible) this.options.onThemeChange?.(this.theme)
  }

  setLayer(layer: WorkshopLayer) {
    if (!workshopLayers.includes(layer) || layer === this.layer) return
    this.layer = this.targetY = layer
    this.lastPlacement = undefined
    this.refreshBoard()
  }

  setTool(tool: WorkshopTool) {
    if (!this.partButtons.has(tool)) return
    this.tool = tool
    this.lastPlacement = undefined
    this.refreshControls()
  }

  setHover(position?: Position) {
    if (position && (!isWorkshopPosition(position) || position.y !== this.layer)) position = undefined
    this.board.setHover(position)
    const text = position ? `X ${position.x} · Z ${position.z}` : '拖动旋转 · 滚轮缩放'
    if (this.coordinates.textContent !== text) this.coordinates.textContent = text
  }

  edit(position: Position): boolean {
    if (!isWorkshopPosition(position) || position.y !== this.layer) return false
    const { x, y, z } = position
    const at = { x, y, z }
    const { cells, start, house } = this.draft
    const old = cells.find(cell => samePosition(cell, at))
    const tile: WorkshopCell = old ?? { ...at, tile: 'grass' }
    const put = (cell: WorkshopCell) => this.draft.cells.map(entry => entry === old ? cell : entry).concat(old ? [] : [cell])
    if (this.tool === 'eraser') {
      if (!old && !markerAt(start, at) && !markerAt(house, at)) return false
      this.draft = { ...this.draft, cells: cells.filter(entry => entry !== old),
        start: markerAt(start, at) ? undefined : start, house: markerAt(house, at) ? undefined : house }
    } else if (this.tool === 'start' || this.tool === 'house') {
      if (tile.tile === 'bridge' || tile.crate) return this.reject('请把起点或门廊放在没有木箱的陆地上。')
      if (this.tool === 'house' && tile.fixture?.kind === 'pipe') return this.reject('请把小屋门廊放在绿管道旁。')
      if ((this.tool === 'start' && markerAt(house, at)) || (this.tool === 'house' && markerAt(start, at))) {
        return this.reject('请选择另一格放置起点或门廊。')
      }
      const marker = { ...at, facing: this.direction }
      this.draft = { ...this.draft, cells: put(tile),
        ...(this.tool === 'start' ? { start: marker } : { house: { ...marker, channel: this.houseChannel } }) }
    } else {
      const previousDirection = this.direction
      if (directionalTiles.includes(this.tool) && markerAt(this.lastPlacement, at)) this.direction = nextDirection(this.direction)
      const next = this.placePart(tile, old)
      if (!next) {
        this.direction = previousDirection
        return false
      }
      this.draft = { ...this.draft, cells: put(next) }
    }
    this.lastPlacement = at
    this.draftChanged()
    this.setHover(at)
    return true
  }

  dispose() {
    this.cancelValidation()
    this.panel.remove()
    this.board.dispose()
  }

  private placePart(cell: WorkshopCell, old?: WorkshopCell): WorkshopCell | undefined {
    const { fixture } = cell
    const { start, house, cells } = this.draft
    const marker = markerAt(start, cell) || markerAt(house, cell)
    const tileTypes: readonly WorkshopTool[] = ['grass', 'ice', 'crumble', 'bridge', 'conveyor']
    if (tileTypes.includes(this.tool)) {
      const { bridge: _, conveyorDir: __, ...rest } = cell
      if (this.tool === 'bridge') {
        if (marker || fixture) { this.reject('木桥格需要留出起点、门廊和机关的位置。'); return }
        const axis = this.direction === 'E' || this.direction === 'W' ? 'X' : 'Z'
        return { ...rest, tile: 'bridge', bridge: { axis, channel: this.channel } }
      }
      if (this.tool === 'conveyor') return { ...rest, tile: 'conveyor', conveyorDir: this.direction }
      return { ...rest, tile: this.tool as WorkshopTile }
    }
    if (this.tool === 'crate') {
      if (marker || fixture?.kind === 'pipe') { this.reject('请把木箱放到起点、门廊或管道旁。'); return }
      return { ...cell, crate: true }
    }
    if (this.tool === 'daisy') {
      if (!old?.daisy && cells.filter(entry => entry.daisy).length >= 3) {
        this.reject('每座岛最多放置三朵小雏菊。')
        return
      }
      return { ...cell, daisy: true }
    }
    if (cell.tile === 'bridge') { this.reject('请在桥边陆地上放置机关。'); return }
    let accessory: WorkshopFixture
    if (this.tool === 'latch' || this.tool === 'hold') {
      accessory = { kind: this.tool, channel: this.channel || 1 }
    } else if (this.tool === 'spring') {
      accessory = { kind: 'spring', dir: this.direction, distance: this.distance, targetY: this.targetY }
    } else {
      if (cell.crate || markerAt(house, cell)) { this.reject('请把绿管道放到木箱或门廊旁。'); return }
      if (fixture?.kind !== 'pipe' && cells.filter(entry => entry.fixture?.kind === 'pipe').length >= 2) {
        this.reject('每座岛可以放置一对绿管道。')
        return
      }
      accessory = { kind: 'pipe' }
    }
    return { ...cell, fixture: accessory }
  }

  private cycleTheme() {
    const theme = workshopThemes[(workshopThemes.indexOf(this.theme) + 1) % workshopThemes.length]
    this.draft = { ...this.draft, theme }
    this.draftChanged()
    this.options.onThemeChange?.(theme)
  }

  private clear() {
    if (!this.draft.cells.length) return
    if (window.confirm('清空三层的所有零件？')) this.loadDraft(emptyWorkshopDraft(this.theme))
  }

  private draftChanged() {
    this.revision++
    this.cancelValidation()
    this.shareField.hidden = true
    this.refreshBoard()
    this.setStatus(this.draft.cells.length ? '岛屿已更新，可以验关或试玩。' : '选一件零件，点网格开始搭建。')
  }

  private refreshBoard() {
    this.board.update(this.draft, this.layer)
    this.setHover()
    this.refreshControls()
  }

  private refreshControls() {
    this.themeButton.textContent = `🎨 ${themeNames[this.theme]}`
    this.panel.dataset.theme = this.theme
    const spring = this.tool === 'spring'
    const bridge = this.tool === 'bridge'
    const hasDirection = directionalTiles.includes(this.tool) || this.tool === 'start' || this.tool === 'house'
    const switchTool = this.tool === 'hold' || this.tool === 'latch'
    this.directionButton.hidden = !hasDirection
    this.directionButton.title = directionalTiles.includes(this.tool) ? '连续点按同一格也可以转向' : '切换摆放朝向'
    this.directionButton.textContent = bridge ? `轴向 ${this.direction === 'E' || this.direction === 'W' ? '东西' : '南北'}` : `方向 ${labels[this.direction]}`
    this.linkLabel.hidden = !(bridge || switchTool || this.tool === 'house')
    this.linkField.options[0].disabled = switchTool
    if (switchTool && !this.channel) this.channel = 1
    this.linkField.value = String(this.tool === 'house' ? this.houseChannel : this.channel)
    this.rangeLabel.hidden = this.targetLabel.hidden = !spring
    this.targetField.value = String(this.targetY)
    for (const [tool, button] of this.partButtons) button.setAttribute('aria-pressed', String(this.tool === tool))
    for (const [layer, button] of this.layerButtons) button.setAttribute('aria-pressed', String(this.layer === layer))
  }

  private validate() {
    const level = this.getLevel()
    if (!level) return
    this.cancelValidation()
    this.setStatus('正在查找最短路线…')
    let worker: Worker
    try {
      worker = new Worker(new URL('./workshopSolver.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      this.setStatus('验关暂不可用，请重试或手动试玩。', 'error')
      return
    }
    this.worker = worker
    worker.onmessage = ({ data }: MessageEvent<Validation>) => {
      if (worker !== this.worker) return
      this.cancelValidation()
      if (data.moves === null) {
        this.setStatus('未找到通关路线。请检查地块、落点和开关连接。', 'error')
        return
      }
      const flowers = level.daisies.length < 3 ? ` · 三花条件未满足（${level.daisies.length}/3）`
        : data.threeDaisyMoves === null ? ' · 未找到三花路线' : ` · 三花最少 ${data.threeDaisyMoves} 步`
      this.setStatus(`可通关 · 最少 ${data.moves} 步${flowers}。`, 'success')
    }
    worker.onerror = () => {
      if (worker !== this.worker) return
      this.cancelValidation()
      this.setStatus('验关暂不可用，请重试或手动试玩。', 'error')
    }
    worker.postMessage(level)
  }

  private cancelValidation() {
    this.worker?.terminate()
    this.worker = undefined
  }

  private getLevel() {
    const { level, error } = buildWorkshopLevel(this.draft)
    if (error) this.setStatus(error, 'error')
    return level
  }

  private play() {
    const level = this.getLevel()
    if (level) this.options.onPlay(level)
  }

  private async share() {
    if (!this.getLevel()) return
    const revision = this.revision
    const hash = encodeWorkshopHash(this.draft)
    const url = new URL(window.location.href)
    url.hash = hash
    window.history.replaceState(window.history.state, '', url)
    const link = url.href
    this.shareField.value = link
    try {
      await navigator.clipboard.writeText(link)
      if (this.revision === revision) this.setStatus('分享链接已复制。', 'success')
    } catch {
      if (this.revision !== revision) return
      this.shareField.hidden = false
      this.shareField.focus()
      this.setStatus('分享链接已生成，可复制下方地址。', 'success')
    }
  }

  private reject(message: string): false {
    this.setStatus(message, 'error')
    return false
  }

  private setStatus(message: string, mood = '') {
    this.status.textContent = message
    this.status.dataset.mood = mood
  }

  private button(id: string, text: string, click: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.workshop = id
    button.textContent = text
    button.addEventListener('click', click)
    return button
  }

  private select(id: string, name: string, options: readonly (readonly [string, string])[]): HTMLSelectElement {
    const select = document.createElement('select')
    select.dataset.workshop = id
    select.setAttribute('aria-label', name)
    for (const [value, text] of options) select.add(new Option(text, value))
    return select
  }

  private label(name: string, select: HTMLSelectElement) {
    const label = document.createElement('label')
    label.append(name, select)
    return label
  }
}
