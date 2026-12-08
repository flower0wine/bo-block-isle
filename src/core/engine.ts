import type {
  Actor,
  BridgeTileDef,
  ButtonDef,
  Cardinal,
  GameAction,
  GameEvent,
  GameState,
  GeyserDef,
  LevelDef,
  Piggy,
  PipeDef,
  Position,
  Rotation,
  SpringDef,
  StepResult,
  TileDef,
  TurntableDef,
} from './types'

export const directions = ['N', 'E', 'S', 'W'] as const

const offsets: Record<Cardinal, readonly [number, number]> = {
  N: [0, -1],
  E: [1, 0],
  S: [0, 1],
  W: [-1, 0],
}

export function positionKey({ x, y, z }: Position): string {
  return `${x},${y},${z}`
}

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z
}

function adjacent({ x, y, z }: Position, dir: Cardinal): Position {
  const [dx, dz] = offsets[dir]
  return { x: x + dx, y, z: z + dz }
}

export function rotateOffsetCW(dx: number, dz: number, steps: number): [number, number] {
  const rotation = ((Math.trunc(steps) % 4) + 4) % 4
  for (let quarter = 0; quarter < rotation; quarter++) [dx, dz] = [dz === 0 ? 0 : -dz, dx]
  return [dx, dz]
}

export function getTurntableArmPositions({ pivot, arms }: TurntableDef, rotation: number): Position[] {
  return arms.map(([dx, dz]) => {
    const [x, z] = rotateOffsetCW(dx, dz, rotation)
    return { x: pivot.x + x, y: pivot.y, z: pivot.z + z }
  })
}

export const turntableArmPositions = getTurntableArmPositions

function actorAt(state: GameState, position: Position): boolean {
  return samePosition(state.piggy, position) || (state.buddy !== undefined && samePosition(state.buddy, position))
}

function nonCrateOccupied(state: GameState, position: Position): boolean {
  return actorAt(state, position) || state.ducks.some(duck => samePosition(duck, position))
}

function occupied(state: GameState, position: Position): boolean {
  return nonCrateOccupied(state, position) || state.crates.some(crate => samePosition(crate, position))
}

function activePiggy(state: GameState): Piggy {
  return state[state.activeActor] ?? state.piggy
}

function otherPiggy(state: GameState): Piggy | undefined {
  return state.activeActor === 'piggy' ? state.buddy : state.piggy
}

function onHead(top: Position | undefined, base: Position): boolean {
  return top !== undefined && top.x === base.x && top.z === base.z && top.y === base.y + 1
}

export function isButtonPressed(state: GameState, button: ButtonDef): boolean {
  if (button.kind === 'hold') return occupied(state, button)
  if (button.kind === 'rotate') return actorAt(state, button)
  return state.switches[button.switchId] === true
}

export function isSwitchActive(state: GameState, switchId: string): boolean {
  return state.switches[switchId] === true || state.level.buttons.some(button =>
    button.kind === 'hold' && button.switchId === switchId && isButtonPressed(state, button))
}

export function isGeyserActive(state: GameState, geyser: GeyserDef): boolean {
  return geyser.switchId === undefined || isSwitchActive(state, geyser.switchId)
}

export function isBridgeOpen(state: GameState, tile: BridgeTileDef): boolean {
  return tile.initialOpen !== isSwitchActive(state, tile.switchId) || occupied(state, tile)
}

export function isGoalOpen(state: GameState): boolean {
  const lock = state.level.house.requiredSwitchId
  return lock === undefined || isSwitchActive(state, lock)
}

export function createInitialState(level: LevelDef): GameState {
  return {
    level,
    piggy: { ...level.start },
    ...(level.buddyStart ? { buddy: { ...level.buddyStart } } : {}),
    activeActor: 'piggy',
    ducks: level.ducks.map(duck => ({ ...duck })),
    alignedIllusions: [],
    crates: level.crates.map(crate => ({ ...crate })),
    switches: {},
    collectedDaisies: [],
    brokenTiles: [],
    turntableRotations: Object.fromEntries(level.turntables.map(table => [table.id, table.initialRotation ?? 0])),
    moves: 0,
    won: false,
  }
}

interface BoardIndex {
  tiles: Map<string, TileDef>
  pipes: Map<string, PipeDef>
  springs: Map<string, SpringDef>
  geysers: Map<string, GeyserDef>
  ladderEnds: Set<string>
  bridges: readonly BridgeTileDef[]
  tables: Map<string, TurntableDef>
  facingAffectsMovement: boolean
}

const boards = new WeakMap<LevelDef, BoardIndex>()

function boardFor(level: LevelDef): BoardIndex {
  const existing = boards.get(level)
  if (existing) return existing

  const board = {
    tiles: new Map(level.tiles.map(tile => [positionKey(tile), tile])),
    pipes: new Map(level.pipes.map(pipe => [positionKey(pipe), pipe])),
    springs: new Map(level.springs.map(spring => [positionKey(spring), spring])),
    geysers: new Map(level.geysers.map(geyser => [positionKey(geyser), geyser])),
    ladderEnds: new Set(level.ladders.flatMap(ladder => [positionKey(ladder.upper), positionKey(ladder.lower)])),
    bridges: level.tiles.filter(tile => tile.kind === 'bridge'),
    tables: new Map(level.turntables.map(table => [table.id, table])),
    facingAffectsMovement: (level.pipes.length > 0 || level.geysers.length > 0) &&
      level.tiles.some(tile => tile.kind === 'ice'),
  }
  boards.set(level, board)
  return board
}

function rotationFor(state: GameState, table: TurntableDef): Rotation {
  return state.turntableRotations[table.id] ?? table.initialRotation ?? 0
}

function passable(state: GameState, position: Position): boolean {
  const key = positionKey(position)
  const tile = boardFor(state.level).tiles.get(key)
  if (!tile) {
    return state.level.geysers.some(geyser => geyser.x === position.x && geyser.z === position.z &&
      geyser.targetY === position.y && isGeyserActive(state, geyser)) ||
      state.level.turntables.some(table => samePosition(table.pivot, position) ||
      getTurntableArmPositions(table, rotationFor(state, table)).some(arm => samePosition(arm, position)))
  }
  switch (tile.kind) {
    case 'bridge': return isBridgeOpen(state, tile)
    case 'grass': return tile.walkable !== false && tile.prop !== 'tree_cube' && tile.prop !== 'logs_prop'
    case 'crumble': return !state.brokenTiles.includes(key)
    case 'ice':
    case 'conveyor': return true
  }
}

function movementDestination(state: GameState, dir: Cardinal): Position | undefined {
  const from = activePiggy(state)
  const other = otherPiggy(state)
  const flat = adjacent(from, dir)
  if (other && samePosition(flat, other)) {
    const top = { ...flat, y: other.y + 1 }
    return !occupied(state, top) && (!boardFor(state.level).tiles.has(positionKey(top)) || passable(state, top))
      ? top : undefined
  }
  if (other && onHead(from, other)) {
    if (passable(state, flat) && !occupied(state, flat)) return flat
    const ground = { ...flat, y: other.y }
    return passable(state, ground) && !occupied(state, ground) ? ground : undefined
  }
  if (passable(state, flat) && !nonCrateOccupied(state, flat)) return flat

  for (const { upper, lower } of state.level.ladders) {
    if (upper.y - lower.y !== 1) continue
    const other = samePosition(from, upper) ? lower : samePosition(from, lower) ? upper : undefined
    if (other?.x === flat.x && other.z === flat.z && passable(state, other) && !occupied(state, other)) return other
  }
  return undefined
}

function moveCrate(state: GameState, crateIndex: number, to: Position): GameState {
  return { ...state, crates: state.crates.map((crate, index) => index === crateIndex ? { ...crate, ...to } : crate) }
}

function moveActor(state: GameState, to: Position, facing = activePiggy(state).facing): GameState {
  const { x, y, z } = to
  return { ...state, [state.activeActor]: { x, y, z, facing } }
}

function rotateTurntable(state: GameState, turntableId: string, events: GameEvent[]): GameState {
  const board = boardFor(state.level)
  const table = board.tables.get(turntableId)
  if (!table) return state

  const fromRotation = rotationFor(state, table)
  const toRotation = ((fromRotation + 1) % 4) as Rotation
  const fromArms = getTurntableArmPositions(table, fromRotation)
  const toArms = getTurntableArmPositions(table, toRotation)
  const rotated = { ...state, turntableRotations: { ...state.turntableRotations, [turntableId]: toRotation } }
  const movedCrates: { crateIndex: number; from: Position; to: Position }[] = []
  const crates = state.crates.map((from, crateIndex) => {
    const arm = fromArms.findIndex(position => samePosition(from, position))
    if (arm === -1) return from
    const to = toArms[arm]!
    if (!samePosition(from, to)) movedCrates.push({ crateIndex, from, to })
    return { ...from, ...to }
  })
  const occupants = [state.piggy, ...(state.buddy ? [state.buddy] : []), ...state.ducks]
  if (occupants.some(position => passable(state, position) && !passable(rotated, position)) || new Set(crates.map(positionKey)).size < crates.length ||
    movedCrates.some(({ to }) => nonCrateOccupied(state, to) || board.pipes.has(positionKey(to)) || !passable(rotated, to))) {
    return state
  }

  events.push({ type: 'rotate', turntableId, fromRotation, toRotation, movedCrates })
  return { ...rotated, crates }
}

function settleArrival(before: GameState, arrived: GameState, events: GameEvent[], reserved?: Position): GameState {
  let nextState = arrived
  for (const button of arrived.level.buttons) {
    if (button.kind === 'hold') continue
    const wasActive = isButtonPressed(before, button)
    if (button.kind === 'rotate') {
      const active = isButtonPressed(nextState, button)
      if (active !== wasActive) {
        events.push({ type: 'buttonPress', switchId: button.switchId, active, position: button })
        if (active) nextState = rotateTurntable(nextState, button.turntableId, events)
      }
    } else if (actorAt(arrived, button) && !actorAt(before, button)) {
      const active = button.kind === 'latch' || !wasActive
      if (active !== wasActive) {
        nextState = { ...nextState, switches: { ...nextState.switches, [button.switchId]: active } }
        events.push({ type: 'buttonPress', switchId: button.switchId, active, position: button })
      }
    }
  }

  for (const button of arrived.level.buttons) {
    if (button.kind !== 'hold') continue
    const active = isButtonPressed(nextState, button)
    if (active !== isButtonPressed(before, button)) {
      events.push({ type: 'buttonPress', switchId: button.switchId, active, position: button })
    }
  }

  const board = boardFor(arrived.level)
  for (const position of [before.piggy, ...(before.buddy ? [before.buddy] : []), ...before.crates, ...arrived.crates, ...before.ducks]) {
    const key = positionKey(position)
    if (board.tiles.get(key)?.kind === 'crumble' && !occupied(nextState, position) &&
      !nextState.brokenTiles.includes(key) && !(reserved && samePosition(position, reserved))) {
      nextState = { ...nextState, brokenTiles: [...nextState.brokenTiles, key] }
      events.push({ type: 'crumble', position })
    }
  }

  const animatedSwitches = new Set<string>()
  for (const tile of board.bridges) {
    if (!animatedSwitches.has(tile.switchId) && isBridgeOpen(before, tile) !== isBridgeOpen(nextState, tile)) {
      animatedSwitches.add(tile.switchId)
      events.push({ type: 'bridgeChange', switchId: tile.switchId, active: isSwitchActive(nextState, tile.switchId) })
    }
  }

  for (const daisy of arrived.level.daisies) {
    if (actorAt(nextState, daisy) && !nextState.collectedDaisies.includes(daisy.id)) {
      const collectedDaisies = [...nextState.collectedDaisies, daisy.id]
      nextState = { ...nextState, collectedDaisies }
      events.push({ type: 'daisyCollect', id: daisy.id, position: daisy, count: collectedDaisies.length })
    }
  }
  return nextState
}

function reachedGoal(state: GameState): boolean {
  return samePosition(state.piggy, state.level.house.porch) && isGoalOpen(state)
}

function finishStep(state: GameState, events: GameEvent[]): StepResult {
  if (reachedGoal(state)) {
    events.push({ type: 'win' })
    return { nextState: { ...state, won: true }, events }
  }
  return { nextState: state.won ? { ...state, won: false } : state, events }
}

function pipeExit(state: GameState, entry: PipeDef): PipeDef | undefined {
  return state.level.pipes.find(pipe => pipe.pairId === entry.pairId && !samePosition(pipe, entry) &&
    passable(state, pipe) && !occupied(state, pipe))
}

function warp(state: GameState, entry: PipeDef, exit: PipeDef, events: GameEvent[]): GameState {
  events.push({ type: 'warp', from: entry, to: exit, pairId: entry.pairId })
  return settleArrival(state, moveActor(state, exit), events)
}

interface PushedCrate {
  readonly index: number
  readonly actorDestination: Position
}

function entityPosition(state: GameState, crate?: PushedCrate): Position {
  return crate ? state.crates[crate.index]! : activePiggy(state)
}

function entityEvent(state: GameState, crate?: PushedCrate) {
  return crate ? { entity: 'crate' as const, crateIndex: crate.index } : { entity: state.activeActor }
}

function canLand(state: GameState, to: Position, crate?: PushedCrate): boolean {
  return passable(state, to) && !occupied(state, to) && (!crate ||
    (!boardFor(state.level).pipes.has(positionKey(to)) && !samePosition(to, crate.actorDestination)))
}

function land(state: GameState, to: Position, events: GameEvent[], crate?: PushedCrate, facing?: Cardinal): GameState {
  const arrived = crate ? moveCrate(state, crate.index, to) : moveActor(state, to, facing)
  return settleArrival(state, arrived, events, crate?.actorDestination)
}

function slide(state: GameState, dir: Cardinal, events: GameEvent[], crate?: PushedCrate): GameState {
  const tiles = boardFor(state.level).tiles
  const from = entityPosition(state, crate)
  if (tiles.get(positionKey(from))?.kind !== 'ice') return state

  let nextState = state
  let to = from
  const path: Position[] = []
  const arrivals: GameEvent[] = []
  for (let distance = 0; distance < 16 && tiles.get(positionKey(to))?.kind === 'ice'; distance++) {
    const destination = adjacent(to, dir)
    if (!canLand(nextState, destination, crate)) break
    nextState = land(nextState, destination, arrivals, crate)
    to = destination
    path.push(to)
  }
  events.push({ type: 'slide', ...entityEvent(state, crate), from, to, path }, ...arrivals)
  return nextState
}

function resolveAutomaticMovement(
  state: GameState, dir: Cardinal, events: GameEvent[], crate?: PushedCrate, descended?: GeyserDef,
): GameState {
  const board = boardFor(state.level)
  let nextState = slide(state, dir, events, crate)
  let jumps = 0
  let distance = 0
  const usedGeysers = new Set<GeyserDef>(descended ? [descended] : [])
  while (crate || !reachedGoal(nextState)) {
    const from = entityPosition(nextState, crate)
    const key = positionKey(from)
    const geyser = board.geysers.get(key)
    if (geyser && !usedGeysers.has(geyser) && isGeyserActive(nextState, geyser)) {
      const to = { x: geyser.x, y: geyser.targetY, z: geyser.z }
      if (canLand(nextState, to, crate)) {
        usedGeysers.add(geyser)
        events.push({ type: 'geyser', ...entityEvent(state, crate), from, to })
        nextState = slide(land(nextState, to, events, crate), dir, events, crate)
        continue
      }
    }

    const tile = board.tiles.get(key)
    if (tile?.kind === 'conveyor' && distance < 12) {
      const path: Position[] = []
      const arrivals: GameEvent[] = []
      let to = from
      let belt = tile
      while (distance < 12) {
        const destination = adjacent(to, belt.dir)
        if (!canLand(nextState, destination, crate)) break
        dir = belt.dir
        nextState = land(nextState, destination, arrivals, crate)
        to = destination
        path.push(to)
        distance++
        const nextBelt = board.tiles.get(positionKey(to))
        if (nextBelt?.kind !== 'conveyor' || board.geysers.has(positionKey(to)) || (!crate && reachedGoal(nextState))) break
        belt = nextBelt
      }
      if (path.length > 0) {
        events.push({ type: 'conveyor', ...entityEvent(state, crate), from, to, path }, ...arrivals)
        nextState = slide(nextState, dir, events, crate)
        continue
      }
    }

    const spring = board.springs.get(key)
    if (!spring || jumps >= 6 || !canLand(nextState, spring.target, crate)) break
    const { x, y, z, dir: launchDirection, target: to } = spring
    events.push({ type: 'spring', ...entityEvent(state, crate), from, to, pad: { x, y, z } })
    nextState = land(nextState, to, events, crate, launchDirection)
    if (!crate && reachedGoal(nextState)) break
    dir = launchDirection
    nextState = slide(nextState, dir, events, crate)
    jumps++
  }
  return nextState
}

const opposite: Record<Cardinal, Cardinal> = { N: 'S', E: 'W', S: 'N', W: 'E' }

function finishMove(state: GameState, events: GameEvent[]): StepResult {
  let nextState = { ...state, moves: state.moves + 1 }
  if (!reachedGoal(nextState)) {
    for (const [index, from] of nextState.ducks.entries()) {
      const ahead = adjacent(from, from.dir)
      const turned = !passable(nextState, ahead) || occupied(nextState, ahead) ||
        boardFor(state.level).pipes.has(positionKey(ahead))
      const dir = turned ? opposite[from.dir] : from.dir
      const to: Position = turned ? { x: from.x, y: from.y, z: from.z } : ahead
      const ducks = nextState.ducks.map((duck, i) => i === index ? { ...duck, ...to, dir } : duck)
      events.push({ type: 'duckMove', id: from.id, from, to, dir, turned })
      nextState = settleArrival(nextState, { ...nextState, ducks }, events)
    }
  }
  return finishStep(nextState, events)
}

function magneticNeighbors(a: Position, b: Position): boolean {
  return a.y === b.y && Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1
}

function crateGroup(state: GameState, index: number): Set<number> {
  const group = new Set([index])
  if (state.crates[index]!.magnetic) {
    for (const member of group) {
      const from = state.crates[member]!
      state.crates.forEach((crate, i) => {
        if (crate.magnetic && magneticNeighbors(from, crate)) group.add(i)
      })
    }
  }
  return group
}

function snapAfterPush(before: GameState, after: GameState, events: GameEvent[]): void {
  const indices = new Set<number>()
  after.crates.forEach((crate, i) => {
    if (!crate.magnetic) return
    after.crates.forEach((other, j) => {
      if (j > i && other.magnetic && magneticNeighbors(crate, other) &&
        !magneticNeighbors(before.crates[i]!, before.crates[j]!)) {
        indices.add(i)
        indices.add(j)
      }
    })
  })
  if (indices.size > 0) events.push({ type: 'magnetSnap', indices: [...indices].sort((a, b) => a - b) })
}

type CratePush = Extract<GameEvent, { type: 'push' }>

function planPush(state: GameState, index: number, dir: Cardinal): CratePush[] | undefined {
  const board = boardFor(state.level)
  const group = crateGroup(state, index)
  const pushes = [...group].map(crateIndex => {
    const from = state.crates[crateIndex]!
    return { type: 'push' as const, crateIndex, from, to: adjacent(from, dir) }
  })
  for (const { to } of pushes) {
    const key = positionKey(to)
    if (!passable(state, to) || nonCrateOccupied(state, to) || board.pipes.has(key) ||
      (!state.crates[index]!.magnetic && board.ladderEnds.has(key)) ||
      state.crates.some((crate, i) => !group.has(i) && samePosition(crate, to))) return undefined
  }
  return pushes
}

function pushCrates(
  state: GameState, pushes: readonly CratePush[], dir: Cardinal, hop: Extract<GameEvent, { to: Position }>, events: GameEvent[],
): GameState {
  const board = boardFor(state.level)
  const crates = [...state.crates]
  for (const { crateIndex, to } of pushes) crates[crateIndex] = { ...crates[crateIndex]!, ...to }
  const pushed = { ...state, crates }
  const automatic = pushes.filter(({ to }) => {
    const key = positionKey(to)
    const kind = board.tiles.get(key)?.kind
    return kind === 'ice' || kind === 'conveyor' || board.geysers.has(key) || board.springs.has(key)
  })

  let nextState: GameState
  if (automatic.length > 0) {
    // Reserve the vacated cell for the actor while the crates resolve their landings.
    events.push(...pushes)
    let landed = settleArrival(state, pushed, events, hop.to)
    for (const { crateIndex } of automatic) {
      landed = resolveAutomaticMovement(landed, dir, events, { index: crateIndex, actorDestination: hop.to })
    }
    events.push(hop)
    nextState = land(landed, hop.to, events, undefined, dir)
  } else {
    events.push(hop, ...pushes)
    nextState = settleArrival(state, moveActor(pushed, hop.to, dir), events)
  }
  snapAfterPush(state, nextState, events)
  return nextState
}

function illusionDestination(state: GameState, from: Position, dir: Cardinal, ordinary: boolean) {
  for (const bridge of state.level.illusionBridges) {
    if (!state.alignedIllusions.includes(bridge.id)) continue
    const to = samePosition(from, bridge.a) ? bridge.b : samePosition(from, bridge.b) ? bridge.a : undefined
    if (!to || !canLand(state, to)) continue
    const dx = to.x - from.x
    const dz = to.z - from.z
    const xDir = dx > 0 ? 'E' : 'W'
    const zDir = dz > 0 ? 'S' : 'N'
    const [primary, secondary] = Math.abs(dx) >= Math.abs(dz)
      ? [xDir, dz === 0 ? undefined : zDir]
      : [zDir, dx === 0 ? undefined : xDir]
    if (dir === primary || (dir === secondary && !ordinary)) return { to, bridgeId: bridge.id }
  }
  return undefined
}

export function stepDirection(state: GameState, dir: Cardinal): StepResult {
  const blocked: StepResult = { nextState: state, events: [{ type: 'bump', dir }] }
  const from = activePiggy(state)
  const other = otherPiggy(state)
  if (onHead(other, from)) return blocked
  const ordinary = movementDestination(state, dir)
  const crateIndex = ordinary ? state.crates.findIndex(crate => samePosition(crate, ordinary)) : -1
  const pushes = ordinary?.y === from.y && crateIndex !== -1 ? planPush(state, crateIndex, dir) : undefined
  const ordinaryAvailable = ordinary !== undefined && (crateIndex === -1 || pushes !== undefined)
  const illusion = illusionDestination(state, from, dir, ordinaryAvailable)
  const to = illusion?.to ?? (ordinaryAvailable ? ordinary : undefined)
  if (!to) return blocked

  const climbing = to.y !== from.y
  const actor = state.activeActor
  const hop: Extract<GameEvent, { to: Position }> = illusion ? { type: 'illusionCross', actor, from, ...illusion }
    : other && from.y === other.y && onHead(to, other) ? { type: 'piggyback', actor, from, to }
    : { type: climbing ? 'climb' : 'hop', from, to }
  const events: GameEvent[] = []
  let nextState: GameState
  if (pushes && !illusion) {
    nextState = pushCrates(state, pushes, dir, hop, events)
  } else {
    events.push(hop)
    nextState = land(state, to, events, undefined, dir)
  }

  nextState = resolveAutomaticMovement(nextState, dir, events)
  const entry = boardFor(state.level).pipes.get(positionKey(activePiggy(nextState)))
  const exit = entry && pipeExit(nextState, entry)
  if (entry && exit && !reachedGoal(nextState)) {
    nextState = warp(nextState, entry, exit, events)
    nextState = resolveAutomaticMovement(nextState, dir, events)
  }
  return finishMove(nextState, events)
}

export function usePipeAtCurrentTile(state: GameState): StepResult {
  const from = activePiggy(state)
  const entry = boardFor(state.level).pipes.get(positionKey(from))
  const exit = entry && pipeExit(state, entry)
  if (!entry || !exit || onHead(otherPiggy(state), from)) return { nextState: state, events: [] }
  const events: GameEvent[] = []
  const arrived = warp(state, entry, exit, events)
  return finishMove(resolveAutomaticMovement(arrived, from.facing, events), events)
}

function descend(state: GameState): StepResult {
  const from = activePiggy(state)
  const geyser = state.level.geysers.find(base => base.targetY === from.y && base.x === from.x && base.z === from.z &&
    isGeyserActive(state, base))
  if (!geyser || onHead(otherPiggy(state), from)) return { nextState: state, events: [] }
  const { x, y, z } = geyser
  const to = { x, y, z }
  if (!canLand(state, to)) return { nextState: state, events: [] }
  const events: GameEvent[] = [{ type: 'geyser', entity: state.activeActor, from, to }]
  const arrived = land(state, to, events)
  return finishMove(resolveAutomaticMovement(arrived, from.facing, events, undefined, geyser), events)
}

export function switchActor(state: GameState): StepResult {
  if (!state.buddy) return { nextState: state, events: [] }
  const actor: Actor = state.activeActor === 'piggy' ? 'buddy' : 'piggy'
  return { nextState: { ...state, activeActor: actor }, events: [{ type: 'switchActor', actor }] }
}

export function setAlignedIllusions(state: GameState, ids: readonly string[]): GameState {
  const alignedIllusions = state.level.illusionBridges.map(bridge => bridge.id).filter(id => ids.includes(id))
  return alignedIllusions.length === state.alignedIllusions.length &&
    alignedIllusions.every((id, i) => id === state.alignedIllusions[i]) ? state : { ...state, alignedIllusions }
}

export function alignedIllusionsAt(level: LevelDef, azimuthDeg: number): string[] {
  return level.illusionBridges.filter(bridge => {
    const offset = azimuthDeg - bridge.targetAzimuthDeg
    const delta = ((offset + 180) % 360 + 360) % 360 - 180
    return Math.abs(delta) <= bridge.toleranceDeg
  }).map(bridge => bridge.id)
}

export function illusionActionAngle(state: GameState, id: string): number | undefined {
  const bridge = state.level.illusionBridges.find(candidate => candidate.id === id)
  if (!bridge) return undefined
  return bridge.targetAzimuthDeg + (state.alignedIllusions.includes(id) ? bridge.toleranceDeg + 1 : 0)
}

export function toggleAlignAction(state: GameState, id: string): StepResult {
  const angle = illusionActionAngle(state, id)
  return { nextState: angle === undefined ? state : setAlignedIllusions(state, alignedIllusionsAt(state.level, angle)), events: [] }
}

export function stepAction(state: GameState, action: GameAction): StepResult {
  switch (action) {
    case 'warp': return usePipeAtCurrentTile(state)
    case 'switch': return switchActor(state)
    case 'descend': return descend(state)
    case 'N': case 'S': case 'E': case 'W': return stepDirection(state, action)
    default: return toggleAlignAction(state, action.slice('align:'.length))
  }
}

export const applyAction = stepAction

export function searchStateKey(state: GameState): string {
  // Manual warp and descent use the actor's facing if their landing leads onto ice.
  const usesFacing = boardFor(state.level).facingAffectsMovement
  return JSON.stringify([
    positionKey(state.piggy),
    state.buddy && positionKey(state.buddy),
    state.activeActor,
    usesFacing ? [state.piggy.facing, state.buddy?.facing] : null,
    // Crate order is observable when several pushed crates settle in sequence.
    state.crates.map(crate => [positionKey(crate), crate.magnetic === true]),
    state.ducks.map(duck => [duck.id, positionKey(duck), duck.dir]),
    [...state.alignedIllusions].sort(),
    Object.keys(state.switches).filter(id => state.switches[id]).sort(),
    [...state.collectedDaisies].sort(),
    [...state.brokenTiles].sort(),
    state.level.turntables.map(table => rotationFor(state, table)),
    state.won,
  ])
}

interface WalkNode {
  state: GameState
  parent?: WalkNode
  direction?: Cardinal
}

export function findWalkPath(state: GameState, target: Position): Cardinal[] | null
export function findWalkPath(state: GameState, x: number, y: number, z: number): Cardinal[] | null
export function findWalkPath(state: GameState, positionOrX: Position | number, y?: number, z?: number): Cardinal[] | null {
  const target = typeof positionOrX === 'number' ? { x: positionOrX, y: y!, z: z! } : positionOrX
  const board = boardFor(state.level)
  if (samePosition(activePiggy(state), target)) return []
  const queue: WalkNode[] = [{ state }]
  const visited = new Set([searchStateKey(state)])

  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!
    for (const direction of directions) {
      const { nextState, events } = stepDirection(node.state, direction)
      if (nextState === node.state || events.some(event => event.type === 'push')) continue
      if (samePosition(activePiggy(nextState), target) || events.some(event => {
        switch (event.type) {
          case 'hop':
          case 'climb':
          case 'illusionCross':
          case 'piggyback': return samePosition(event.to, target)
          case 'warp': return samePosition(event.from, target)
          case 'spring':
          case 'geyser': return event.entity === state.activeActor && samePosition(event.to, target)
          case 'slide':
          case 'conveyor': return event.entity === state.activeActor && event.path.some(position => samePosition(position, target))
          default: return false
        }
      })) {
        const path: Cardinal[] = [direction]
        for (let step: WalkNode | undefined = node; step?.direction; step = step.parent) path.push(step.direction)
        return path.reverse()
      }
      const destinationKey = positionKey(activePiggy(nextState))
      if (nextState.won || board.tiles.get(destinationKey)?.kind === 'crumble' || board.springs.has(destinationKey) ||
        events.some(event => event.type === 'warp' || event.type === 'slide' || event.type === 'spring' || event.type === 'crumble')) continue
      const key = searchStateKey(nextState)
      if (visited.has(key)) continue
      visited.add(key)
      queue.push({ state: nextState, parent: node, direction })
    }
  }
  return null
}
