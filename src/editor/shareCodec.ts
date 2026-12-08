import { directions, positionKey } from '../core/engine'
import type { Cardinal, Piggy, Position } from '../core/types'
import { workshopBounds, workshopLayers, workshopThemes } from './workshopModel'
import type { WorkshopCell, WorkshopChannel, WorkshopDraft, WorkshopFixture, WorkshopTile } from './workshopModel'

const prefix = '#custom='
const version = 1
const maxTokenLength = 8_192
const { min, size } = workshopBounds
const layerArea = size * size
const boardSize = layerArea * workshopLayers.length
const tileKinds = ['grass', 'bridge', 'ice', 'crumble', 'conveyor'] as const satisfies readonly WorkshopTile[]

function encodePosition({ x, y, z }: Position): number {
  return (y + 1) * layerArea + (z - min) * size + x - min
}

function decodePosition(index: unknown): Position {
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= boardSize) {
    throw new Error('Invalid workshop cell')
  }
  return { x: min + index % size, y: Math.floor(index / layerArea) - 1, z: min + Math.floor(index / size) % size }
}

function choice<T>(value: unknown, options: readonly T[]): T {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= options.length) {
    throw new Error('Invalid workshop option')
  }
  return options[value]
}

function tuple(value: unknown, length: number): unknown[] {
  if (!Array.isArray(value) || value.length !== length) throw new Error('Invalid workshop entry')
  return value
}

function channel(value: unknown): WorkshopChannel {
  return choice(value, [0, 1, 2, 3, 4] as const)
}

function encodeFixture(fixture?: WorkshopFixture): readonly number[] | null {
  if (!fixture) return null
  switch (fixture.kind) {
    case 'latch': return [0, fixture.channel]
    case 'hold': return [1, fixture.channel]
    case 'spring': return [2, directions.indexOf(fixture.dir), fixture.distance - 1, fixture.targetY + 1]
    case 'pipe': return [3]
  }
}

function decodeFixture(value: unknown): WorkshopFixture | undefined {
  if (value === null) return undefined
  if (!Array.isArray(value)) throw new Error('Invalid workshop fixture')
  switch (value[0]) {
    case 0:
    case 1: {
      const [kind, index] = tuple(value, 2)
      const link = channel(index)
      if (!link) throw new Error('Invalid switch channel')
      return { kind: kind === 0 ? 'latch' : 'hold', channel: link }
    }
    case 2: {
      const [, dir, range, targetY] = tuple(value, 4)
      return { kind: 'spring', dir: choice(dir, directions), distance: choice(range, [1, 2, 3, 4, 5, 6]),
        targetY: choice(targetY, workshopLayers) }
    }
    case 3:
      tuple(value, 1)
      return { kind: 'pipe' }
    default:
      throw new Error('Unknown workshop fixture')
  }
}

function encodeCell(cell: WorkshopCell): unknown[] {
  const settings = cell.tile === 'bridge' && cell.bridge ? [cell.bridge.axis === 'X' ? 0 : 1, cell.bridge.channel]
    : cell.tile === 'conveyor' && cell.conveyorDir ? directions.indexOf(cell.conveyorDir) : null
  return [encodePosition(cell), tileKinds.indexOf(cell.tile), settings, encodeFixture(cell.fixture),
    Number(!!cell.crate) + 2 * Number(!!cell.daisy)]
}

function decodeCell(value: unknown): WorkshopCell {
  const [index, kind, settings, fixture, flags] = tuple(value, 5)
  const position = decodePosition(index)
  const tile = choice(kind, tileKinds)
  let bridge: WorkshopCell['bridge']
  let conveyorDir: Cardinal | undefined
  if (tile === 'bridge') {
    const [axis, link] = tuple(settings, 2)
    bridge = { axis: choice(axis, ['X', 'Z'] as const), channel: channel(link) }
  } else if (tile === 'conveyor') {
    conveyorDir = choice(settings, directions)
  } else if (settings !== null) {
    throw new Error('Unexpected workshop tile settings')
  }
  const accessory = decodeFixture(fixture)
  const mask = choice(flags, [0, 1, 2, 3])
  return { ...position, tile, ...(bridge && { bridge }), ...(conveyorDir && { conveyorDir }),
    ...(accessory && { fixture: accessory }), ...(mask & 1 ? { crate: true } : {}), ...(mask & 2 ? { daisy: true } : {}) }
}

function encodeMarker(marker: Position & { facing: Cardinal }): readonly number[] {
  return [encodePosition(marker), directions.indexOf(marker.facing)]
}

export function encodeWorkshopHash(draft: WorkshopDraft): string {
  const { start, house } = draft
  const payload = [version, workshopThemes.indexOf(draft.theme), draft.cells.map(encodeCell),
    start ? encodeMarker(start) : null, house ? [...encodeMarker(house), house.channel] : null]
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return prefix + token
}

export function decodeWorkshopHash(hash: string): WorkshopDraft | null {
  if (!hash.startsWith(prefix)) return null
  const token = hash.slice(prefix.length)
  if (token.length > maxTokenLength || !/^[A-Za-z0-9_-]+$/.test(token)) return null
  try {
    const encoded = token.replaceAll('-', '+').replaceAll('_', '/')
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const [schema, themeIndex, entries, startEntry, houseEntry] = tuple(JSON.parse(json), 5)
    if (schema !== version || !Array.isArray(entries) || entries.length > boardSize) return null
    const theme = choice(themeIndex, workshopThemes)
    const cells = entries.map(decodeCell)
    if (new Set(cells.map(positionKey)).size !== cells.length) return null
    let start: Piggy | undefined
    let house: WorkshopDraft['house']
    if (startEntry !== null) {
      const [index, facing] = tuple(startEntry, 2)
      start = { ...decodePosition(index), facing: choice(facing, directions) }
    }
    if (houseEntry !== null) {
      const [index, facing, link] = tuple(houseEntry, 3)
      house = { ...decodePosition(index), facing: choice(facing, directions), channel: channel(link) }
    }
    return { theme, cells, ...(start && { start }), ...(house && { house }) }
  } catch {
    return null
  }
}
