export interface Position {
  readonly x: number
  readonly y: number
  readonly z: number
}

export type Cardinal = 'N' | 'S' | 'E' | 'W'
export type SoilVariant = 'plain' | 'studs' | 'recess' | 'hollow' | 'spout'
export type PropKind = 'tree_cube' | 'logs_prop' | 'grass_tuft'

export interface GrassTileDef extends Position {
  readonly kind: 'grass'
  readonly soil?: SoilVariant
  readonly extraUnderSoil?: SoilVariant
  readonly hasBoPlaque?: boolean
  readonly walkable?: boolean
  readonly prop?: PropKind
}

export interface BridgeTileDef extends Position {
  readonly kind: 'bridge'
  readonly switchId: string
  readonly initialOpen: boolean
  readonly axis: 'X' | 'Z'
}

export interface IceTileDef extends Position {
  readonly kind: 'ice'
  readonly soil?: SoilVariant
}

export interface CrumbleTileDef extends Position {
  readonly kind: 'crumble'
}

export interface ConveyorTileDef extends Position {
  readonly kind: 'conveyor'
  readonly dir: Cardinal
}

export type TileDef = GrassTileDef | BridgeTileDef | IceTileDef | CrumbleTileDef | ConveyorTileDef

export interface CrateDef extends Position {
  readonly magnetic?: boolean
}

export interface GeyserDef extends Position {
  readonly targetY: number
  readonly switchId?: string
}

export interface DuckDef extends Position {
  readonly id: string
  readonly dir: Cardinal
}

export interface IllusionBridgeDef {
  readonly id: string
  readonly a: Position
  readonly b: Position
  readonly targetAzimuthDeg: number
  readonly toleranceDeg: number
}

export interface SecretStickerDef extends Position {
  readonly id: string
  readonly side: Cardinal
}

interface SwitchButtonDef extends Position {
  readonly switchId: string
  readonly kind: 'latch' | 'toggle' | 'hold'
}

interface RotateButtonDef extends Position {
  readonly switchId: string
  readonly kind: 'rotate'
  readonly turntableId: string
}

export type ButtonDef = SwitchButtonDef | RotateButtonDef

export interface SpringDef extends Position {
  readonly dir: Cardinal
  readonly target: Position
}

export type Rotation = 0 | 1 | 2 | 3

export interface TurntableDef {
  readonly id: string
  readonly pivot: Position
  readonly arms: readonly (readonly [number, number])[]
  readonly initialRotation?: Rotation
}

export type ThemeId = 'mint' | 'peach' | 'twilight'

export interface LadderDef {
  readonly upper: Position
  readonly lower: Position
}

export interface PipeDef extends Position {
  readonly pairId: 'green' | 'coral'
}

export interface DaisyDef extends Position {
  readonly id: string
}

export interface HouseDef {
  readonly centerX: number
  readonly y: number
  readonly centerZ: number
  readonly facing?: Cardinal
  readonly porch: Position
  readonly requiredSwitchId?: string
}

export interface BuntingDef {
  readonly from: readonly [number, number, number]
  readonly to: readonly [number, number, number]
  readonly sag: number
}

export interface Piggy extends Position {
  readonly facing: Cardinal
}

export interface LevelDef {
  readonly id: number
  readonly title: string
  readonly shortTitle: string
  readonly hint: string
  readonly parMoves: number
  readonly chapter: 1 | 2 | 3 | 4
  readonly theme: ThemeId
  readonly springs: readonly SpringDef[]
  readonly turntables: readonly TurntableDef[]
  readonly tiles: readonly TileDef[]
  readonly start: Piggy
  readonly buddyStart?: Piggy
  readonly house: HouseDef
  readonly buttons: readonly ButtonDef[]
  readonly ladders: readonly LadderDef[]
  readonly pipes: readonly PipeDef[]
  readonly daisies: readonly DaisyDef[]
  readonly crates: readonly CrateDef[]
  readonly geysers: readonly GeyserDef[]
  readonly ducks: readonly DuckDef[]
  readonly illusionBridges: readonly IllusionBridgeDef[]
  readonly secretSticker?: SecretStickerDef
  readonly buntings: readonly BuntingDef[]
}

export type Actor = 'piggy' | 'buddy'

export interface GameState {
  readonly level: LevelDef
  readonly piggy: Piggy
  readonly buddy?: Piggy
  readonly activeActor: Actor
  readonly crates: readonly CrateDef[]
  readonly ducks: readonly DuckDef[]
  readonly alignedIllusions: readonly string[]
  /** Latch and toggle memory. Hold switches are derived from occupancy. */
  readonly switches: Readonly<Record<string, boolean>>
  readonly collectedDaisies: readonly string[]
  readonly brokenTiles: readonly string[]
  readonly turntableRotations: Readonly<Record<string, Rotation>>
  readonly moves: number
  readonly won: boolean
}

export type GameAction = Cardinal | 'warp' | 'switch' | 'descend' | `align:${string}`

type MovingEntity = { entity: Actor } | { entity: 'crate'; crateIndex: number }

export type GameEvent =
  | { type: 'bump'; dir: Cardinal }
  | ({ type: 'spring'; from: Position; to: Position; pad: Position } & MovingEntity)
  | ({ type: 'slide'; from: Position; to: Position; path: readonly Position[] } & MovingEntity)
  | { type: 'crumble'; position: Position }
  | {
    type: 'rotate'
    turntableId: string
    fromRotation: Rotation
    toRotation: Rotation
    movedCrates: readonly { crateIndex: number; from: Position; to: Position }[]
  }
  | { type: 'hop'; from: Position; to: Position }
  | { type: 'climb'; from: Position; to: Position }
  | { type: 'push'; from: Position; to: Position; crateIndex: number }
  | { type: 'warp'; from: Position; to: Position; pairId: PipeDef['pairId'] }
  | { type: 'buttonPress'; switchId: string; active: boolean; position: Position }
  | { type: 'bridgeChange'; switchId: string; active: boolean }
  | { type: 'daisyCollect'; id: string; position: Position; count: number }
  | { type: 'switchActor'; actor: Actor }
  | { type: 'piggyback'; actor: Actor; from: Position; to: Position }
  | { type: 'conveyor'; entity: Actor | 'crate'; crateIndex?: number; from: Position; to: Position; path: readonly Position[] }
  | { type: 'geyser'; entity: Actor | 'crate'; crateIndex?: number; from: Position; to: Position }
  | { type: 'duckMove'; id: string; from: Position; to: Position; dir: Cardinal; turned: boolean }
  | { type: 'magnetSnap'; indices: readonly number[] }
  | { type: 'illusionCross'; actor: Actor; from: Position; to: Position; bridgeId: string }
  | { type: 'win' }

export interface StepResult {
  readonly nextState: GameState
  readonly events: readonly GameEvent[]
}
