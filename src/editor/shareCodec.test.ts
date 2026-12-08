import { describe, expect, it } from 'vitest'
import { solveLevel } from '../core/solver'
import { decodeWorkshopHash, encodeWorkshopHash } from './shareCodec'
import { buildWorkshopLevel, emptyWorkshopDraft, workshopTemplate } from './workshopModel'
import type { WorkshopDraft } from './workshopModel'

const complexDraft: WorkshopDraft = {
  theme: 'twilight',
  cells: [
    { x: -3, y: -1, z: -3, tile: 'grass', fixture: { kind: 'hold', channel: 4 }, crate: true },
    { x: -2, y: -1, z: -3, tile: 'bridge', bridge: { axis: 'X', channel: 4 } },
    { x: -1, y: -1, z: -3, tile: 'ice', fixture: { kind: 'latch', channel: 2 } },
    { x: 0, y: -1, z: -3, tile: 'conveyor', conveyorDir: 'E' },
    { x: 3, y: 0, z: -3, tile: 'grass', fixture: { kind: 'spring', dir: 'S', distance: 6, targetY: 1 } },
    { x: 3, y: 1, z: 3, tile: 'crumble', daisy: true },
    { x: 0, y: 1, z: 0, tile: 'grass', fixture: { kind: 'pipe' } },
    { x: 0, y: 0, z: 0, tile: 'grass', fixture: { kind: 'pipe' } },
  ],
  start: { x: 0, y: -1, z: -3, facing: 'W' },
  house: { x: 3, y: 1, z: 3, facing: 'N', channel: 2 },
}

function makeHash(payload: unknown): string {
  return `#custom=${btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`
}

describe('workshop URL sharing', () => {
  it('round-trips every custom mechanic and preserves the compiled level', () => {
    const hash = encodeWorkshopHash(complexDraft)
    expect(hash).toMatch(/^#custom=[A-Za-z0-9_-]+$/)
    const restored = decodeWorkshopHash(hash)
    expect(restored).toEqual(complexDraft)
    const original = buildWorkshopLevel(complexDraft)
    expect(original.error).toBeNull()
    expect(buildWorkshopLevel(restored!)).toEqual(original)
    expect(original.level?.springs[0].target).toEqual({ x: 3, y: 1, z: 3 })
    expect(original.level?.house.requiredSwitchId).toBe(original.level?.buttons[1].switchId)
  })

  it('round-trips empty or incomplete drafts while requiring a start and goal for play', () => {
    const empty = emptyWorkshopDraft()
    expect(decodeWorkshopHash(encodeWorkshopHash(empty))).toEqual(empty)
    const partial: WorkshopDraft = { ...empty, start: { x: 0, y: 0, z: 0, facing: 'S' } }
    expect(decodeWorkshopHash(encodeWorkshopHash(partial))).toEqual(partial)
    expect(buildWorkshopLevel(partial).level).toBeNull()
  })

  it('round-trips a full 147-cell board with per-cell metadata', () => {
    const cells: WorkshopDraft['cells'][number][] = []
    for (const y of [-1, 0, 1]) {
      for (let x = -3; x <= 3; x++) {
        for (let z = -3; z <= 3; z++) {
          cells.push({ x, y, z, tile: 'grass', fixture: { kind: 'spring', dir: 'W', distance: 6, targetY: -1 }, crate: true })
        }
      }
    }
    const draft: WorkshopDraft = { theme: 'peach', cells }
    expect(decodeWorkshopHash(encodeWorkshopHash(draft))).toEqual(draft)
  })

  it.each([
    '', '#chapter=2', '#custom=', '#custom=$$$', '#custom=AAAA', `#custom=${'A'.repeat(8_193)}`,
    makeHash([2, 0, [], null, null]), makeHash([1, 9, [], null, null]),
    makeHash([1, 0, [[147, 0, null, null, 0]], null, null]),
    makeHash([1, 0, [[0, 0, null, null, 0], [0, 0, null, null, 0]], null, null]),
    makeHash([1, 0, [[0, 1, null, null, 0]], null, null]),
    makeHash([1, 0, [[0, 0, null, [2, 0, 6, 1], 0]], null, null]),
    makeHash([1, 0, [], [0, 4], null]),
  ])('rejects malformed or unsupported hashes (%s)', hash => {
    expect(decodeWorkshopHash(hash)).toBeNull()
  })

  it.each(['bridge', 'pipe'] as const)('round-trips a solvable three-daisy %s template', name => {
    const draft = workshopTemplate(name)
    const restored = decodeWorkshopHash(encodeWorkshopHash(draft))
    expect(restored).toEqual(draft)
    const { level, error } = buildWorkshopLevel(restored!)
    expect(error).toBeNull()
    const result = solveLevel(level!)
    expect(result.canWin).toBe(true)
    expect(result.bestThreeDaisyMoves).toBeGreaterThan(0)
  })
})
