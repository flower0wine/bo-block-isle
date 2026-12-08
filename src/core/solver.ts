import { applyAction, createInitialState, directions, searchStateKey } from './engine'
import type { GameAction, GameState, LevelDef } from './types'

export interface SolveResult {
  readonly canWin: boolean
  readonly bestWinMoves: number | null
  readonly bestThreeDaisyMoves: number | null
  readonly bestWinActions: readonly GameAction[] | null
  readonly bestThreeDaisyActions: readonly GameAction[] | null
  readonly bestFirstAction: GameAction | null
  readonly bestThreeDaisyFirstAction: GameAction | null
}

interface SearchNode {
  key: string
  state: GameState
  parent?: SearchNode
  action?: GameAction
}

function replay(node: SearchNode): GameAction[] {
  const path: GameAction[] = []
  for (let step: SearchNode | undefined = node; step?.action; step = step.parent) path.push(step.action)
  return path.reverse()
}

export function solveLevel(level: LevelDef): SolveResult {
  return solveFromState(createInitialState(level))
}

export function solveFromState(initialState: GameState, maxStates = 50_000): SolveResult {
  const actions: GameAction[] = [...directions]
  const { level } = initialState
  if (level.pipes.length > 0) actions.push('warp')
  if (level.geysers.length > 0) actions.push('descend')
  if (initialState.buddy) actions.push('switch')
  for (const bridge of level.illusionBridges) actions.push(`align:${bridge.id}`)

  const first: SearchNode = { key: searchStateKey(initialState), state: initialState }
  const deque = new Map([[0, first]])
  const nearest = new Map([[first.key, first]])
  let head = 0
  let tail = 1
  let firstPrunedCost = Infinity
  let bestWin: SearchNode | undefined
  let bestThreeDaisy: SearchNode | undefined

  while (head < tail) {
    const node = deque.get(head)!
    deque.delete(head++)
    const { state } = node
    if (nearest.get(node.key) !== node) continue
    // An omitted state could lead to a better answer at any higher cost.
    if (state.moves > firstPrunedCost) break
    if (state.won) {
      bestWin ??= node
      if (state.collectedDaisies.length === 3) {
        bestThreeDaisy = node
        break
      }
    }

    for (const action of actions) {
      const { nextState } = applyAction(state, action)
      if (nextState === state) continue
      const key = searchStateKey(nextState)
      const previous = nearest.get(key)
      if (previous && previous.state.moves <= nextState.moves) continue
      if (!previous && nearest.size >= maxStates) {
        firstPrunedCost = Math.min(firstPrunedCost, nextState.moves)
        continue
      }
      const successor = { key, state: nextState, parent: node, action }
      nearest.set(key, successor)
      deque.set(nextState.moves === state.moves ? --head : tail++, successor)
    }
  }

  const bestWinActions = bestWin ? replay(bestWin) : null
  const bestThreeDaisyActions = bestThreeDaisy ? replay(bestThreeDaisy) : null
  return {
    canWin: bestWin !== undefined,
    bestWinMoves: bestWin ? bestWin.state.moves - initialState.moves : null,
    bestThreeDaisyMoves: bestThreeDaisy ? bestThreeDaisy.state.moves - initialState.moves : null,
    bestWinActions,
    bestThreeDaisyActions,
    bestFirstAction: bestWinActions?.[0] ?? null,
    bestThreeDaisyFirstAction: bestThreeDaisyActions?.[0] ?? null,
  }
}
