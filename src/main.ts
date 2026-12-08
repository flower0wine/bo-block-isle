import { MathUtils, Scene, WebGLRenderer } from 'three'
import type { Object3D } from 'three'
import { SoundBox } from './audio/soundBox'
import { alignedIllusionsAt, applyAction, createInitialState, directions, findWalkPath, illusionActionAngle, isGeyserActive, samePosition, setAlignedIllusions } from './core/engine'
import { levels } from './core/levels'
import { solveFromState } from './core/solver'
import type { Actor, Cardinal, GameAction, GameEvent, GameState, LevelDef, Position, ThemeId } from './core/types'
import { decodeWorkshopHash } from './editor/shareCodec'
import { Workshop } from './editor/workshop'
import { buildWorkshopLevel } from './editor/workshopModel'
import { AssetLoader } from './scene/assetLoader'
import { CameraRig } from './scene/cameraRig'
import { DioramaBuilder } from './scene/dioramaBuilder'
import { PiggyActor, type HatId, type SkinId } from './scene/piggyActor'
import { PostFX } from './scene/postfx'
import { animateScene, smooth } from './scene/sceneMotion'
import { setupStudioEnvironment } from './scene/studioEnv'
import { Hud } from './ui/hud'
import { Wardrobe } from './ui/wardrobe'
import './styles.css'

interface RecordEntry {
  bestDaisies?: number
  bestMoves?: number
  sticker?: boolean
  crown?: boolean
}

type ThemeMode = 'auto' | ThemeId
const themeModes: readonly ThemeMode[] = ['auto', 'mint', 'peach', 'twilight']

type Snapshot = Readonly<Omit<GameState, 'level'> & {
  levelIndex: number
  levelId: number
  mode: 'campaign' | 'workshop' | 'custom'
  themeMode: ThemeMode
  theme: ThemeId
}>

declare global {
  interface Window {
    __BO_GAME__?: Readonly<{
      getState: () => Snapshot
      loadLevel: (index: number) => boolean
      step: (action: GameAction) => Promise<boolean>
      setTheme: (mode: ThemeMode) => boolean
      requestHint: () => GameAction | null
      openWorkshop: () => void
      openWardrobe: () => void
      setAppearance: (skin: SkinId, hat: HatId) => boolean
    }>
  }
}

const recordKey = 'bo-block-isle.records.v1'
const keys: Partial<Record<string, Cardinal>> = {
  w: 'N', ArrowUp: 'N', s: 'S', ArrowDown: 'S', a: 'W', ArrowLeft: 'W', d: 'E', ArrowRight: 'E',
}
const canvas = document.querySelector<HTMLCanvasElement>('#game')!
const loading = document.querySelector<HTMLElement>('#loading')!

function readRecords(): Record<string, RecordEntry> {
  try {
    const stored = JSON.parse(localStorage.getItem(recordKey) ?? '{}') as Record<string, RecordEntry | null> | null
    return Object.fromEntries(levels.flatMap(({ id }) => {
      const record = stored?.[id]
      if (!record || typeof record !== 'object') return []
      const entry: RecordEntry = {}
      if (typeof record.bestDaisies === 'number' && Number.isInteger(record.bestDaisies) && record.bestDaisies >= 0 && record.bestDaisies <= 3) {
        entry.bestDaisies = record.bestDaisies
      }
      if (typeof record.bestMoves === 'number' && Number.isInteger(record.bestMoves) && record.bestMoves > 0) entry.bestMoves = record.bestMoves
      if (record.sticker === true) entry.sticker = true
      // Older records tracked flower and move maxima in separate runs.
      if (record.crown === true) entry.crown = true
      return [[id, entry]]
    }))
  } catch {
    return {}
  }
}

async function startGame() {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))

  const scene = new Scene()
  const camera = new CameraRig(canvas.clientWidth / Math.max(1, canvas.clientHeight))
  const studio = setupStudioEnvironment(renderer, scene)
  const post = new PostFX(renderer, scene, camera.camera)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const sound = new SoundBox()
  const assets = new AssetLoader()
  const records = readRecords()
  await assets.preload()

  let levelIndex = 0
  let state: GameState
  let board: DioramaBuilder
  let piggy: PiggyActor
  let buddy: PiggyActor | undefined
  let mode: Snapshot['mode'] = 'campaign'
  let campaignIndex = 0
  let alignIndex = 0
  let animation: AbortController | undefined
  let route = 0
  let showingWin = false
  let themeMode: ThemeMode = 'auto'
  const history: GameState[] = []

  const hud = new Hud(document.querySelector<HTMLElement>('#hud')!, {
    onLevelSelect: (index) => {
      if (loadLevel(index)) canvas.focus({ preventScroll: true })
    },
    onUndo: undo,
    onReset: resetLevel,
    onCameraReset: () => camera.reset(motion.matches),
    onRotate: (direction) => camera.rotate(direction),
    onSoundToggle: () => {
      sound.setEnabled(!sound.enabled)
      if (sound.enabled) void sound.unlock()
      refreshHud()
    },
    onQualityToggle: () => {
      post.enabled = !post.enabled
      refreshHud()
    },
    onHint: requestHint,
    onThemeToggle: () => setTheme(themeModes[(themeModes.indexOf(themeMode) + 1) % themeModes.length]!),
    onMove: moveOnScreen,
    onWarp: useMechanism,
    onReplay: resetLevel,
    onNext: () => loadLevel((levelIndex + 1) % levels.length),
    onContinue: continueFromPorch,
    onWardrobe: () => wardrobe.open(),
    onWorkshop: openWorkshop,
    onSwitchActor: () => takeOver('switch'),
    onAlign: alignNext,
    onDescend: () => takeOver('descend'),
  })

  const wardrobe = new Wardrobe({
    getTotals: () => {
      const entries = Object.values(records)
      return {
        totalDaisies: entries.reduce((sum, entry) => sum + (entry.bestDaisies ?? 0), 0),
        totalStickers: entries.filter(entry => entry.sticker).length,
      }
    },
    onChange: ({ skin, hat }) => piggy?.setAppearance(skin, hat),
    onDraw: () => {
      sound.playBlindBox()
      refreshHud()
    },
  })

  const workshopHost = document.createElement('div')
  document.body.append(workshopHost)
  const workshop = new Workshop(workshopHost, {
    assets,
    onPlay: (level) => mountLevel(level),
    onExit: () => loadLevel(campaignIndex),
    onThemeChange: (theme) => { if (mode === 'workshop') studio.applyTheme(theme) },
  })
  scene.add(workshop.root)

  const activePosition = () => state[state.activeActor] ?? state.piggy
  const actorFor = (actor: Actor) => actor === 'buddy' ? buddy : piggy
  const otherPosition = (actor: Actor) => actor === 'buddy' ? state.piggy : state.buddy
  const onPipe = (position: Position) => state.level.pipes.some((pipe) => samePosition(pipe, position))

  const activeTheme = (): ThemeId => mode === 'workshop' ? workshop.theme : themeMode === 'auto' ? state.level.theme : themeMode

  function applyTheme() {
    const theme = activeTheme()
    studio.applyTheme(theme)
    if (mode !== 'workshop') board.setTheme(theme)
  }

  function setTheme(mode: ThemeMode) {
    if (!themeModes.includes(mode)) return false
    themeMode = mode
    applyTheme()
    refreshHud()
    return true
  }

  function clearHint() {
    hud.hideHint()
    board.setHintPosition()
  }

  function requestHint(): GameAction | null {
    if (animation || showingWin || mode === 'workshop') return null
    const solution = solveFromState(state)
    const custom = mode === 'custom'
    const moves = custom ? solution.bestThreeDaisyMoves ?? solution.bestWinMoves : solution.bestThreeDaisyMoves
    const action = custom ? solution.bestThreeDaisyFirstAction ?? solution.bestFirstAction : solution.bestThreeDaisyFirstAction
    if (moves === null) {
      board.setHintPosition()
      hud.showHint(custom ? '当前岛上找不到通关路线。' : '当前路线已无法拿齐三花，按 Z 撤销或 R 重置试试～')
      return null
    }
    if (!action) {
      board.setHintPosition(activePosition())
      hud.showHint(custom ? '已经到家啦！' : '三朵雏菊已集齐！')
      return null
    }
    if (action === 'switch') {
      board.setHintPosition(otherPosition(state.activeActor))
      hud.showHint('按 Tab 或点击伙伴切换角色。')
      if (document.activeElement?.matches('[data-hud="hint-request"]')) canvas.focus({ preventScroll: true })
    } else if (action.startsWith('align:')) {
      const bridge = state.level.illusionBridges.find(candidate => candidate.id === action.slice(6))
      board.setHintPosition(bridge?.a)
      hud.showHint('旋转相机对齐星桥，也可以点「对齐错觉视角」。')
    } else if (action === 'descend') {
      board.setHintPosition(activePosition())
      hud.showHint('按空格或点「下降水柱」回到下层。')
    } else if (action === 'warp') {
      board.setHintPosition(activePosition())
      hud.showHint('按空格或点击脚下管道传送')
      if (document.activeElement?.matches('[data-hud="hint-request"]')) canvas.focus({ preventScroll: true })
    } else {
      const { events } = applyAction(state, action)
      const entry = events.find(event => event.type === 'hop' || event.type === 'climb' || event.type === 'piggyback' || event.type === 'illusionCross')
      board.setHintPosition(entry?.to)
      hud.showHint('下一步，朝金色光环走。')
    }
    return action
  }

  function refreshHud() {
    hud.update({
      levelIndex,
      levels: levels.map(({ id, title, chapter }) => ({ title, chapter, ...records[id] })),
      daisies: state.collectedDaisies.length,
      moves: state.moves,
      canUndo: history.length > 0,
      soundEnabled: sound.enabled,
      qualityEnabled: post.enabled,
      hint: state.level.hint,
      themeMode,
      activeTheme: activeTheme(),
      daisyTarget: state.level.daisies.length,
      title: state.level.title,
      custom: mode === 'custom',
      dual: Boolean(buddy),
      buddyActive: state.activeActor === 'buddy',
      illusions: state.level.illusionBridges.length > 0,
      canDescend: canDescend(),
      draws: wardrobe.availableDraws,
    })
  }

  function cancelMovement() {
    route++
    animation?.abort()
    animation = undefined
  }

  function loadLevel(index: number) {
    if (!Number.isInteger(index) || !levels[index]) return false
    campaignIndex = index
    mountLevel(levels[index]!)
    return true
  }

  function mountLevel(level: LevelDef) {
    cancelMovement()
    if (board) {
      scene.remove(board.root, piggy.root)
      board.dispose()
      piggy.dispose()
      if (buddy) {
        scene.remove(buddy.root)
        buddy.dispose()
      }
    }
    mode = level.id === 0 ? 'custom' : 'campaign'
    levelIndex = mode === 'custom' ? -1 : campaignIndex
    workshop.setVisible(false)
    hud.setEditing(false)
    history.length = 0
    showingWin = false
    alignIndex = 0
    hud.hideWin()
    hud.hideHint()
    state = createInitialState(level)
    board = new DioramaBuilder(assets, level, state, motion.matches)
    board.setStickerCollected(Boolean(records[level.id]?.sticker))
    applyTheme()
    piggy = new PiggyActor(assets, state.piggy, 'piggy')
    piggy.setAppearance(wardrobe.outfit.skin, wardrobe.outfit.hat)
    buddy = state.buddy ? new PiggyActor(assets, state.buddy, 'buddy_pig') : undefined
    scene.add(board.root, piggy.root)
    if (buddy) scene.add(buddy.root)
    syncActors()
    camera.frame(board.bounds)
    syncAlignment()
    refreshHud()
  }

  function openWorkshop() {
    if (mode === 'workshop') return
    wardrobe.close()
    cancelMovement()
    mode = 'workshop'
    board.root.visible = false
    piggy.root.visible = false
    if (buddy) buddy.root.visible = false
    showingWin = false
    hud.setEditing(true)
    workshop.setVisible(true)
    applyTheme()
    camera.frame(workshop.bounds)
  }

  function resetLevel() {
    if (mode !== 'workshop') mountLevel(state.level)
  }

  function syncActors(snap = true) {
    for (const actor of ['piggy', 'buddy'] as const) {
      const model = actorFor(actor)
      const position = state[actor]
      if (!model || !position) continue
      const other = otherPosition(actor)
      model.setSupporting(Boolean(other && samePosition(other, { ...position, y: position.y + 1 })))
      if (snap) model.snap(position, onPipe(position), board.actorElevation(position, other))
      model.setActive(Boolean(buddy) && state.activeActor === actor)
    }
  }

  function syncAlignment() {
    if (!state.level.illusionBridges.length) return
    const ids = alignedIllusionsAt(state.level, camera.azimuthDegrees)
    const updated = setAlignedIllusions(state, ids)
    if (updated === state) return
    state = updated
    board.setAlignedIllusions(ids)
    board.setPreview()
  }

  function alignNext() {
    const bridges = state.level.illusionBridges
    if (!bridges.length || mode === 'workshop') return
    const local = bridges.find(bridge => !state.alignedIllusions.includes(bridge.id) &&
      (samePosition(activePosition(), bridge.a) || samePosition(activePosition(), bridge.b)))
    const bridge = local ?? bridges[alignIndex % bridges.length]!
    alignIndex = (bridges.indexOf(bridge) + 1) % bridges.length
    camera.alignTo(bridge.targetAzimuthDeg, motion.matches)
    if (motion.matches) syncAlignment()
  }

  function canDescend(): boolean {
    const position = activePosition()
    return state.level.geysers.some(geyser => geyser.x === position.x && geyser.z === position.z &&
      geyser.targetY === position.y && isGeyserActive(state, geyser))
  }

  function useMechanism() {
    takeOver(onPipe(activePosition()) ? 'warp' : 'descend')
  }

  function continueFromPorch() {
    showingWin = false
    hud.hideWin()
    syncActors()
  }

  function undo() {
    const previous = history.pop()
    if (!previous || mode === 'workshop') return
    cancelMovement()
    state = previous
    syncAlignment()
    board.setState(state, true)
    continueFromPorch()
    clearHint()
    camera.follow(undefined, motion.matches)
    refreshHud()
  }

  function saveRecords() {
    try {
      localStorage.setItem(recordKey, JSON.stringify(records))
    } catch {
      // Collection and achievements remain available for this session.
    }
    wardrobe.refresh()
  }

  function saveDaisies(count: number) {
    if (mode !== 'campaign') return
    const old = records[state.level.id]
    if (count <= (old?.bestDaisies ?? 0)) return
    records[state.level.id] = { ...old, bestDaisies: count }
    saveRecords()
    refreshHud()
  }

  function saveWin() {
    if (mode !== 'campaign') return
    const count = state.collectedDaisies.length
    const old = records[state.level.id]
    records[state.level.id] = {
      ...old,
      bestDaisies: Math.max(old?.bestDaisies ?? 0, count),
      bestMoves: Math.min(old?.bestMoves ?? state.moves, state.moves),
      crown: old?.crown || (count === 3 && state.moves <= state.level.parMoves),
    }
    saveRecords()
  }

  async function step(action: GameAction) {
    if (animation || showingWin || mode === 'workshop' || wardrobe.isOpen) return false
    if (action.startsWith('align:')) {
      const angle = illusionActionAngle(state, action.slice(6))
      if (angle === undefined) return false
      camera.alignTo(angle, true)
      syncAlignment()
      return true
    }
    const { nextState, events } = applyAction(state, action)
    const controller = new AbortController()
    const { signal } = controller
    const bump = events.find(event => event.type === 'bump')
    if (nextState === state && !bump) return false
    const actorId = state.activeActor
    const actor = actorFor(actorId)!
    animation = controller
    const reduced = motion.matches
    try {
      if (bump) {
        sound.playBump()
        await actor.playBump(bump.dir, signal, reduced)
        return false
      }
      history.push(state)
      state = nextState
      clearHint()
      board.setPreview()
      board.setCircuit()
      refreshHud()
      const direction = directions.find(dir => dir === action)
      const movementIndex = events.findIndex(event => event.type === 'hop' || event.type === 'climb')
      const pushes = events.filter(event => event.type === 'push')
      const pushBeforeHop = Boolean(pushes[0] && events.indexOf(pushes[0]) < movementIndex)
      const moveCrates = pushes.length ? animatePushes(pushes) : undefined
      for (const event of events) {
        if (signal.aborted) return false
        switch (event.type) {
          case 'bump':
            break
          case 'hop':
          case 'climb': {
            if (!direction) break
            const { from, to } = event
            sound.playHop()
            if (moveCrates && !pushBeforeHop) sound.playPush()
            await actor.move(from, to, direction, event.type, signal, reduced, onPipe(from), onPipe(to),
              pushBeforeHop ? undefined : moveCrates,
              board.actorElevation(from, otherPosition(actorId)), board.actorElevation(to, otherPosition(actorId)))
            break
          }
          case 'push':
            if (pushBeforeHop && event === pushes[0] && moveCrates) {
              sound.playPush()
              await animateScene(reduced ? 0 : 155, signal, (t) => moveCrates(smooth(t)))
            }
            break
          case 'switchActor':
            sound.playSwitch()
            syncActors(false)
            break
          case 'spring':
          case 'slide':
          case 'crumble':
          case 'rotate':
          case 'piggyback':
          case 'conveyor':
          case 'geyser':
          case 'duckMove':
          case 'magnetSnap':
          case 'illusionCross':
            if (event.type === 'spring') sound.playSpring()
            if (event.type === 'slide') sound.playSlide()
            if (event.type === 'crumble') sound.playCrumble()
            if (event.type === 'rotate') sound.playRotate()
            if (event.type === 'piggyback') sound.playHop()
            if (event.type === 'conveyor') sound.playConveyor()
            if (event.type === 'geyser') sound.playGeyser()
            if (event.type === 'duckMove') sound.playDuck()
            if (event.type === 'magnetSnap') sound.playMagnet()
            if (event.type === 'illusionCross') sound.playIllusion()
            await board.animateEvent(event, signal, reduced, { piggy, buddy })
            break
          case 'warp':
            sound.playWarp()
            await actor.warp(event.from, event.to, (nextState[actorId] ?? nextState.piggy).facing, signal, reduced, () => {
              camera.follow(event.to, reduced)
            })
            break
          case 'buttonPress':
          case 'bridgeChange':
          case 'daisyCollect':
            board.applyFeedback(event, reduced)
            if (event.type === 'buttonPress') sound.playButton(event.active)
            if (event.type === 'bridgeChange') sound.playBridge()
            if (event.type === 'daisyCollect') {
              sound.playDaisy(event.count)
              saveDaisies(event.count)
            }
            break
          case 'win': {
            board.setState(state, reduced)
            const house = nextState.level.house
            const facing = house.facing ?? 'S'
            const door = { x: house.centerX, y: house.y, z: house.centerZ }
            if (facing === 'S') door.z += 0.51
            if (facing === 'N') door.z -= 0.51
            if (facing === 'E') door.x += 0.51
            if (facing === 'W') door.x -= 0.51
            const inward: Record<Cardinal, Cardinal> = { N: 'S', S: 'N', W: 'E', E: 'W' }
            saveWin()
            sound.playWin()
            board.celebrate(reduced)
            await piggy.enterHouse(nextState.piggy, door, inward[facing], signal, reduced)
            if (signal.aborted) return false
            showingWin = true
            refreshHud()
            hud.showWin({
              daisies: nextState.collectedDaisies.length,
              daisyTarget: nextState.level.daisies.length,
              moves: nextState.moves,
              parMoves: nextState.level.parMoves,
              final: levelIndex === levels.length - 1,
              custom: mode === 'custom',
            })
            break
          }
        }
      }
      if (signal.aborted) return false
      board.setState(state, reduced)
      syncActors(false)
      if (!onPipe(activePosition())) camera.follow(undefined, reduced)
      return true
    } finally {
      if (animation === controller) animation = undefined
    }
  }

  function animatePushes(pushes: readonly Extract<GameEvent, { type: 'push' }>[]) {
    const motions = pushes.map(event => ({
      ...event,
      startHeight: board.crateElevation(event.from),
      endHeight: board.crateElevation(event.to),
    }))
    return (progress: number) => {
      for (const { from, to, crateIndex, startHeight, endHeight } of motions) {
        board.setCratePosition(crateIndex, {
          x: MathUtils.lerp(from.x, to.x, progress),
          y: MathUtils.lerp(from.y, to.y, progress) + Math.sin(progress * Math.PI) * 0.045,
          z: MathUtils.lerp(from.z, to.z, progress),
        }, MathUtils.lerp(startHeight, endHeight, progress))
      }
    }
  }

  function takeOver(action: GameAction) {
    route++
    void step(action)
  }

  function moveOnScreen(direction: Cardinal) {
    takeOver(camera.screenDirection(direction))
  }

  function routeTo(position: Position): Cardinal[] | null {
    if (!state.crates.some((crate) => samePosition(crate, position))) {
      return findWalkPath(state, position.x, position.y, position.z)
    }
    const direction = directions.find((dir) => applyAction(state, dir).events.some((event) => event.type === 'push' && samePosition(event.from, position)))
    return direction ? [direction] : null
  }

  async function goTo(position: Position) {
    const request = ++route
    const current = animation?.signal
    while (current && animation?.signal === current && !current.aborted) {
      await new Promise<number>((resolve) => requestAnimationFrame(resolve))
    }
    if (request !== route || showingWin) return
    if (samePosition(activePosition(), position) && onPipe(position)) {
      await step('warp')
      return
    }
    const path = routeTo(position)
    if (!path) return
    for (const direction of path) {
      if (request !== route || !(await step(direction))) break
    }
  }

  function targetPosition(object?: Object3D): Position | undefined {
    for (let node = object; node; node = node.parent ?? undefined) {
      const position = node.userData.position as Position | undefined
      if (position) return position
    }
  }

  const pick = (x: number, y: number, targets: readonly Object3D[]) => camera.pick(x, y, canvas.getBoundingClientRect(), targets)
  let pointer: { id: number; x: number; y: number; lastX: number; lastY: number; dragged: boolean } | undefined

  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, dragged: false }
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    const x = event.clientX
    const y = event.clientY
    if (pointer?.id === event.pointerId) {
      pointer.dragged ||= Math.hypot(x - pointer.x, y - pointer.y) >= 6
      if (pointer.dragged) {
        board.setPreview()
        board.setCircuit()
        camera.drag(x - pointer.lastX, y - pointer.lastY)
        pointer.lastX = x
        pointer.lastY = y
      }
      return
    }
    if (mode === 'workshop') {
      workshop.setHover(targetPosition(pick(x, y, workshop.pickTargets)?.object))
      return
    }
    if (showingWin || animation || event.pointerType === 'touch') return
    const position = targetPosition(pick(x, y, board.tileTargets)?.object)
    board.setCircuit(position)
    const path = position && routeTo(position)
    if (!position || !path) {
      board.setPreview()
      return
    }
    let preview = state
    const dots = path.map((direction) => {
      const result = applyAction(preview, direction)
      preview = result.nextState
      const entered = result.events.find((entry) => entry.type === 'hop' || entry.type === 'climb' || entry.type === 'piggyback' || entry.type === 'illusionCross')
      return entered ? entered.to : (preview[preview.activeActor] ?? preview.piggy)
    })
    board.setPreview(position, dots)
  })
  canvas.addEventListener('pointerleave', () => {
    if (mode === 'workshop') workshop.setHover()
    board.setPreview()
    board.setCircuit()
  })
  canvas.addEventListener('pointercancel', () => { pointer = undefined })
  canvas.addEventListener('pointerup', (event) => {
    if (pointer?.id !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    const clicked = !pointer.dragged && Math.hypot(x - pointer.x, y - pointer.y) < 6
    pointer = undefined
    if (!clicked || showingWin || wardrobe.isOpen) return
    if (mode === 'workshop') {
      const position = targetPosition(pick(x, y, workshop.pickTargets)?.object)
      if (position && workshop.edit(position)) sound.playBubblePop()
      return
    }
    const surface = pick(x, y, board.tileTargets)
    const toy = pick(x, y, [...board.bubbleTargets, ...board.easterEggTargets, ...(buddy ? [piggy.root, buddy.root] : [])])
    if (toy && toy.distance <= (surface?.distance ?? Infinity) + 0.015) {
      for (let node: Object3D | null = toy.object; node; node = node.parent) {
        const actor = node.userData.actor as Actor | undefined
        if (actor) {
          if (actor !== state.activeActor) takeOver('switch')
          else if (onPipe(activePosition()) || canDescend()) useMechanism()
          return
        }
      }
      const egg = board.triggerEasterEgg(toy.object)
      if (egg) {
        if (egg.kind === 'tree') sound.playTreeChime()
        if (egg.kind === 'house') sound.playDoorbell()
        if (egg.kind === 'cloud') sound.playCandyRain()
        if (egg.kind === 'sticker') {
          sound.playSticker()
          records[state.level.id] = { ...records[state.level.id], sticker: true }
          saveRecords()
          refreshHud()
        }
        return
      }
      if (board.popBubble(toy.object)) {
        sound.playBubblePop()
        return
      }
    }
    const position = targetPosition(surface?.object)
    if (position) void goTo(position)
  })
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault()
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1
    camera.zoom(event.deltaY * multiplier)
  }, { passive: false })

  const unlockSound = () => { void sound.unlock() }
  window.addEventListener('pointerdown', unlockSound, { capture: true })
  window.addEventListener('pointerup', unlockSound, { capture: true })
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    const focused = event.target instanceof Element ? event.target : undefined
    if (focused?.closest('input, select, textarea, [contenteditable]') || wardrobe.isOpen) return
    if (mode === 'workshop') {
      if (key === 'q' || key === 'e') camera.rotate(key === 'q' ? -1 : 1)
      return
    }
    if (key === 'Tab' && !event.shiftKey && state.buddy && !focused?.closest('button, [role=dialog], .level-drawer')) {
      event.preventDefault()
      takeOver('switch')
      return
    }
    if (showingWin && key !== 'z' && key !== 'r') return
    if (key === ' ' && focused?.closest('button')) return
    const direction = keys[key]
    if (!direction && ![' ', 'z', 'r', 'q', 'e'].includes(key)) return
    event.preventDefault()
    void sound.unlock()
    if (direction) moveOnScreen(direction)
    if (key === ' ') useMechanism()
    if (key === 'q') camera.rotate(-1)
    if (key === 'e') camera.rotate(1)
    if (key === 'z') undo()
    if (key === 'r') resetLevel()
  })

  function resize() {
    const width = Math.max(1, canvas.clientWidth)
    const height = Math.max(1, canvas.clientHeight)
    renderer.setSize(width, height, false)
    camera.resize(width, height)
    post.resize(width, height)
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(canvas)
  window.addEventListener('resize', resize)
  const shared = decodeWorkshopHash(window.location.hash)
  const sharedLevel = shared && buildWorkshopLevel(shared).level
  if (shared && sharedLevel) {
    workshop.loadDraft(shared)
    mountLevel(sharedLevel)
  } else {
    loadLevel(0)
    if (window.location.hash.startsWith('#custom=')) hud.showHint('这个工坊链接无法加载。')
  }
  resize()
  let previousFrame = performance.now()
  const render = (time: number) => {
    const seconds = Math.min(0.05, Math.max(0, time - previousFrame) / 1000)
    previousFrame = time
    camera.update(seconds, motion.matches)
    if (mode !== 'workshop') {
      syncAlignment()
      board.update(seconds, motion.matches, camera.camera)
      piggy.update(seconds, motion.matches)
      buddy?.update(seconds, motion.matches)
    }
    post.render()
  }
  render(performance.now())
  renderer.setAnimationLoop(render)
  loading.classList.add('ready')
  loading.setAttribute('aria-hidden', 'true')
  window.setTimeout(() => loading.remove(), motion.matches ? 0 : 360)

  Object.defineProperty(window, '__BO_GAME__', {
    configurable: true,
    value: Object.freeze({
      getState: (): Snapshot => Object.freeze({
        levelIndex,
        levelId: state.level.id,
        mode,
        themeMode,
        theme: activeTheme(),
        piggy: Object.freeze({ ...state.piggy }),
        buddy: state.buddy ? Object.freeze({ ...state.buddy }) : undefined,
        activeActor: state.activeActor,
        ducks: Object.freeze(state.ducks.map(duck => Object.freeze({ ...duck }))),
        alignedIllusions: Object.freeze([...state.alignedIllusions]),
        crates: Object.freeze(state.crates.map((crate) => Object.freeze({ ...crate }))),
        switches: Object.freeze({ ...state.switches }),
        collectedDaisies: Object.freeze([...state.collectedDaisies]),
        brokenTiles: Object.freeze([...state.brokenTiles]),
        turntableRotations: Object.freeze({ ...state.turntableRotations }),
        moves: state.moves,
        won: state.won,
      }),
      loadLevel,
      step,
      setTheme,
      requestHint,
      openWorkshop,
      openWardrobe: () => wardrobe.open(),
      setAppearance: (skin: SkinId, hat: HatId) => wardrobe.setAppearance(skin, hat),
    }),
  })
}

void startGame().catch((error: unknown) => {
  loading.classList.add('error')
  loading.querySelector('.loading-label')!.textContent = '浮岛加载失败，请刷新页面重试。'
  console.error(error)
})
