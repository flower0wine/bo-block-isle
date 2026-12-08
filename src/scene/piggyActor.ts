import { DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry, SphereGeometry, Vector3, type Object3D } from 'three'
import type { Actor, Cardinal, Position } from '../core/types'
import { AssetLoader } from './assetLoader'
import { animateScene, launchHeight, sampleTrack, slideTrack, smooth } from './sceneMotion'

const yaw: Record<Cardinal, number> = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 }
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress

export const skinColors = {
  pink: '#F3869E', matcha: '#8AD693', caramel: '#F5B971', berry: '#FFB7D5',
} as const
export type SkinId = keyof typeof skinColors
export type HatId = 'none' | 'hat_straw' | 'hat_crown' | 'hat_bow'

type ActorModel = 'piggy' | 'buddy_pig'
type ActorPosition = Position & { facing: Cardinal }

export class PiggyActor {
  readonly root = new Group()
  readonly headMount = new Group()
  private readonly model = new Group()
  private readonly modelAsset: Object3D
  private readonly assets?: AssetLoader
  private readonly actor: Actor
  private bodyMaterial?: MeshStandardMaterial
  private hatId: HatId | undefined
  private supporting = false
  private active = false
  private readonly markerGeometry = new RingGeometry(0.39, 0.435, 40)
  private readonly markerMaterial = new MeshBasicMaterial({
    color: '#FFF2B9', transparent: true, opacity: 0.86, depthWrite: false, toneMapped: false, side: DoubleSide,
  })
  private readonly marker = new Mesh(this.markerGeometry, this.markerMaterial)
  private readonly dust = new Group()
  private readonly dustGeometry = new SphereGeometry(0.035, 8, 6)
  private readonly dustMaterial = new MeshBasicMaterial({ color: '#FAF7EE', transparent: true, depthWrite: false })
  private readonly puffs = Array.from({ length: 3 }, () => new Mesh(this.dustGeometry, this.dustMaterial))
  private readonly gestures = new Group()
  private dustAge = 1
  private idleAge = 0
  private idleGesture: 'tilt' | 'hop' = 'tilt'
  private gestureDirection = 1
  private action = 0
  private moving = false
  private bumping = false

  constructor(assets: AssetLoader, start: ActorPosition, name?: ActorModel)
  constructor(model: Object3D, start: ActorPosition, actor?: Actor)
  constructor(source: AssetLoader | Object3D, start: ActorPosition, name: ActorModel | Actor = 'piggy') {
    if (source instanceof AssetLoader) {
      this.assets = source
      this.modelAsset = source.clone(name === 'piggy' ? 'piggy' : 'buddy_pig')
    } else {
      this.modelAsset = source
    }
    this.actor = name === 'piggy' ? 'piggy' : 'buddy'
    this.root.userData.actor = this.actor
    this.root.add(this.model, this.dust, this.marker)
    this.model.rotation.order = 'YXZ'
    this.model.add(this.gestures)
    this.headMount.name = 'headMount'
    this.headMount.position.y = 0.56
    this.gestures.add(this.modelAsset, this.headMount)
    this.marker.rotation.x = -Math.PI / 2
    this.marker.userData.pickable = false
    this.dust.userData.pickable = false
    this.dust.add(...this.puffs)
    this.setActive(false)
    this.snap(start)
  }

  setActive(active: boolean): void {
    this.active = active
    this.marker.visible = active && this.model.visible
  }

  setSupporting(supporting: boolean): void {
    if (this.supporting === supporting) return
    this.supporting = supporting
    this.resetGesture()
  }

  setAppearance(skinId: SkinId, hatId: HatId): void {
    this.setBodyColor(skinColors[skinId])
    if (hatId === this.hatId) return
    this.setHat(hatId === 'none' ? undefined : this.assets?.clone(hatId))
    this.hatId = hatId
  }

  setOutfit(color: string, hat?: Object3D): void {
    this.setBodyColor(color)
    this.setHat(hat)
  }

  private setBodyColor(color: string): void {
    if (this.actor !== 'piggy') return
    if (!this.bodyMaterial) {
      const body = this.modelAsset.getObjectByName('Candy_body') ?? this.modelAsset.getObjectByName('Candy body')
      if (!(body instanceof Mesh) || !(body.material instanceof MeshStandardMaterial)) return
      this.bodyMaterial = body.material.clone()
      body.material = this.bodyMaterial
    }
    this.bodyMaterial.color.set(color)
  }

  private setHat(hat?: Object3D): void {
    this.hatId = undefined
    this.headMount.clear()
    if (hat) this.headMount.add(hat)
  }

  snap(position: ActorPosition, onPipe = false, elevation = onPipe ? 0.62 : 0) {
    this.action++
    this.moving = false
    this.bumping = false
    this.resetGesture()
    this.model.visible = true
    this.model.position.set(position.x, position.y + elevation, position.z)
    this.model.rotation.set(0, yaw[position.facing], 0)
    this.model.scale.setScalar(1)
    this.dustAge = 1
    this.dust.visible = false
  }

  async move(from: Position, to: Position, facing: Cardinal, kind: 'hop' | 'climb', signal: AbortSignal,
    reduced: boolean, fromPipe: boolean, toPipe: boolean, progress?: (t: number) => void,
    fromElevation = fromPipe ? 0.62 : 0, toElevation = toPipe ? 0.62 : 0) {
    const angle = this.model.rotation.y
    const turn = Math.atan2(Math.sin(yaw[facing] - angle), Math.cos(yaw[facing] - angle))
    const startY = from.y + fromElevation
    const endY = to.y + toElevation
    const climbing = kind === 'climb'
    const finished = await this.animate(reduced ? 0 : climbing ? 295 : 165, signal, (t) => {
      const eased = smooth(t)
      const horizontal = climbing ? (to.y > from.y ? t ** 2 : 1 - (1 - t) ** 2) : eased
      const height = climbing ? 0.08 : 0.34
      this.model.position.set(mix(from.x, to.x, horizontal), mix(startY, endY, climbing ? t : eased) + Math.sin(t * Math.PI) * height, mix(from.z, to.z, horizontal))
      this.model.rotation.y = angle + turn * smooth(Math.min(t * 2, 1))
      this.model.rotation.x = climbing ? 0 : Math.sin(t * Math.PI * 2) * 0.16
      const squash = t < 0.15 ? Math.sin(t / 0.15 * Math.PI) : t > 0.8 ? Math.sin((t - 0.8) / 0.2 * Math.PI) : 0
      const stretch = t > 0.15 && t < 0.8 ? Math.sin((t - 0.15) / 0.65 * Math.PI) : 0
      const width = climbing ? 1 : 1 + 0.10 * squash - 0.08 * stretch
      this.model.scale.set(width, climbing ? 1 : 1 - 0.14 * squash + 0.14 * stretch, width)
      progress?.(eased)
    })
    if (finished && !reduced && !toPipe) this.landing(to)
  }

  async warp(from: Position, to: Position, facing: Cardinal, signal: AbortSignal, reduced: boolean, onExit: () => void) {
    const entered = await this.animate(reduced ? 0 : 180, signal, (t) => {
      this.model.position.set(from.x, from.y + mix(0.62, 0.43, t) + Math.sin(t * Math.PI) * 0.24, from.z)
      this.model.rotation.y = yaw[facing] + t * Math.PI * 2
      this.model.scale.setScalar(mix(1, 0.10, smooth(t)))
    })
    if (!entered) return
    onExit()
    await this.animate(reduced ? 0 : 180, signal, (t) => {
      this.model.position.set(to.x, to.y + mix(0.43, 0.62, smooth(t)) + Math.sin(t * Math.PI) * 0.34, to.z)
      this.model.rotation.y = yaw[facing] + (t - 1) * Math.PI
      this.model.scale.setScalar(mix(0.10, 1, smooth(t)) + Math.sin(t * Math.PI) * 0.12)
    })
  }

  async enterHouse(from: Position, door: Position, facing: Cardinal, signal: AbortSignal, reduced: boolean) {
    const angle = this.model.rotation.y
    const turn = Math.atan2(Math.sin(yaw[facing] - angle), Math.cos(yaw[facing] - angle))
    const finished = await this.animate(reduced ? 0 : 250, signal, (t) => {
      const eased = smooth(t)
      this.model.rotation.y = angle + turn * eased
      this.model.position.set(mix(from.x, door.x, eased), from.y + Math.sin(t * Math.PI) * 0.29, mix(from.z, door.z, eased))
      this.model.scale.setScalar(mix(1, 0.12, eased))
    })
    if (finished) this.model.visible = false
  }

  async playSpring(from: Position, to: Position, signal: AbortSignal, reduced: boolean,
    toPipe = false, launch?: () => void, facing?: Cardinal, toElevation = toPipe ? 0.62 : 0) {
    const dx = to.x - from.x
    const dz = to.z - from.z
    const startAngle = this.model.rotation.y
    const targetAngle = facing ? yaw[facing] : dx || dz ? Math.atan2(dx, dz) : startAngle
    const endY = to.y + toElevation
    const turn = Math.atan2(Math.sin(targetAngle - startAngle), Math.cos(targetAngle - startAngle))
    let launched = false
    const complete = await this.animate(reduced ? 0 : 500, signal, (t) => {
      const flight = Math.max(0, (t - 0.14) / 0.86)
      const squash = flight ? Math.exp(-flight * 13) : Math.sin(t * Math.PI / 0.28)
      const padY = 0.30 - squash * 0.08
      const landingSquash = Math.sin(Math.PI * Math.max(0, (flight - 0.86) / 0.14)) * 0.16
      if (!reduced && !launched && t >= 0.14) {
        launched = true
        launch?.()
      }
      this.model.position.set(mix(from.x, to.x, flight), mix(from.y + padY, endY, flight)
        + launchHeight(flight, 1.15), mix(from.z, to.z, flight))
      this.model.rotation.y = startAngle + turn * smooth(Math.min(1, flight * 3))
      const spin = smooth(Math.min(1, flight / 0.88))
      this.model.rotation.x = spin === 1 ? 0 : spin * Math.PI * 2
      const width = 1 + 0.12 * squash + landingSquash * 0.7
      this.model.scale.set(width, 1 - 0.17 * squash - landingSquash, width)
    })
    if (complete && !reduced && !toPipe) this.landing(to)
  }

  async playSlide(from: Position, to: Position, path: readonly Position[], signal: AbortSignal, reduced: boolean,
    toPipe = false, trail?: (position: Position) => void, toElevation = toPipe ? 0.62 : 0) {
    const track = slideTrack(from, to, path)
    const position = new Vector3()
    let lastTrail = -1
    await this.animate(reduced ? 0 : Math.min(650, 160 + (track.length - 1) * 68), signal, (t) => {
      sampleTrack(track, smooth(t), position)
      this.model.position.copy(position)
      this.model.position.y += smooth(Math.max(0, (t - 0.72) / 0.28)) * toElevation
      this.model.rotation.x = -0.26 * Math.sin(t * Math.PI)
      this.model.scale.setScalar(1)
      if (!reduced && t < 1 && t - lastTrail >= 0.13) {
        lastTrail = t
        trail?.(position)
      }
    })
  }

  playPiggyback(from: Position, to: Position, signal: AbortSignal, reduced: boolean, fromElevation: number, toElevation: number) {
    const direction = to.x > from.x ? 'E' : to.x < from.x ? 'W' : to.z > from.z ? 'S' : 'N'
    return this.move(from, to, direction, 'hop', signal, reduced, false, false, undefined, fromElevation, toElevation)
  }

  playConveyor(track: readonly Position[], signal: AbortSignal, reduced: boolean, progress?: (t: number) => void) {
    return this.playTraverse('conveyor', track, signal, reduced, progress)
  }

  playGeyser(track: readonly Position[], signal: AbortSignal, reduced: boolean, progress?: (t: number) => void) {
    return this.playTraverse('geyser', track, signal, reduced, progress)
  }

  playIllusionCross(track: readonly Position[], signal: AbortSignal, reduced: boolean, progress?: (t: number) => void) {
    return this.playTraverse('illusionCross', track, signal, reduced, progress)
  }

  private async playTraverse(kind: 'conveyor' | 'geyser' | 'illusionCross', track: readonly Position[], signal: AbortSignal,
    reduced: boolean, progress?: (t: number) => void) {
    const position = new Vector3()
    const startAngle = this.model.rotation.y
    const crosses = kind === 'illusionCross'
    const lifts = kind === 'geyser'
    const first = track[0]
    const last = track[track.length - 1]
    const heading = Math.atan2(last.x - first.x, last.z - first.z)
    const turn = Math.atan2(Math.sin(heading - startAngle), Math.cos(heading - startAngle))
    const duration = crosses ? 435 : lifts ? 370 : Math.min(660, 90 + (track.length - 1) * 86)
    await this.animate(reduced ? 0 : duration, signal, (t) => {
      const eased = smooth(t)
      const pulse = Math.sin(t * Math.PI)
      sampleTrack(track, eased, position)
      this.model.position.copy(position)
      this.model.position.y += crosses ? 0.36 * pulse : lifts ? 0.08 * pulse : 0.03 * pulse
      if (crosses) this.model.rotation.y = startAngle + turn * smooth(Math.min(t * 3, 1))
      this.model.rotation.x = pulse * (crosses ? -0.19 : lifts ? 0.07 : -0.11)
      this.model.scale.set(1 - pulse * 0.06, 1 + pulse * 0.10, 1 - pulse * 0.06)
      progress?.(eased)
    })
  }

  bump(dir: Cardinal, signal: AbortSignal, reduced: boolean) {
    return this.playBump(dir, signal, reduced)
  }

  async playBump(dir: Cardinal, signal: AbortSignal, reduced: boolean) {
    if (this.moving || this.bumping || !this.model.visible || reduced || signal.aborted) return
    this.resetGesture()
    this.bumping = true
    const action = ++this.action
    const direction = yaw[dir] - this.model.rotation.y
    try {
      await animateScene(180, signal, (t) => {
        if (this.action !== action) return
        const rebound = Math.max(0, (t - 0.4) / 0.6)
        const wave = t <= 0.4 ? Math.sin(t / 0.4 * Math.PI / 2)
          : Math.cos(rebound * Math.PI * 1.35) * (1 - rebound) ** 1.4
        const squash = Math.sin(t * Math.PI) * 0.13
        this.gestures.position.set(Math.sin(direction) * wave * 0.16, 0, Math.cos(direction) * wave * 0.16)
        this.gestures.rotation.x = Math.cos(direction) * wave * 0.28
        this.gestures.rotation.z = -Math.sin(direction) * wave * 0.28
        this.gestures.scale.set(1 + squash, 1 - squash, 1 + squash)
      })
    } finally {
      if (this.action === action) {
        this.bumping = false
        this.resetGesture()
      }
    }
  }

  update(delta: number, reduced: boolean) {
    if (reduced && !this.moving && !this.bumping) this.resetGesture()
    if (!reduced && !this.moving && !this.bumping && this.model.visible && !this.supporting) this.updateIdle(delta)
    this.marker.position.copy(this.model.position)
    this.marker.position.y += 0.02
    this.marker.visible = this.active && this.model.visible
    this.dustAge = reduced ? 1 : this.dustAge + delta
    const t = Math.min(1, this.dustAge / 0.27)
    this.dust.visible = t < 1
    if (!this.dust.visible) return
    this.dustMaterial.opacity = 0.7 * (1 - t)
    this.puffs.forEach((puff, i) => {
      const angle = i * Math.PI * 2 / 3 + 0.3
      puff.position.set(Math.cos(angle) * (0.22 + t * 0.24), 0.025 + t * 0.13, Math.sin(angle) * (0.22 + t * 0.24))
      puff.scale.setScalar(1 + t * 0.45)
    })
  }

  dispose() {
    this.root.removeFromParent()
    this.dustGeometry.dispose()
    this.dustMaterial.dispose()
    this.markerGeometry.dispose()
    this.markerMaterial.dispose()
    this.bodyMaterial?.dispose()
  }

  private landing(position: Position) {
    this.dust.position.set(position.x, position.y, position.z)
    this.dustAge = 0
  }

  private resetGesture() {
    this.idleAge = 0
    this.gestures.position.set(0, 0, 0)
    this.gestures.rotation.set(0, 0, 0)
    this.gestures.scale.setScalar(1)
  }

  private updateIdle(delta: number) {
    const previousAge = this.idleAge
    this.idleAge += delta
    const idleDelay = 4.2
    if (this.idleAge < idleDelay) return
    if (previousAge < idleDelay) {
      this.idleGesture = Math.random() < 0.5 ? 'tilt' : 'hop'
      this.gestureDirection = Math.random() < 0.5 ? 1 : -1
    }
    const progress = (this.idleAge - idleDelay) / (this.idleGesture === 'tilt' ? 0.75 : 0.38)
    if (progress >= 1) {
      this.resetGesture()
      return
    }
    const amount = Math.sin(progress * Math.PI)
    if (this.idleGesture === 'hop') {
      this.gestures.position.y = amount * 0.13
      this.gestures.scale.y = 1 + Math.sin(progress * Math.PI * 2) * 0.07
    } else {
      this.gestures.rotation.z = amount * 0.16 * this.gestureDirection
    }
  }

  private async animate(duration: number, signal: AbortSignal, draw: (t: number) => void): Promise<boolean> {
    if (signal.aborted) return false
    const action = ++this.action
    this.moving = true
    this.bumping = false
    this.resetGesture()
    try {
      const complete = await animateScene(duration, signal, (t) => {
        if (this.action === action) draw(t)
      })
      return complete && this.action === action
    } finally {
      if (this.action === action) this.moving = false
    }
  }
}
