import { describe, expect, it } from 'vitest'
import {
  applyAction,
  createInitialState,
  directions,
  findWalkPath,
  getTurntableArmPositions,
  isBridgeOpen,
  isGeyserActive,
  isGoalOpen,
  isSwitchActive,
  positionKey,
  rotateOffsetCW,
  samePosition,
  searchStateKey,
  setAlignedIllusions,
  stepDirection,
  usePipeAtCurrentTile,
} from '../src/core/engine'
import { levels } from '../src/core/levels'
import { solveFromState, solveLevel } from '../src/core/solver'
import type { GameAction, GameEvent, GameState, LevelDef, Position } from '../src/core/types'

function play(state: GameState, ...actions: GameAction[]): GameState {
  for (const action of actions) {
    const { nextState } = applyAction(state, action)
    expect(nextState).not.toBe(state)
    const cost = action === 'switch' || action.startsWith('align:') ? 0 : 1
    expect(nextState.moves).toBe(state.moves + cost)
    state = nextState
  }
  return state
}

describe('fifteen island puzzles', () => {
  it('groups fifteen levels into the four themed chapters', () => {
    expect(levels.map(({ id, chapter, theme }) => [id, chapter, theme])).toEqual([
      [1, 1, 'mint'], [2, 1, 'mint'], [3, 1, 'mint'], [4, 1, 'mint'],
      [5, 2, 'peach'], [6, 2, 'peach'], [7, 2, 'peach'],
      [8, 3, 'twilight'], [9, 3, 'twilight'], [10, 3, 'twilight'],
      [11, 4, 'mint'], [12, 4, 'peach'], [13, 4, 'peach'],
      [14, 4, 'twilight'], [15, 4, 'twilight'],
    ])
  })

  it.each(levels)('solves level $id and calculates its par from the three-daisy optimal route', level => {
    expect(level.daisies).toHaveLength(3)
    const sticker = level.secretSticker!
    expect(sticker).toBeDefined()
    expect(['N', 'W']).toContain(sticker.side)
    const { x, y, z } = sticker
    expect(level.tiles).toContainEqual(expect.objectContaining({ x, y, z, kind: 'grass' }))
    const outside = sticker.side === 'N' ? { x, y, z: z - 1 } : { x: x - 1, y, z }
    expect(level.tiles).not.toContainEqual(expect.objectContaining(outside))
    const result = solveLevel(level)
    expect(result.canWin).toBe(true)
    expect(result.bestThreeDaisyMoves).not.toBeNull()
    expect(level.parMoves).toBe(result.bestThreeDaisyMoves! + (level.id === 1 ? 4 : 3))
    console.info(`第 ${level.id} 关 · 最短通关 ${result.bestWinMoves} 步 · 三花 ${result.bestThreeDaisyMoves} 步 · 推荐 ${level.parMoves} 步`)

    const shortestWin = play(createInitialState(level), ...result.bestWinActions!)
    expect(shortestWin.won).toBe(true)
    expect(shortestWin.moves).toBe(result.bestWinMoves)

    let allDaisies = createInitialState(level)
    for (const action of result.bestThreeDaisyActions!) {
      expect(allDaisies.won).toBe(false)
      allDaisies = play(allDaisies, action)
    }
    expect(allDaisies.collectedDaisies).toHaveLength(3)
    expect(allDaisies.won).toBe(true)
    expect(allDaisies.moves).toBe(result.bestThreeDaisyMoves)
  })

  it.each([3, 5, 6])('collects the third daisy before the first porch visit in level %i', id => {
    const level = levels[id - 1]!
    const { bestThreeDaisyActions } = solveLevel(level)
    let state = createInitialState(level)
    for (const action of bestThreeDaisyActions!.slice(0, -1)) {
      const result = applyAction(state, action)
      state = result.nextState
      expect(result.events).not.toContainEqual(expect.objectContaining({ type: 'win' }))
    }
    expect(state.collectedDaisies).toContain('daisy3')
    expect(state.collectedDaisies).toHaveLength(3)

    const { nextState, events } = applyAction(state, bestThreeDaisyActions!.at(-1)!)
    expect(events).toContainEqual(expect.objectContaining({ type: 'win' }))
    expect(nextState.piggy).toMatchObject(level.house.porch)
  })
})

describe('movement and snapshots', () => {
  it('walks across the locked porch, then climbs only on the defined ladder', () => {
    const start = createInitialState(levels[0]!)
    expect(isGoalOpen(start)).toBe(false)
    const blocked = stepDirection(start, 'N')
    expect(blocked.nextState).toBe(start)
    expect(blocked.events).toEqual([{ type: 'bump', dir: 'N' }])
    const porch = play(start, 'E')
    expect(porch.won).toBe(false)
    expect(porch.piggy).toMatchObject({ x: 0, y: 0, z: 0 })

    const switchStep = stepDirection(porch, 'E')
    expect(switchStep.events).toContainEqual(expect.objectContaining({ type: 'buttonPress', switchId: 'blue1', active: true }))
    expect(isGoalOpen(switchStep.nextState)).toBe(true)
    const unlocked = play(switchStep.nextState, 'E')
    expect(stepDirection(unlocked, 'S').nextState).toBe(unlocked)
    const climbing = stepDirection(switchStep.nextState, 'S')
    expect(climbing.events.map(event => event.type)).toEqual(['climb'])
    expect(climbing.nextState.piggy).toMatchObject({ x: 1, y: -1, z: 1 })
    expect(play(climbing.nextState, 'E', 'W', 'N')).toMatchObject({ collectedDaisies: ['daisy2'] })
    expect(start).toMatchObject({ moves: 0, collectedDaisies: [], switches: {} })
  })

  it('warps once per entry, allows manual return, and preserves the previous snapshot', () => {
    const state = play(createInitialState(levels[0]!), 'E', 'E', 'E')
    const warp = stepDirection(state, 'N')
    expect(warp.events.map(event => event.type)).toEqual(['hop', 'warp'])
    expect(warp.nextState.piggy).toMatchObject({ x: -3, y: 1, z: -2 })
    expect(warp.nextState.moves).toBe(state.moves + 1)
    const returned = usePipeAtCurrentTile(warp.nextState)
    expect(returned.events.map(event => event.type)).toEqual(['warp'])
    expect(returned.nextState.piggy).toMatchObject({ x: 2, y: 0, z: -1 })
    expect(returned.nextState.moves).toBe(warp.nextState.moves + 1)
    expect(state.piggy).toEqual({ x: 2, y: 0, z: 0, facing: 'E' })
  })

  it('holds an amber bridge open by crate occupancy and supports an occupant after release', () => {
    const level = levels[2]!
    const leftBridge = level.tiles.find(tile => tile.kind === 'bridge' && tile.x === 1)
    expect(leftBridge?.kind).toBe('bridge')
    if (leftBridge?.kind !== 'bridge') throw new Error('Missing bridge fixture')

    const initial = createInitialState(level)
    const pigOnPlate = play(initial, 'S', 'E', 'E')
    expect(isSwitchActive(pigOnPlate, 'hold1')).toBe(true)
    expect(isBridgeOpen(pigOnPlate, leftBridge)).toBe(true)
    const pigLeaves = stepDirection(pigOnPlate, 'N')
    expect(pigLeaves.events).toContainEqual({ type: 'bridgeChange', switchId: 'hold1', active: false })
    expect(isSwitchActive(pigLeaves.nextState, 'hold1')).toBe(false)

    const beforePush = play(initial, 'E', 'N', 'E')
    const { nextState, events } = stepDirection(beforePush, 'S')
    expect(events.map(event => event.type)).toEqual(['hop', 'push', 'buttonPress', 'bridgeChange'])
    expect(beforePush.crates).toEqual([{ x: 0, y: 0, z: 0 }])
    expect(nextState.crates).toEqual([{ x: 0, y: 0, z: 1 }])
    expect(isSwitchActive(nextState, 'hold1')).toBe(true)
    expect(isBridgeOpen(play(nextState, 'E'), leftBridge)).toBe(true)

    const strandedCrate: Position = { x: 1, y: 0, z: 0 }
    const afterRelease = { ...initial, crates: [strandedCrate], piggy: { x: 2, y: 0, z: 0, facing: 'W' as const } }
    expect(isSwitchActive(afterRelease, 'hold1')).toBe(false)
    expect(isBridgeOpen(afterRelease, leftBridge)).toBe(true)
    const offBridge = play(afterRelease, 'W', 'W')
    expect(isBridgeOpen(offBridge, leftBridge)).toBe(false)
  })

  it('keeps a crate out of pipe mouths and off ladder endpoints', () => {
    const state = createInitialState(levels[4]!)
    const beforeLadder = play(state, 'N')
    expect(stepDirection(beforeLadder, 'E').nextState).toBe(beforeLadder)
    expect(beforeLadder.crates).toEqual([{ x: -1, y: 0, z: 0 }])

    const beforePipe: GameState = {
      ...state,
      piggy: { x: -1, y: 0, z: 0, facing: 'E' },
      crates: [{ x: 0, y: 0, z: 0 }],
    }
    expect(stepDirection(beforePipe, 'E').nextState).toBe(beforePipe)
  })

  it('swaps the initially open and initially closed bridges with each toggle', () => {
    const initial = createInitialState(levels[3]!)
    const bridges = initial.level.tiles.filter(tile => tile.kind === 'bridge')
    expect(bridges.map(tile => isBridgeOpen(initial, tile))).toEqual([true, false])
    const toggled = play(initial, 'S')
    expect(bridges.map(tile => isBridgeOpen(toggled, tile))).toEqual([false, true])
    expect(bridges.map(tile => isBridgeOpen(play(toggled, 'N', 'S'), tile))).toEqual([true, false])
  })

  it('can end a click route at a pipe mouth but cannot route through the pipe', () => {
    const initial = createInitialState(levels[0]!)
    expect(findWalkPath(initial, 2, 0, -1)).toEqual(['E', 'E', 'E', 'N'])
    expect(findWalkPath(initial, -2, 1, -2)).toBeNull()
    expect(findWalkPath(initial, 2, -1, 1)).toEqual(['E', 'E', 'S', 'E'])

    const crateLevel = createInitialState(levels[2]!)
    expect(findWalkPath(crateLevel, -1, 0, 0)).toBeNull()
    expect(findWalkPath(crateLevel, 0, 0, 0)).toEqual(['S', 'E', 'E', 'N'])
  })
})

function cell(x: number, z = 0): Position {
  return { x, y: 0, z }
}

function canWinWithout(level: LevelDef, usesRequiredMechanism: (events: readonly GameEvent[]) => boolean): boolean {
  const initial = createInitialState(level)
  const actions: GameAction[] = [...directions, 'warp', 'descend', 'switch']
  for (const bridge of level.illusionBridges) actions.push(`align:${bridge.id}`)
  const queue = [initial]
  const visited = new Set([searchStateKey(initial)])
  for (const state of queue) {
    if (state.won) return true
    for (const action of actions) {
      const { nextState, events } = applyAction(state, action)
      if (nextState === state || usesRequiredMechanism(events)) continue
      const key = searchStateKey(nextState)
      if (visited.has(key)) continue
      visited.add(key)
      queue.push(nextState)
    }
  }
  return false
}

describe('automatic movement and dynamic terrain', () => {
  it('launches the pig and resolves the destination plate in the same move', () => {
    const westIsland = play(createInitialState(levels[6]!), 'S', 'E', 'E', 'N')
    const { nextState, events } = stepDirection(westIsland, 'E')
    expect(nextState.moves).toBe(westIsland.moves + 1)
    expect(nextState.piggy).toMatchObject(cell(2))
    expect(nextState.crates).toEqual(westIsland.crates)
    expect(events.find(event => event.type === 'spring')).toMatchObject({ entity: 'piggy', from: cell(0), to: cell(2) })
    expect(isSwitchActive(nextState, 'holdBridge7')).toBe(true)
    expect(isSwitchActive(westIsland, 'holdBridge7')).toBe(false)
    expect(findWalkPath(westIsland, 2, 0, 0)).toEqual(['E'])
    expect(findWalkPath(westIsland, 2, 0, 1)).toBeNull()
  })

  it('launches a pushed crate onto a hold plate before the pig occupies the old crate tile', () => {
    const beforePush = play(createInitialState(levels[6]!), 'E')
    const { nextState, events } = stepDirection(beforePush, 'E')
    expect(nextState.piggy).toMatchObject(cell(-1))
    expect(nextState.crates).toEqual([cell(2)])
    expect(events.map(event => event.type)).toEqual(['push', 'spring', 'buttonPress', 'bridgeChange', 'hop'])
    expect(events[1]).toMatchObject({ entity: 'crate', crateIndex: 0, from: cell(0), to: cell(2) })
    expect(isSwitchActive(nextState, 'holdBridge7')).toBe(true)
    expect(beforePush.crates).toEqual([cell(-1)])
  })

  it('breaks crumble on departure and restores the tile from the history snapshot', () => {
    const start = createInitialState(levels[7]!)
    const history = [start, play(start, 'E')]
    const onWafer = history.at(-1)!
    expect(onWafer.brokenTiles).toEqual([])
    const { nextState, events } = stepDirection(onWafer, 'E')
    const wafer = cell(-1, 1)
    expect(events).toContainEqual(expect.objectContaining({ type: 'crumble', position: expect.objectContaining(wafer) }))
    expect(nextState.brokenTiles).toEqual([positionKey(wafer)])
    expect(stepDirection(nextState, 'W')).toEqual({ nextState, events: [{ type: 'bump', dir: 'W' }] })
    expect(findWalkPath(start, wafer)).toEqual(['E'])
    expect(findWalkPath(start, 0, 0, 1)).toBeNull()
    expect(findWalkPath(onWafer, 0, 0, 1)).toEqual(['E'])
    expect(findWalkPath(onWafer, 1, 0, 1)).toBeNull()

    const restored = history.pop()!
    expect(restored.brokenTiles).toEqual([])
    expect(restored.piggy).toMatchObject(wafer)
    expect(stepDirection(restored, 'E').nextState).toEqual(nextState)
  })

  it('stops a pig sliding into a crate without pushing the crate or spending a second move', () => {
    const start = createInitialState(levels[8]!)
    const state: GameState = { ...start, piggy: { ...cell(-2), facing: 'E' }, crates: [cell(1)] }
    const { nextState, events } = stepDirection(state, 'E')
    expect(nextState.piggy).toMatchObject(cell(0))
    expect(nextState.moves).toBe(1)
    expect(nextState.crates).toEqual(state.crates)
    expect(events.find(event => event.type === 'slide')).toStrictEqual({
      type: 'slide', entity: 'piggy', from: { ...cell(-1), facing: 'E' }, to: cell(0), path: [cell(0)],
    })
  })

  it('collects a flower and opens a bridge on an ice tile traversed mid-slide', () => {
    const base = levels[8]!
    const level: LevelDef = {
      ...base, start: { ...cell(0), facing: 'E' }, crates: [],
      tiles: [
        { ...cell(0), kind: 'grass' }, { ...cell(1), kind: 'ice' }, { ...cell(2), kind: 'ice' },
        { ...cell(3), kind: 'bridge', switchId: 'icePlate', initialOpen: false, axis: 'X' },
      ],
      buttons: [{ ...cell(2), kind: 'hold', switchId: 'icePlate' }], daisies: [{ ...cell(2), id: 'iceFlower' }],
    }
    const state = createInitialState(level)
    const { nextState, events } = stepDirection(state, 'E')
    expect(nextState.piggy).toMatchObject(cell(3))
    expect(nextState.collectedDaisies).toEqual(['iceFlower'])
    expect(isSwitchActive(nextState, 'icePlate')).toBe(false)
    expect(events.filter(event => event.type === 'buttonPress').map(event => event.active)).toEqual([true, false])
    expect(events).toContainEqual({ type: 'bridgeChange', switchId: 'icePlate', active: true })
  })

  it('follows the pad direction on ice and can slide onto a second spring', () => {
    const base = levels[8]!
    const level: LevelDef = {
      ...base, start: { ...cell(0), facing: 'E' }, crates: [], buttons: [], daisies: [],
      tiles: [
        { ...cell(0), kind: 'grass' }, { ...cell(1), kind: 'grass' }, { ...cell(3, 1), kind: 'ice' },
        { ...cell(3, 2), kind: 'grass' }, { ...cell(5), kind: 'grass' },
      ],
      springs: [{ ...cell(1), dir: 'S', target: cell(3, 1) }, { ...cell(3, 2), dir: 'E', target: cell(5) }],
    }
    const { nextState, events } = stepDirection(createInitialState(level), 'E')
    expect(nextState.piggy).toMatchObject(cell(5))
    expect(events.map(event => event.type)).toEqual(['hop', 'spring', 'slide', 'spring'])
  })

  it('rotates west through north, east, and south before returning west', () => {
    expect([0, 1, 2, 3, 4].map(turns => rotateOffsetCW(-1, 0, turns))).toEqual([
      [-1, 0], [0, -1], [1, 0], [0, 1], [-1, 0],
    ])
    expect(getTurntableArmPositions(levels[9]!.turntables[0]!, 1)).toEqual([cell(0, -1), cell(-1)])
  })

  it('carries the crate clockwise from the west arm to the north arm and restores the old rotation on undo', () => {
    const before = play(createInitialState(levels[9]!), 'E')
    const { nextState, events } = stepDirection(before, 'S')
    expect(events).toContainEqual({
      type: 'rotate', turntableId: 'gear1', fromRotation: 0, toRotation: 1,
      movedCrates: [{ crateIndex: 0, from: cell(-1), to: cell(0, -1) }],
    })
    expect(nextState.turntableRotations).toEqual({ gear1: 1 })
    expect(nextState.crates).toEqual([cell(0, -1)])
    expect(before.turntableRotations).toEqual({ gear1: 0 })
    expect(before.crates).toEqual([cell(-1)])
    expect(stepDirection(before, 'S').nextState).toEqual(nextState)
  })
})

describe('chapter four mechanisms', () => {
  it('lets the buddy hold the bridge and support the piggy on the way to the high porch', () => {
    const level = levels[10]!
    const initial = createInitialState(level)
    const holding = play(initial, 'switch', 'E', 'E', 'N')
    expect(holding.moves).toBe(3)
    expect(holding.collectedDaisies).toEqual(['daisy1'])
    expect(isSwitchActive(holding, 'coop1')).toBe(true)
    expect(holding.switches.coop1).toBeUndefined()

    const belowBridge = play(holding, 'switch', 'E')
    const stacked = stepDirection(belowBridge, 'E')
    expect(stacked.nextState.piggy).toMatchObject({ x: 0, y: 1, z: 0 })
    expect(stacked.events).toContainEqual(expect.objectContaining({ type: 'piggyback', actor: 'piggy' }))
    const stackedBuddy = play(stacked.nextState, 'switch')
    expect(stepDirection(stackedBuddy, 'S')).toEqual({ nextState: stackedBuddy, events: [{ type: 'bump', dir: 'S' }] })

    const latched = play(stackedBuddy, 'switch', 'E', 'E', 'S')
    expect(latched.switches.coop1).toBe(true)
    const reunited = play(latched, 'switch', 'E', 'E', 'E')
    expect(reunited.buddy).toMatchObject(cell(3))
    expect(reunited.collectedDaisies).toEqual(['daisy1', 'daisy2'])
    expect(isSwitchActive(reunited, 'coop1')).toBe(true)
    expect(play(reunited, 'switch', 'N', 'E', 'E', 'E')).toMatchObject({
      collectedDaisies: ['daisy1', 'daisy2', 'daisy3'], won: true,
    })
    expect(initial).toMatchObject({ buddy: level.buddyStart, activeActor: 'piggy', moves: 0, switches: {} })

    const buddyAtGoal = play({ ...initial, buddy: { x: 4, y: 1, z: 0, facing: 'E' } }, 'switch', 'E')
    expect(buddyAtGoal.buddy).toMatchObject(level.house.porch)
    expect(buddyAtGoal.won).toBe(false)
  })

  it('sends the crate through the conveyor and gated geyser in one push and permits a manual descent', () => {
    const level = levels[11]!
    const initial = createInitialState(level)
    const geyser = level.geysers[0]!
    const upper = { x: 0, y: 1, z: 0 }
    expect(isGeyserActive(initial, geyser)).toBe(false)
    const unpowered = stepDirection(initial, 'E')
    expect(unpowered.nextState.crates).toEqual([cell(0)])
    expect(unpowered.events.some(event => event.type === 'geyser')).toBe(false)

    const powered = play(initial, 'S', 'E', 'E')
    expect(isGeyserActive(powered, geyser)).toBe(true)
    const beforePush = play(powered, 'W', 'W', 'N')
    const { nextState, events } = stepDirection(beforePush, 'E')
    expect(nextState.moves).toBe(beforePush.moves + 1)
    expect(nextState.crates).toEqual([upper])
    expect(events.filter(event => event.type === 'conveyor' || event.type === 'geyser')).toMatchObject([
      { type: 'conveyor', entity: 'crate', from: cell(-1), to: cell(0), path: [cell(0)] },
      { type: 'geyser', entity: 'crate', from: cell(0), to: upper },
    ])
    const beforePlate = play(nextState, 'N', 'E', 'S')
    const ontoPlate = play(beforePlate, 'E')
    expect(ontoPlate.crates).toEqual([{ x: 1, y: 1, z: 0 }])
    expect(ontoPlate.piggy).toMatchObject(upper)
    expect(isSwitchActive(ontoPlate, 'skyBridge')).toBe(true)
    expect(isSwitchActive(nextState, 'skyBridge')).toBe(false)
    expect(play(ontoPlate, 'N').piggy).toMatchObject({ x: 0, y: 1, z: -1 })
    expect(play(ontoPlate, 'N', 'N', 'E')).toMatchObject({ won: true, collectedDaisies: ['daisy1', 'daisy3'] })

    const playerLift = stepDirection(powered, 'N')
    expect(playerLift.nextState.piggy).toMatchObject(upper)
    expect(playerLift.events).toContainEqual(expect.objectContaining({ type: 'geyser', entity: 'piggy' }))
    const pigOnPlate = play(playerLift.nextState, 'E')
    expect(isSwitchActive(pigOnPlate, 'skyBridge')).toBe(true)
    expect(stepDirection(pigOnPlate, 'N').nextState).toBe(pigOnPlate)
    const afterRelease = play(pigOnPlate, 'W')
    expect(isSwitchActive(afterRelease, 'skyBridge')).toBe(false)
    expect(stepDirection(afterRelease, 'N').nextState).toBe(afterRelease)

    const descended = play(playerLift.nextState, 'descend')
    expect(descended.piggy).toMatchObject(cell(0))
    expect(applyAction(descended, 'descend').nextState).toBe(descended)

    const cloudOnly = { ...level, tiles: level.tiles.filter(tile => positionKey(tile) !== positionKey(upper)) }
    const unpoweredCloud = {
      ...createInitialState(cloudOnly), piggy: { x: -1, y: 1, z: 0, facing: 'E' as const },
    }
    expect(stepDirection(unpoweredCloud, 'E').nextState).toBe(unpoweredCloud)
    const poweredCloud = { ...unpoweredCloud, switches: { valve1: true } }
    expect(play(poweredCloud, 'E').piggy).toMatchObject(upper)
  })

  it('advances the duck once per move and opens the bridge while the duck stands on its plate', () => {
    const level = levels[12]!
    const bridge = level.tiles.find(tile => tile.kind === 'bridge')!
    const initial = createInitialState(level)
    const duck = initial.ducks[0]!
    const beforeBlocked = { ...initial, piggy: { ...cell(-2), facing: 'N' as const } }
    expect(stepDirection(beforeBlocked, 'N').nextState).toBe(beforeBlocked)
    expect(applyAction(initial, 'switch').nextState).toBe(initial)

    const firstMove = play(initial, 'E')
    const onPlate = stepDirection(firstMove, 'E')
    expect(onPlate.events).toContainEqual(expect.objectContaining({
      type: 'duckMove', id: duck.id, dir: 'E', turned: false,
      from: expect.objectContaining(cell(-1, -1)), to: expect.objectContaining(cell(0, -1)),
    }))
    expect(onPlate.events).toContainEqual({ type: 'bridgeChange', switchId: 'duckBridge', active: true })
    expect(isBridgeOpen(onPlate.nextState, bridge)).toBe(true)

    const atWall = play(onPlate.nextState, 'E')
    const turned = stepDirection(atWall, 'E')
    expect(turned.nextState.ducks).toMatchObject([{ ...cell(1, -1), dir: 'W' }])
    expect(turned.events).toContainEqual(expect.objectContaining({ type: 'duckMove', id: duck.id, turned: true }))
    expect(isBridgeOpen(turned.nextState, bridge)).toBe(false)
    expect(stepDirection(turned.nextState, 'E').nextState).toBe(turned.nextState)

    const ready = play(turned.nextState, 'W', 'E', 'W', 'E', 'W', 'E')
    expect(isSwitchActive(ready, 'duckBridge')).toBe(true)
    const crossing = play(ready, 'E')
    expect(isSwitchActive(crossing, 'duckBridge')).toBe(false)
    expect(isBridgeOpen(crossing, bridge)).toBe(true)
    expect(isBridgeOpen(play(crossing, 'E'), bridge)).toBe(false)
    expect(initial.ducks).toMatchObject([{ ...cell(-2, -1), id: duck.id, dir: 'E' }])
  })

  it('pushes a magnetic component onto both plates and rejects a partially blocked translation', () => {
    const level = levels[13]!
    const initial = createInitialState(level)
    expect(initial.crates).toEqual([{ ...cell(-2, -1), magnetic: true }, { ...cell(-1), magnetic: true }])
    const before = play(initial, 'N')
    const snapped = stepDirection(before, 'E')
    expect(snapped.events).toContainEqual({ type: 'magnetSnap', indices: [0, 1] })
    expect(snapped.nextState.crates).toEqual([{ ...cell(-1, -1), magnetic: true }, { ...cell(-1), magnetic: true }])

    const atEastEdge = play(snapped.nextState, 'E', 'E')
    expect(isSwitchActive(atEastEdge, 'magA')).toBe(true)
    expect(isSwitchActive(atEastEdge, 'magB')).toBe(false)
    expect(stepDirection(atEastEdge, 'E')).toEqual({ nextState: atEastEdge, events: [{ type: 'bump', dir: 'E' }] })

    const northOfCrates = play(atEastEdge, 'N', 'E')
    const pushed = stepDirection(northOfCrates, 'S')
    expect(pushed.nextState.moves).toBe(northOfCrates.moves + 1)
    expect(pushed.events.some(event => event.type === 'magnetSnap')).toBe(false)
    expect(pushed.nextState.crates).toEqual([{ ...cell(1), magnetic: true }, { ...cell(1, 1), magnetic: true }])
    expect(pushed.events.filter(event => event.type === 'push')).toHaveLength(2)
    expect(isSwitchActive(pushed.nextState, 'magA')).toBe(true)
    expect(isSwitchActive(pushed.nextState, 'magB')).toBe(true)
    expect(play(pushed.nextState, 'E', 'E', 'E', 'E').won).toBe(true)

    const connected: GameState = {
      ...snapped.nextState,
      crates: [...snapped.nextState.crates, { ...cell(-1, 1), magnetic: true }],
    }
    const translated = stepDirection(connected, 'E')
    expect(translated.nextState.crates).toEqual([
      { ...cell(0, -1), magnetic: true }, { ...cell(0), magnetic: true }, { ...cell(0, 1), magnetic: true },
    ])
    expect(translated.events.filter(event => event.type === 'push')).toHaveLength(3)
  })

  it('requires pushing the crate onto the cloud plate to win level 12', () => {
    const level = levels[11]!
    const plate = { x: 1, y: 1, z: 0 }
    expect(canWinWithout(level, events => events.some(event =>
      event.type === 'push' && samePosition(event.to, plate)))).toBe(false)
  })

  it('requires a single magnetic group push onto both plates to win level 14', () => {
    const level = levels[13]!
    const plates = [cell(1), cell(1, 1)]
    expect(canWinWithout(level, events => plates.every(plate => events.some(event =>
      event.type === 'push' && samePosition(event.to, plate))))).toBe(false)
  })

  it('aligns a bridge without spending a move and allows crossing in both directions', () => {
    const level = levels[14]!
    expect(level.illusionBridges).toHaveLength(2)
    const bridge = level.illusionBridges[0]!
    const atBridge = play(createInitialState(level), 'E', 'N')
    expect(atBridge.piggy).toMatchObject(bridge.a)
    expect(findWalkPath(atBridge, bridge.b)).toBeNull()
    expect(stepDirection(atBridge, 'E').nextState).toBe(atBridge)

    const aligned = play(atBridge, `align:${bridge.id}`)
    expect(aligned.alignedIllusions).toEqual([bridge.id])
    expect(atBridge.alignedIllusions).toEqual([])
    const cameraAligned = setAlignedIllusions(atBridge, [bridge.id])
    expect(cameraAligned.moves).toBe(atBridge.moves)
    expect(cameraAligned.alignedIllusions).toEqual(aligned.alignedIllusions)
    const secondBridge = level.illusionBridges[1]!
    expect(play(aligned, `align:${secondBridge.id}`).alignedIllusions).toEqual([secondBridge.id])
    const route = findWalkPath(aligned, bridge.b)
    expect(route).toHaveLength(1)
    const crossed = stepDirection(aligned, route![0]!)
    expect(crossed.nextState.piggy).toMatchObject(bridge.b)
    expect(crossed.nextState.moves).toBe(aligned.moves + 1)
    expect(crossed.events).toContainEqual(expect.objectContaining({
      type: 'illusionCross', bridgeId: bridge.id, actor: 'piggy', from: expect.objectContaining(bridge.a), to: bridge.b,
    }))
    expect(play(crossed.nextState, 'W').piggy).toMatchObject(bridge.a)
    const released = play(crossed.nextState, `align:${bridge.id}`)
    expect(released.alignedIllusions).toEqual([])
    expect(stepDirection(released, 'W').nextState).toBe(released)
  })
})

describe('hints from a partially played state', () => {
  it('chooses a zero-cost alignment over a route with the same action count and more moves', () => {
    const a = cell(0)
    const porch: Position = { x: 1, y: 1, z: 0 }
    const spring = cell(1, -1)
    const level: LevelDef = {
      ...levels[14]!,
      start: { ...a, facing: 'E' },
      house: { centerX: 1, y: 1, centerZ: 1, porch },
      tiles: [a, cell(0, -1), spring, porch].map(position => ({ ...position, kind: 'grass' })),
      buttons: [], daisies: [], springs: [{ ...spring, dir: 'S', target: porch }],
      illusionBridges: [{ id: 'shortcut', a, b: porch, targetAzimuthDeg: 45, toleranceDeg: 18 }],
    }
    const state = createInitialState(level)
    expect(play(state, 'N', 'E')).toMatchObject({ moves: 2, won: true })
    expect(solveFromState(state)).toMatchObject({
      bestWinMoves: 1, bestWinActions: ['align:shortcut', 'E'], bestFirstAction: 'align:shortcut',
    })
  })

  it('returns remaining moves and resolves tied routes by direction order', () => {
    const base = levels[0]!
    const level: LevelDef = {
      ...base, start: { ...cell(0), facing: 'E' }, buttons: [], ladders: [], pipes: [],
      house: { centerX: 1, y: 0, centerZ: -1, porch: cell(1, -1) },
      tiles: [cell(0), cell(0, -1), cell(1), cell(1, -1)].map(position => ({ ...position, kind: 'grass' })),
    }
    const state = { ...createInitialState(level), moves: 10, collectedDaisies: level.daisies.map(daisy => daisy.id) }
    const result = solveFromState(state)
    expect(result.bestWinMoves).toBe(2)
    expect(result.bestThreeDaisyMoves).toBe(2)
    expect(result.bestFirstAction).toBe('N')
    expect(result.bestThreeDaisyFirstAction).toBe('N')
    expect(result.bestThreeDaisyActions).toEqual(['N', 'E'])
    expect(solveFromState(state, 1)).toMatchObject({ canWin: false, bestFirstAction: null, bestThreeDaisyFirstAction: null })
  })
})
