import {
  Box3, Group, Mesh, MeshBasicMaterial, Object3D, RingGeometry, Shape, ShapeGeometry, Vector3,
} from 'three'
import { samePosition } from '../core/engine'
import type { Cardinal, Position } from '../core/types'
import type { AssetLoader, AssetName } from '../scene/assetLoader'
import { offsets, workshopBounds } from './workshopModel'
import type { WorkshopCell, WorkshopDraft, WorkshopLayer } from './workshopModel'

const facingAngle: Record<Cardinal, number> = { N: Math.PI, E: Math.PI / 2, S: 0, W: -Math.PI / 2 }
const caps: Record<Exclude<WorkshopCell['tile'], 'bridge'>, AssetName> = {
  grass: 'grass_cap', ice: 'ice_tile', crumble: 'crumble_tile', conveyor: 'conveyor_tile',
}
const links = ['#8f9ea2', '#428dfe', '#ed9b2e', '#ad74ec', '#f2648d']
const { min, max } = workshopBounds

function createCellGeometry() {
  const edge = 0.485
  const corner = edge - 0.095
  const shape = new Shape()
  shape.moveTo(-corner, -edge)
  shape.lineTo(corner, -edge)
  shape.quadraticCurveTo(edge, -edge, edge, -corner)
  shape.lineTo(edge, corner)
  shape.quadraticCurveTo(edge, edge, corner, edge)
  shape.lineTo(-corner, edge)
  shape.quadraticCurveTo(-edge, edge, -edge, corner)
  shape.lineTo(-edge, -corner)
  shape.quadraticCurveTo(-edge, -edge, -corner, -edge)
  shape.closePath()
  return new ShapeGeometry(shape, 4).rotateX(-Math.PI / 2)
}

export class WorkshopBoard {
  readonly root = new Group()
  readonly pickTargets: Object3D[] = []
  readonly bounds = new Box3(new Vector3(min - 0.6, -1.7, min - 0.6), new Vector3(max + 0.6, 2.5, max + 0.6))
  private readonly grid = new Group()
  private readonly pieces = new Group()
  private readonly cellGeometry = createCellGeometry()
  private readonly markerGeometry = new RingGeometry(0.075, 0.115, 24).rotateX(-Math.PI / 2)
  private readonly gridMaterials = ['#fffaf0', '#edf8eb'].map(color => new MeshBasicMaterial({ color,
    transparent: true, opacity: 0.68, depthWrite: false, toneMapped: false }))
  private readonly markerMaterials = links.map(color => new MeshBasicMaterial({ color, toneMapped: false }))
  private readonly cursorGeometry = new RingGeometry(0.6, 0.69, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2)
  private readonly cursorMaterial = new MeshBasicMaterial({ color: '#fff1a4', toneMapped: false })
  private readonly cursor = new Mesh(this.cursorGeometry, this.cursorMaterial)

  constructor(private readonly assets: Pick<AssetLoader, 'clone'>) {
    this.root.name = 'Workshop'
    this.cursor.visible = false
    this.root.add(this.grid, this.pieces, this.cursor)
    for (let x = min; x <= max; x++) {
      for (let z = min; z <= max; z++) {
        const cell = new Mesh(this.cellGeometry, this.gridMaterials[Math.abs(x + z) % 2])
        cell.position.set(x, -0.04, z)
        this.grid.add(cell)
      }
    }
  }

  setHover(position?: Position) {
    this.cursor.visible = !!position
    if (position) this.cursor.position.set(position.x, position.y + 0.031, position.z)
  }

  update(draft: WorkshopDraft, layer: WorkshopLayer) {
    this.pieces.clear()
    this.pickTargets.length = 0
    this.grid.position.y = layer
    this.setHover()
    for (const target of this.grid.children) {
      const { x, z } = target.position
      target.userData.position = { x, y: layer, z }
      this.pickTargets.push(target)
    }
    // The active layer stays unobstructed. Lower layers provide building context.
    for (const cell of draft.cells) {
      if (cell.y > layer) continue
      const cellRoot = this.at(cell)
      if (cell.y === layer) this.pickTargets.push(cellRoot)
      const { tile, bridge, fixture } = cell
      if (tile === 'bridge') {
        this.model('bridge_plank', cellRoot, bridge?.axis === 'X' ? Math.PI / 2 : 0)
        if (bridge?.channel) this.marker(cellRoot, bridge.channel, 0.32, -0.30)
      } else {
        this.model('soil_plain', cellRoot)
        this.model(caps[tile], cellRoot, cell.conveyorDir && facingAngle[cell.conveyorDir])
      }
      let lift = 0
      switch (fixture?.kind) {
        case 'hold':
        case 'latch':
          this.model(fixture.kind === 'hold' ? 'button_amber' : 'button_blue', cellRoot)
          this.marker(cellRoot, fixture.channel, 0.32, -0.30)
          lift = 0.23
          break
        case 'spring':
          this.model('spring_pad', cellRoot, facingAngle[fixture.dir])
          lift = 0.30
          break
        case 'pipe':
          this.model('pipe_green', cellRoot)
          lift = 0.57
          break
      }
      if (cell.crate) this.model('crate_box', cellRoot).position.y = lift
      if (cell.daisy) {
        const flower = this.model('daisy', cellRoot)
        flower.position.set(cell.crate ? 0.28 : 0, lift, 0)
      }
      if (draft.start && samePosition(cell, draft.start)) {
        const piggy = this.model('piggy', cellRoot, facingAngle[draft.start.facing])
        piggy.position.y = lift
      }
    }
    if (draft.house && draft.house.y <= layer) {
      const { x, y, z, facing, channel } = draft.house
      const [dx, dz] = offsets[facing]
      const house = this.at(draft.house)
      const model = this.model('house_goal', house, facingAngle[facing])
      model.position.set(-dx * 0.95, 0, -dz * 0.95)
      if (channel) this.marker(house, channel, -0.32, 0.30)
      if (y === layer) {
        house.userData.position = { x, y, z }
        this.pickTargets.push(house)
      }
    }
    this.root.updateMatrixWorld(true)
  }

  dispose() {
    this.root.removeFromParent()
    this.root.clear()
    this.pieces.clear()
    this.grid.clear()
    this.pickTargets.length = 0
    this.cellGeometry.dispose()
    this.markerGeometry.dispose()
    this.cursorGeometry.dispose()
    this.cursorMaterial.dispose()
    for (const material of [...this.gridMaterials, ...this.markerMaterials]) material.dispose()
  }

  private at(position: Position): Group {
    const root = new Group()
    root.position.set(position.x, position.y, position.z)
    root.userData.position = position
    this.pieces.add(root)
    return root
  }

  private model(name: AssetName, root: Group, angle = 0): Group {
    const model = this.assets.clone(name)
    model.rotation.y = angle
    root.add(model)
    return model
  }

  private marker(root: Group, channel: number, x: number, z: number) {
    const marker = new Mesh(this.markerGeometry, this.markerMaterials[channel])
    marker.position.set(x, 0.035, z)
    root.add(marker)
  }
}
