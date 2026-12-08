import { positionKey, samePosition } from '../core/engine'
import type { Cardinal, LevelDef, Piggy, Position, ThemeId, TileDef } from '../core/types'

export const workshopThemes = ['mint', 'peach', 'twilight'] as const
export const workshopLayers = [-1, 0, 1] as const
export const workshopBounds = { min: -3, max: 3, size: 7 } as const
export const offsets: Record<Cardinal, readonly [number, number]> = {
  N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0],
}

export type WorkshopLayer = typeof workshopLayers[number]
export type WorkshopChannel = 0 | 1 | 2 | 3 | 4
export type WorkshopTile = 'grass' | 'bridge' | 'ice' | 'crumble' | 'conveyor'
export type WorkshopFixture =
  | { readonly kind: 'latch' | 'hold'; readonly channel: WorkshopChannel }
  | { readonly kind: 'spring'; readonly dir: Cardinal; readonly distance: number; readonly targetY: WorkshopLayer }
  | { readonly kind: 'pipe' }

export interface WorkshopCell extends Position {
  readonly tile: WorkshopTile
  readonly bridge?: { readonly axis: 'X' | 'Z'; readonly channel: WorkshopChannel }
  readonly conveyorDir?: Cardinal
  readonly fixture?: WorkshopFixture
  readonly crate?: true
  readonly daisy?: true
}

export interface WorkshopDraft {
  readonly theme: ThemeId
  readonly cells: readonly WorkshopCell[]
  readonly start?: Piggy
  readonly house?: Piggy & { readonly channel: WorkshopChannel }
}

type BuildResult = { level: LevelDef; error: null } | { level: null; error: string }

export function isWorkshopPosition({ x, y, z }: Position): boolean {
  const { min, max } = workshopBounds
  return Number.isInteger(x) && x >= min && x <= max && Number.isInteger(z) && z >= min && z <= max &&
    workshopLayers.some(layer => layer === y)
}

export function emptyWorkshopDraft(theme: ThemeId = 'mint'): WorkshopDraft {
  return { theme, cells: [] }
}

export function springTarget(cell: Position, fixture: Extract<WorkshopFixture, { kind: 'spring' }>): Position {
  const [dx, dz] = offsets[fixture.dir]
  return { x: cell.x + dx * fixture.distance, y: fixture.targetY, z: cell.z + dz * fixture.distance }
}

export function buildWorkshopLevel(draft: WorkshopDraft): BuildResult {
  const fail = (error: string): BuildResult => ({ level: null, error })
  const { cells, start, house } = draft
  if (!start || !house) return fail('请先放置小猪起点和气球小屋。')
  if (samePosition(start, house)) return fail('小猪起点和小屋门廊需要放在不同的格子。')
  const byPosition = new Map(cells.map(cell => [positionKey(cell), cell]))
  const startCell = byPosition.get(positionKey(start))
  const houseCell = byPosition.get(positionKey(house))
  if (!startCell || !houseCell) return fail('请给小猪起点和小屋门廊铺上地块。')
  if (startCell.crate || houseCell.crate) return fail('请移开起点或小屋门廊上的木箱。')
  if (startCell.tile === 'bridge' || houseCell.tile === 'bridge' || houseCell.fixture?.kind === 'pipe') {
    return fail('请把起点和小屋门廊移到陆地，小屋门廊需要避开管道。')
  }
  const tiles: TileDef[] = []
  const buttons: LevelDef['buttons'][number][] = []
  const crates: Position[] = []
  const daisies: LevelDef['daisies'][number][] = []
  const springs: LevelDef['springs'][number][] = []
  const pipes: LevelDef['pipes'][number][] = []
  const switchId = (channel: WorkshopChannel) => `workshop-${channel}`
  const channels = new Set(cells.flatMap(({ fixture }) =>
    fixture?.kind === 'hold' || fixture?.kind === 'latch' ? [fixture.channel] : []))
  if (house.channel && !channels.has(house.channel)) return fail(`小屋需要 ${house.channel} 号开关。`)
  for (const cell of cells) {
    const { x, y, z, tile, bridge, fixture, crate, daisy } = cell
    const position = { x, y, z }
    if (tile === 'bridge') {
      if (!bridge) return fail('请设置木桥的轴向和开关。')
      if (bridge.channel && !channels.has(bridge.channel)) return fail(`木桥需要 ${bridge.channel} 号开关。`)
      tiles.push({ ...position, kind: tile, axis: bridge.axis, switchId: switchId(bridge.channel), initialOpen: bridge.channel === 0 })
    } else if (tile === 'conveyor') {
      if (!cell.conveyorDir) return fail('请设置传送带的方向。')
      tiles.push({ ...position, kind: tile, dir: cell.conveyorDir })
    } else {
      tiles.push({ ...position, kind: tile })
    }
    if (fixture?.kind === 'latch' || fixture?.kind === 'hold') {
      buttons.push({ ...position, kind: fixture.kind, switchId: switchId(fixture.channel) })
    }
    if (fixture?.kind === 'pipe') {
      if (crate) return fail('请移开绿管道上的木箱。')
      pipes.push({ ...position, pairId: 'green' })
    }
    if (fixture?.kind === 'spring') {
      const target = springTarget(position, fixture)
      if (!byPosition.has(positionKey(target))) return fail(`请在弹簧落点 (${target.x}, ${target.y}, ${target.z}) 铺上地块。`)
      springs.push({ ...position, dir: fixture.dir, target })
    }
    if (crate) crates.push(position)
    if (daisy) daisies.push({ ...position, id: `workshop-daisy-${daisies.length + 1}` })
  }
  if (pipes.length !== 0 && pipes.length !== 2) return fail('绿管道需要成对放置。')
  if (daisies.length > 3) return fail('每座岛最多放置三朵小雏菊。')
  const { x, y, z, facing } = house
  const [dx, dz] = offsets[facing]
  return {
    level: {
      id: 0, title: '工坊 · 我的浮岛', shortTitle: '我的浮岛', hint: '走到气球小屋的门廊。',
      parMoves: tiles.length * 2, chapter: 1, theme: draft.theme, start, tiles, buttons, crates, daisies, springs, pipes,
      house: { centerX: x - dx * 0.95, y, centerZ: z - dz * 0.95, facing, porch: { x, y, z },
        ...(house.channel ? { requiredSwitchId: switchId(house.channel) } : {}) },
      ladders: [], turntables: [], geysers: [], ducks: [], illusionBridges: [], buntings: [],
    },
    error: null,
  }
}

export function workshopTemplate(kind: 'bridge' | 'pipe' = 'bridge'): WorkshopDraft {
  const row = (x: number, z = 0, y = 0): WorkshopCell => ({ x, y, z, tile: 'grass' })
  if (kind === 'pipe') {
    return {
      theme: 'peach', start: { x: -2, y: 0, z: 0, facing: 'E' },
      house: { x: 2, y: 1, z: 0, facing: 'S', channel: 0 },
      cells: [row(-2), { ...row(-1), daisy: true }, { ...row(0), fixture: { kind: 'pipe' } },
        { ...row(0, 1, 1), fixture: { kind: 'pipe' } }, { ...row(1, 1, 1), daisy: true },
        { ...row(2, 1, 1), daisy: true }, row(2, 0, 1)],
    }
  }
  return {
    theme: 'mint', start: { x: -2, y: 0, z: 0, facing: 'E' },
    house: { x: 2, y: 0, z: 0, facing: 'S', channel: 0 },
    cells: [row(-2), { ...row(-2, 1), daisy: true }, { ...row(-1, 1), daisy: true },
      { ...row(-1), fixture: { kind: 'latch', channel: 1 } },
      { ...row(0), tile: 'bridge', bridge: { axis: 'X', channel: 1 } }, { ...row(1), daisy: true }, row(2)],
  }
}
