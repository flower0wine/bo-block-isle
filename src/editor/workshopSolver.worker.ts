import { createInitialState } from '../core/engine'
import { solveFromState } from '../core/solver'
import type { LevelDef } from '../core/types'

self.addEventListener('message', ({ data }: MessageEvent<LevelDef>) => {
  const result = solveFromState(createInitialState(data), 30_000)
  self.postMessage({ moves: result.bestWinMoves, threeDaisyMoves: result.bestThreeDaisyMoves })
})
