import {
  Box3, CatmullRomCurve3, Color, DoubleSide, ExtrudeGeometry, Group, MathUtils, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Path, QuadraticBezierCurve3, ShaderMaterial, Shape,
  RingGeometry, ShapeGeometry, SphereGeometry, TubeGeometry, Vector3,
  type BufferGeometry, type Material, type Object3D, type PerspectiveCamera,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { isBridgeOpen, isButtonPressed, isGeyserActive, isSwitchActive, positionKey, turntableArmPositions } from '../core/engine';
import type {
  Actor, BridgeTileDef, BuntingDef, ButtonDef, Cardinal, DuckDef, GameEvent, GameState, GeyserDef,
  IllusionBridgeDef, LevelDef, Position, Rotation, ThemeId, TurntableDef,
} from '../core/types';
import { type AssetLoader, type AssetName } from './assetLoader';
import type { PiggyActor } from './piggyActor';
import { StudioMotes } from './studioMotes';
import { animateScene, launchHeight, sampleTrack, slideTrack, smooth } from './sceneMotion';

const facingAngle: Record<Cardinal, number> = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
const flagColors = ['#EA4E3D', '#F8BC32', '#5FB648', '#FAF7EE'];
const buttonColors = { hold: '#F8B62D', toggle: '#3598FA', latch: '#3598FA', rotate: '#B19AFF' };
const entranceDuration = 0.36;

type MechanismEvent = Extract<GameEvent, {
  type: 'spring' | 'slide' | 'rotate' | 'crumble' | 'piggyback' | 'conveyor' | 'geyser' | 'duckMove' |
    'magnetSnap' | 'illusionCross';
}>;
type FeedbackEvent = Extract<GameEvent, { type: 'buttonPress' | 'bridgeChange' | 'daisyCollect' }>;
type Actors = { piggy: PiggyActor; buddy?: PiggyActor };

export type EasterEgg = { kind: 'tree' | 'house' | 'cloud' } | { kind: 'sticker'; id: string };
interface ToyTarget {
  hit: EasterEgg;
  model: Group;
  age: number;
  origin: Vector3;
}
interface GeyserVisual {
  def: GeyserDef;
  jet: Object3D;
  platform: Object3D;
  foam: Mesh[];
  active: boolean;
  amount: number;
  burst: number;
}
interface DuckVisual {
  model: Group;
  key: Object3D;
  keyAngle: number;
}
interface IllusionVisual {
  def: IllusionBridgeDef;
  group: Group;
  stars: Mesh[];
  rings: Mesh[];
  active: boolean;
}

interface TurntableVisual {
  def: TurntableDef;
  rotor: Group;
  arms: Group[];
}

interface CircuitLink {
  beads: Mesh[];
  from: Vector3;
  to: Vector3;
  rise: number;
}

interface BridgeVisual {
  tile: BridgeTileDef;
  model: Group;
  planks: { mesh: Object3D; restY: number }[];
  bearers: Object3D[];
  active: boolean;
  elapsed: number;
}

interface BubbleVisual {
  model: Group;
  origin: Vector3;
  phase: number;
  radius: number;
  popAge: number;
}

interface Particle {
  mesh: Mesh;
  origin: Vector3;
  velocity: Vector3;
  age: number;
  duration: number;
  size: number;
  rising: boolean;
}

export class DioramaBuilder {
  readonly root = new Group();
  readonly bounds = new Box3();
  readonly tileTargets: Object3D[] = [];
  readonly bubbleTargets: Object3D[] = [];
  readonly easterEggTargets: Object3D[] = [];
  private readonly toyTargets = new Map<Object3D, ToyTarget>();
  private sticker?: ToyTarget;
  private stickerCollected = false;
  private readonly geysers = new Map<string, GeyserVisual>();
  private readonly ducks = new Map<string, DuckVisual>();
  private readonly illusions = new Map<string, IllusionVisual>();
  private readonly beltGlints: Mesh[] = [];
  private readonly ground = new Group();
  private readonly extras = new Group();
  private readonly previews = new Group();
  private readonly circuit = new Group();
  private readonly hint = new Group();
  private readonly circuitLinks: CircuitLink[] = [];
  private readonly entrance: { group: Group; y: number; origin: Position; delay: number }[] = [];
  private readonly crumbleTiles = new Map<string, Group>();
  private readonly brokenCrumbles = new Set<string>();
  private readonly recoveringCrumbles = new Map<Group, number>();
  private occupiedCrumble?: Group;
  private readonly turntables = new Map<string, TurntableVisual>();
  private readonly springs = new Map<string, { pad: Object3D; restY: number; age: number; facing: Cardinal }>();
  private readonly spoutDrops: { object: Object3D; origin: Vector3; scale: Vector3; phase: number }[] = [];
  private readonly nightLights: { material: MeshStandardMaterial; intensity: number }[] = [];
  private readonly nightMaterials = new Map<Material, Map<string, MeshStandardMaterial>>();
  private readonly shockwaves: { mesh: Mesh; material: MeshBasicMaterial; age: number }[] = [];
  private readonly geometry = new Set<BufferGeometry>();
  private readonly materials = new Set<Material>();
  private readonly bridges: BridgeVisual[] = [];
  private readonly buttons: {
    def: ButtonDef; cap: Object3D; restY: number; material: MeshStandardMaterial;
    value: number; from: number; elapsed: number; active: boolean;
  }[] = [];
  private readonly daisies: { id: string; model: Group; baseY: number; phase: number; collected: boolean }[] = [];
  private readonly crates: Group[] = [];
  private readonly flags: { pivot: Group; phase: number }[] = [];
  private readonly bubbles: BubbleVisual[] = [];
  private readonly clouds: { model: Group; size: number; viewX: number; viewY: number }[] = [];
  private readonly sceneCenter = new Vector3();
  private readonly particles: Particle[] = [];
  private readonly sphere = this.ownGeometry(new SphereGeometry(1, 22, 16));
  private readonly drops = this.ownMaterial(new MeshPhysicalMaterial({
    color: '#D8FFF8', roughness: 0.12, clearcoat: 1, transmission: 0.42, transparent: true, opacity: 0.86,
  }));
  private readonly previewGeometry = this.ownGeometry(makeOutline(0.76, 0.11, 0.047));
  private readonly previewMaterial = this.ownMaterial(new MeshBasicMaterial({
    color: '#F9FFF1', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false, side: DoubleSide,
  }));
  private readonly pathMaterial = this.ownMaterial(new MeshBasicMaterial({
    color: '#F9FFF1', transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false,
  }));
  private readonly confettiMaterials = flagColors.map((color) =>
    this.ownMaterial(new MeshStandardMaterial({ color, roughness: 0.4 })));
  private readonly crystal = this.ownGeometry(new RoundedBoxGeometry(1, 1, 1, 2, 0.12));
  private readonly iceSparkles = ['#E4FCFF', '#A8E9FF'].map((color) =>
    this.ownMaterial(new MeshBasicMaterial({ color, toneMapped: false })));
  private readonly crumbs = ['#F2C98A', '#C98A4B'].map((color) =>
    this.ownMaterial(new MeshStandardMaterial({ color, roughness: 0.56 })));
  private readonly ringGeometry = this.ownGeometry(new RingGeometry(0.83, 1, 48));
  private readonly starGeometry = this.ownGeometry(makeStar());
  private readonly heartGeometry = this.ownGeometry(makeHeart());
  private readonly petalGeometry = this.ownGeometry(new SphereGeometry(1, 10, 8).scale(0.62, 1, 0.24));
  private readonly starMaterial = this.ownMaterial(new MeshBasicMaterial({ color: '#FFE079', toneMapped: false }));
  private readonly bridgeGlow = this.ownMaterial(new MeshBasicMaterial({
    color: '#FFE492', transparent: true, opacity: 0.67, depthWrite: false, toneMapped: false,
  }));
  private readonly endpointGlow = this.ownMaterial(new MeshBasicMaterial({ color: '#FFDE8C', toneMapped: false }));
  private readonly foamMaterial = this.ownMaterial(new MeshBasicMaterial({ color: '#D6F7FF', toneMapped: false }));
  private readonly beltGlintMaterial = this.ownMaterial(new MeshBasicMaterial({
    color: '#FFE1D5', transparent: true, opacity: 0.29, depthWrite: false, toneMapped: false,
  }));
  private readonly magnetMaterials = ['#79D6FF', '#FF9FD2'].map((color) =>
    this.ownMaterial(new MeshBasicMaterial({ color, toneMapped: false })));
  private readonly heartMaterials = ['#FF719D', '#FFF3E1'].map((color) =>
    this.ownMaterial(new MeshStandardMaterial({ color, roughness: 0.34 })));
  private readonly petalMaterials = ['#FF729A', '#FFE391', '#B699FF', '#FAFBDB'].map((color) =>
    this.ownMaterial(new MeshStandardMaterial({ color, roughness: 0.53 })));
  private readonly hintMaterial = this.ownMaterial(new MeshBasicMaterial({
    color: '#FFE085', transparent: true, depthWrite: false, toneMapped: false, side: DoubleSide,
  }));
  private readonly circuitMaterial = this.ownMaterial(new MeshBasicMaterial({ color: '#FFF0B5', toneMapped: false }));
  private readonly smokeMaterial = this.ownMaterial(new MeshStandardMaterial({
    color: '#FFF8E9', transparent: true, depthWrite: false, roughness: 1,
  }));
  private readonly smoke = new Mesh(this.sphere, this.smokeMaterial);
  private readonly smokeOrigin = new Vector3();
  private readonly motes = new StudioMotes();
  private doorMaterial?: MeshStandardMaterial;
  private readonly doorShutter: Mesh;
  private readonly balloons?: Object3D;
  private balloonRise = 0;
  private doorAmount = 0;
  private doorOpen = false;
  private readonly houseCenter: Vector3;
  private readonly tileHeights = new Map<string, number>();
  private elapsed = 0;
  private entranceAge = 0;
  private theme: ThemeId = 'mint';
  private reducedMotion = false;
  private circuitSource?: string;
  private visualRevision = 0;

  constructor(private readonly assets: AssetLoader, private readonly level: LevelDef, state: GameState, reducedMotion = false) {
    this.root.add(this.ground, this.extras, this.previews, this.hint, this.circuit);
    const geyserTops = new Set(level.geysers.map((def) => positionKey({ ...def, y: def.targetY })));
    for (const tile of level.tiles) {
      const key = positionKey(tile);
      this.tileHeights.set(key, 0);
      // A cloud platform occupies this walk cell. A soil cube here would fill the water column.
      if (geyserTops.has(key)) continue;
      const tileRoot = new Group();
      this.entranceGroup(tile).add(tileRoot);
      const table = level.turntables.find(({ pivot }) => positionKey(pivot) === key);
      if (tile.kind === 'bridge') {
        const model = this.place('bridge_plank', tileRoot);
        model.rotation.y = tile.axis === 'X' ? Math.PI / 2 : 0;
        const planks: BridgeVisual['planks'] = [];
        const bearers: Object3D[] = [];
        model.traverse((node) => {
          if (node.name.startsWith('Plank')) planks.push({ mesh: node, restY: node.position.y });
          if (/bearer/i.test(node.name)) bearers.push(node);
        });
        this.bridges.push({ tile, model, planks, bearers, active: false, elapsed: 0 });
      } else {
        const soil = table ? 'studs' : ('soil' in tile ? tile.soil : undefined) ?? 'plain';
        const body = this.place(`soil_${soil}`, tileRoot);
        if (tile.kind === 'crumble') {
          body.position.y = -0.02;
          this.addNightLight(body, /^Soil$/i, '#F1B373', 0, '#BC814D');
          this.crumbleTiles.set(key, tileRoot);
        }
        const cap = this.place(table ? 'turntable_hub' : tile.kind === 'ice' ? 'ice_tile'
          : tile.kind === 'crumble' ? 'crumble_tile' : tile.kind === 'conveyor' ? 'conveyor_tile' : 'grass_cap', tileRoot);
        if (tile.kind === 'conveyor') this.addBeltGlint(cap, tile.dir);
        if (tile.kind === 'ice') this.addNightLight(cap, /ice|frost/i, '#80D6FF', 0.24);
        if (soil === 'spout') this.addSpoutDrops(body);
        if (tile.kind === 'grass') {
          if (tile.extraUnderSoil) this.place(`soil_${tile.extraUnderSoil}`, tileRoot, 0, -1, 0);
          if (tile.hasBoPlaque) this.place('bo_plaque', tileRoot, 0, -0.72, 0.49);
          if (tile.prop) {
            const prop = this.place(tile.prop, tileRoot);
            if (tile.prop === 'tree_cube') this.registerToy(prop, { kind: 'tree' });
          }
        }
        if (table) this.addTurntable(table, tileRoot, cap, state.turntableRotations[table.id] ?? table.initialRotation ?? 0);
      }
      this.registerTile(tileRoot, tile, false);
    }

    for (const def of level.buttons) {
      const name = def.kind === 'hold' ? 'button_amber' : def.kind === 'rotate' ? 'button_lilac' : 'button_blue';
      const model = this.place(name, this.entranceGroup(def));
      const cap = model.getObjectByName('Cap');
      const base = model.getObjectByName('Base');
      if (!cap || !(base instanceof Mesh) || !(base.material instanceof MeshStandardMaterial)) {
        throw new Error('Button GLB is missing its independently animated Cap or Base');
      }
      const material = this.ownMaterial(base.material.clone());
      material.emissive.set(buttonColors[def.kind]);
      base.material = material;
      this.buttons.push({ def, cap, restY: cap.position.y, material, value: 0, from: 0, elapsed: 1, active: false });
      this.tileHeights.set(positionKey(def), 0.23);
      this.registerTile(model, def);
    }
    for (const def of level.springs) {
      const model = this.place('spring_pad', this.entranceGroup(def));
      model.rotation.y = facingAngle[def.dir];
      const pad = model.getObjectByName('Pad');
      if (!pad) throw new Error('Spring GLB is missing its independently animated Pad');
      const key = positionKey(def);
      this.springs.set(key, { pad, restY: pad.position.y, age: 1, facing: def.dir });
      this.tileHeights.set(key, 0.30);
      this.registerTile(model, def);
    }
    for (const { upper, lower } of level.ladders) {
      const dx = lower.x - upper.x;
      const dz = lower.z - upper.z;
      const ladder = this.place('ladder', this.entranceGroup({
        x: upper.x + dx * 0.49, y: upper.y, z: upper.z + dz * 0.49,
      }));
      ladder.rotation.y = Math.atan2(dx, dz);
      ladder.scale.y = upper.y - lower.y;
      this.registerTile(ladder, upper);
    }
    for (const pipe of level.pipes) {
      const model = this.place(`pipe_${pipe.pairId}`, this.entranceGroup(pipe));
      this.tileHeights.set(positionKey(pipe), 0.57);
      this.registerTile(model, pipe);
    }
    for (const def of level.geysers) this.addGeyser(def);
    for (const def of level.illusionBridges) this.addIllusionBridge(def);
    for (const def of level.ducks) {
      const carrier = new Group();
      carrier.position.set(def.x, def.y, def.z);
      this.ground.add(carrier);
      const model = this.place('duck_toy', this.entranceGroup({ x: 0, y: 0, z: 0 }, carrier, def));
      const key = model.getObjectByName('Key');
      if (!key) throw new Error('Duck GLB is missing its Key node');
      this.ducks.set(def.id, { model: carrier, key, keyAngle: key.rotation.z });
      this.registerTile(carrier, def);
    }
    for (const daisy of level.daisies) {
      const model = this.place('daisy', this.entranceGroup(daisy));
      this.registerTile(model, daisy);
      this.addNightLight(model, /yellow.?center/i, '#FFD36F', 0.48);
      const baseY = this.tileHeights.get(positionKey(daisy)) ?? 0;
      this.daisies.push({ id: daisy.id, model, baseY, phase: this.daisies.length * 2.7, collected: false });
    }
    for (const crate of level.crates) {
      const carrier = new Group();
      carrier.position.set(crate.x, crate.y, crate.z);
      this.ground.add(carrier);
      this.crates.push(carrier);
      this.place(crate.magnetic ? 'magnet_crate' : 'crate_box', this.entranceGroup({ x: 0, y: 0, z: 0 }, carrier, crate));
    }

    this.houseCenter = new Vector3(level.house.centerX, level.house.y, level.house.centerZ);
    const house = this.place('house_goal', this.entranceGroup(this.houseCenter));
    house.rotation.y = facingAngle[level.house.facing ?? 'S'];
    this.balloons = house.getObjectByName('Balloons');
    this.doorShutter = new Mesh(
      this.ownGeometry(new RoundedBoxGeometry(0.413, 0.383, 0.032, 4, 0.016)),
      this.ownMaterial(new MeshPhysicalMaterial({ color: '#2573D9', roughness: 0.24, clearcoat: 0.36 })),
    );
    this.doorShutter.position.set(0, 0.305, 0.473);
    house.add(this.doorShutter);
    this.registerTile(house, level.house.porch);
    this.registerToy(house, { kind: 'house' });
    this.addNightLight(house, /window.?pane|porthole.?glass/i, '#FFC471', 0.66);
    house.traverse((node) => {
      if (node instanceof Mesh && node.name.replace(/_/g, ' ') === 'Deep Blue Door Recess'
        && node.material instanceof MeshStandardMaterial) {
        this.doorMaterial = this.ownMaterial(node.material.clone());
        this.doorMaterial.emissive.set('#FFCA7D');
        node.material = this.doorMaterial;
      }
    });

    this.bounds.setFromObject(this.ground);
    for (const { def } of this.turntables.values()) {
      for (const rotation of [0, 1, 2, 3] as const) {
        for (const arm of turntableArmPositions(def, rotation)) {
          this.bounds.expandByPoint(new Vector3(arm.x - 0.48, arm.y - 0.35, arm.z - 0.48));
          this.bounds.expandByPoint(new Vector3(arm.x + 0.48, arm.y, arm.z + 0.48));
        }
      }
    }
    for (const [index, bunting] of level.buntings.entries()) this.addBunting(bunting, index);
    this.addScenery();
    if (level.secretSticker) {
      const { id, side, x, y, z } = level.secretSticker;
      const angle = facingAngle[side];
      const model = this.place('sticker_star', this.extras,
        x + Math.sin(angle) * 0.50, y - 0.54, z + Math.cos(angle) * 0.50);
      model.rotation.y = angle;
      this.sticker = this.registerToy(model, { kind: 'sticker', id });
    }
    for (const entry of this.entrance) {
      entry.delay = Math.hypot(entry.origin.x - this.sceneCenter.x, entry.origin.z - this.sceneCenter.z) * 0.032;
    }
    this.motes.place(this.bounds);
    this.extras.add(this.motes.root);
    this.smokeOrigin.set(0.36, 2.02, 0.10);
    this.smoke.visible = false;
    house.add(this.smoke);
    this.setState(state, true);
    this.setTheme(level.theme);
    this.entranceAge = 0;
    this.reducedMotion = reducedMotion;
    this.updateEntrance(0, reducedMotion);
    this.root.updateMatrixWorld(true);
  }

  setState(state: GameState, immediate = false, syncTransforms = true): void {
    for (const bridge of this.bridges) this.setBridgeActive(bridge, isBridgeOpen(state, bridge.tile));
    for (const button of this.buttons) this.setButtonActive(button, isButtonPressed(state, button.def));
    for (const daisy of this.daisies) daisy.collected = state.collectedDaisies.includes(daisy.id);
    const lock = state.level.house.requiredSwitchId;
    this.doorOpen = lock === undefined || isSwitchActive(state, lock);
    for (const geyser of this.geysers.values()) geyser.active = isGeyserActive(state, geyser.def);
    this.setAlignedIllusions(state.alignedIllusions);
    if (syncTransforms) {
      if (immediate) {
        this.visualRevision++;
        this.setPreview();
        this.setHintPosition();
        this.setCircuit();
        this.clearTransientEffects();
      }
      for (const [key, tile] of this.crumbleTiles) {
        const broken = state.brokenTiles.includes(key);
        if (!broken && this.brokenCrumbles.has(key) && !this.reducedMotion) this.recoveringCrumbles.set(tile, 0);
        if (broken) this.brokenCrumbles.add(key);
        else this.brokenCrumbles.delete(key);
        if (immediate || broken) {
          tile.position.set(0, 0, 0);
          tile.rotation.set(0, 0, 0);
          tile.scale.setScalar(1);
        }
        tile.visible = !broken;
        tile.userData.pickable = !broken;
      }
      const occupied = this.crumbleTiles.get(positionKey(state.piggy)) ??
        (state.buddy && this.crumbleTiles.get(positionKey(state.buddy)));
      if (this.occupiedCrumble && this.occupiedCrumble !== occupied) this.occupiedCrumble.rotation.set(0, 0, 0);
      this.occupiedCrumble = occupied;
      for (const [id, table] of this.turntables) {
        this.setTurntableRotation(table, state.turntableRotations[id] ?? table.def.initialRotation ?? 0);
      }
      for (const def of state.ducks) this.setDuckPosition(def, immediate);
      for (const [index, position] of state.crates.entries()) {
        this.setCratePosition(index, position);
        if (immediate) this.crates[index]?.rotation.set(0, 0, 0);
      }
    }
    if (immediate) this.updateFeedback(0, true);
  }

  applyFeedback(event: FeedbackEvent, reduced = this.reducedMotion): void {
    if (event.type === 'buttonPress') {
      const button = this.buttons.find(({ def }) => positionKey(def) === positionKey(event.position));
      if (button) this.setButtonActive(button, event.active);
      if (this.level.house.requiredSwitchId === event.switchId) this.doorOpen = event.active;
      for (const geyser of this.geysers.values()) {
        if (geyser.def.switchId === event.switchId) geyser.active = event.active;
      }
    } else if (event.type === 'bridgeChange') {
      for (const bridge of this.bridges) {
        if (bridge.tile.switchId === event.switchId) this.setBridgeActive(bridge, bridge.tile.initialOpen !== event.active);
      }
    } else {
      const daisy = this.daisies.find(({ id }) => id === event.id);
      if (daisy) daisy.collected = true;
    }
    if (reduced) this.updateFeedback(0, true);
  }

  private setBridgeActive(bridge: BridgeVisual, active: boolean): void {
    if (bridge.active !== active) {
      bridge.active = active;
      bridge.elapsed = 0;
    }
    bridge.model.userData.pickable = active;
  }

  private setButtonActive(button: typeof this.buttons[number], active: boolean): void {
    if (button.active === active) return;
    button.active = active;
    button.from = button.value;
    button.elapsed = 0;
  }

  actorElevation(position: Position, supportingActor?: Position): number {
    if (supportingActor && position.x === supportingActor.x && position.z === supportingActor.z &&
      position.y === supportingActor.y + 1) return this.actorElevation(supportingActor) - 0.42;
    return this.isPipe(position) ? 0.62 : this.crateElevation(position);
  }

  crateElevation(position: Position): number {
    const key = positionKey(position);
    if (this.springs.has(key)) return 0.30;
    const geyser = this.geysers.get(key);
    return geyser && !geyser.active ? 0.14 : 0;
  }

  setAlignedIllusions(ids: readonly string[]): void {
    for (const [id, bridge] of this.illusions) {
      bridge.active = ids.includes(id);
      bridge.group.visible = bridge.active;
    }
  }

  setCratePosition(index: number, position: Position, elevation = this.crateElevation(position)): void {
    const crate = this.crates[index];
    if (!crate) return;
    crate.position.set(position.x, position.y + elevation, position.z);
    this.registerHitPosition(crate, position);
    if (!this.tileTargets.includes(crate)) this.tileTargets.push(crate);
  }

  setPreview(position?: Position, path: readonly Position[] = []): void {
    this.previews.clear();
    if (!position) return;
    const mark = new Mesh(this.previewGeometry, this.previewMaterial);
    mark.rotation.x = -Math.PI / 2;
    mark.position.set(position.x, position.y + (this.tileHeights.get(positionKey(position)) ?? 0) + 0.016, position.z);
    this.previews.add(mark);
    for (const step of path) {
      if (positionKey(step) === positionKey(position)) continue;
      const bead = new Mesh(this.sphere, this.pathMaterial);
      bead.position.set(step.x, step.y + (this.tileHeights.get(positionKey(step)) ?? 0) + 0.031, step.z);
      bead.scale.set(0.039, 0.012, 0.039);
      this.previews.add(bead);
    }
  }

  setTheme(theme: ThemeId): void {
    this.theme = theme;
    this.motes.setTheme(theme);
    for (const bubble of this.bubbles) bubble.model.visible = theme === 'mint' && bubble.popAge >= 5;
    for (const { material, intensity } of this.nightLights) {
      material.emissiveIntensity = theme === 'twilight' ? intensity : 0;
    }
    this.updateFeedback(0, false);
  }

  setHint(position?: Position): void {
    this.setHintPosition(position);
  }

  setHintPosition(position?: Position): void {
    this.hint.clear();
    if (!position) return;
    const mark = new Mesh(this.previewGeometry, this.hintMaterial);
    mark.rotation.x = -Math.PI / 2;
    mark.position.set(position.x, position.y + (this.tileHeights.get(positionKey(position)) ?? 0) + 0.029, position.z);
    this.hintMaterial.opacity = 0.82;
    this.hint.add(mark);
  }

  setCircuit(position?: Position): void {
    if (!position) {
      this.setCircuitLinks();
      return;
    }
    const source = positionKey(position);
    if (source === this.circuitSource) return;
    const button = this.level.buttons.find((def) => positionKey(def) === source);
    const pipe = this.level.pipes.find((def) => positionKey(def) === source);
    if (button?.kind === 'rotate') {
      const table = this.turntables.get(button.turntableId);
      this.setCircuitLinks(position, table ? [table.def.pivot] : [], buttonColors.rotate);
    } else if (button) {
      const targets: Position[] = this.level.tiles.filter((tile): tile is BridgeTileDef =>
        tile.kind === 'bridge' && tile.switchId === button.switchId);
      if (this.level.house.requiredSwitchId === button.switchId) {
        const angle = facingAngle[this.level.house.facing ?? 'S'];
        targets.push({ x: this.houseCenter.x + 0.55 * Math.sin(angle), y: this.houseCenter.y + 0.27,
          z: this.houseCenter.z + 0.55 * Math.cos(angle) });
      }
      this.setCircuitLinks(position, targets, buttonColors[button.kind]);
    } else if (pipe) {
      const targets = this.level.pipes.filter((other) => other !== pipe && other.pairId === pipe.pairId);
      this.setCircuitLinks(position, targets, pipe.pairId === 'green' ? '#B4FFA5' : '#FFB697');
    } else {
      this.setCircuitLinks();
    }
    this.circuitSource = source;
  }

  setCircuitLinks(from?: Position, targets: readonly Position[] = [], color: Color | string | number = '#FFE3A1'): void {
    this.circuitSource = undefined;
    this.circuit.clear();
    this.circuitLinks.length = 0;
    if (!from) return;
    this.circuitMaterial.color.set(color).lerp(new Color('#FFF7D9'), 0.35);
    const endpoint = (position: Position) => new Vector3(position.x,
      position.y + (this.tileHeights.get(positionKey(position)) ?? 0) + 0.10, position.z);
    const start = endpoint(from);
    for (const target of targets) {
      const to = endpoint(target);
      const distance = start.distanceTo(to);
      if (distance < 0.1) continue;
      const beads = Array.from({ length: Math.ceil(distance * 5.2) + 5 }, () => {
        const bead = new Mesh(this.sphere, this.circuitMaterial);
        this.circuit.add(bead);
        return bead;
      });
      this.circuitLinks.push({ beads, from: start, to, rise: MathUtils.clamp(distance * 0.29, 0.46, 1.46) });
    }
    this.updateMarkers(this.reducedMotion);
  }

  popBubble(object: Object3D): boolean {
    let ancestor: Object3D | null = object;
    while (ancestor && !ancestor.userData.bubble) ancestor = ancestor.parent;
    const bubble: BubbleVisual | undefined = ancestor?.userData.bubble;
    if (!bubble || !bubble.model.visible) return false;
    bubble.model.visible = false;
    bubble.popAge = 0;
    if (!this.reducedMotion) this.scatter(bubble.model.position, 6, 0.39, 0.047, 1.08);
    return true;
  }

  triggerEasterEgg(object: Object3D): EasterEgg | undefined {
    let node: Object3D | null = object;
    while (node && !this.toyTargets.has(node)) node = node.parent;
    const toy = node && this.toyTargets.get(node);
    if (!toy || !toy.model.visible || toy.model.userData.pickable === false) return undefined;
    const { hit, model } = toy;
    toy.age = this.reducedMotion ? 1 : 0;
    const origin = model.getWorldPosition(new Vector3());
    if (hit.kind === 'sticker') {
      this.stickerCollected = true;
      model.userData.pickable = false;
      model.visible = !this.reducedMotion;
      if (!this.reducedMotion) this.scatter(origin, 12, 0.60, 0.058, 1.55, [this.starMaterial], this.starGeometry);
    } else if (!this.reducedMotion && hit.kind === 'tree') {
      this.scatter(origin.add(new Vector3(0, 0.84, 0)), 8, 0.88, 0.072, 1.28, this.petalMaterials, this.petalGeometry);
    } else if (!this.reducedMotion && hit.kind === 'house') {
      model.localToWorld(origin.copy(this.smokeOrigin));
      this.scatter(origin, 5, 0.98, 0.10, 1.02, this.heartMaterials, this.heartGeometry, 'rise');
    } else if (!this.reducedMotion && hit.kind === 'cloud') {
      this.scatter(origin.add(new Vector3(0, -0.35, 0)), 16, 0.80, 0.090, 1.85,
        [...this.confettiMaterials, ...this.petalMaterials], this.crystal, 'rain');
    }
    return hit;
  }

  setStickerCollected(collected: boolean): void {
    const sticker = this.sticker;
    if (!sticker || collected === this.stickerCollected) return;
    this.stickerCollected = collected;
    sticker.age = 1;
    sticker.model.visible = !collected;
    sticker.model.userData.pickable = !collected;
    sticker.model.position.copy(sticker.origin);
    sticker.model.rotation.z = 0;
    sticker.model.scale.setScalar(1);
  }

  async animateEvent(event: MechanismEvent, signal: AbortSignal, reduced: boolean,
    actors: PiggyActor | Actors): Promise<void> {
    if (signal.aborted) return;
    const getActor = (id: Actor) => 'piggy' in actors ? actors[id] : actors;
    switch (event.type) {
      case 'spring': {
        const spring = this.springs.get(positionKey(event.pad));
        if (spring) spring.age = reduced ? 1 : 0;
        const launch = () => this.springWave(event.pad);
        if (event.entity === 'crate') {
          await this.animateCrateSpring(event.crateIndex, event.from, event.to, signal, reduced, launch);
        } else {
          await getActor(event.entity)?.playSpring(event.from, event.to, signal, reduced, this.isPipe(event.to), launch,
            spring?.facing, this.actorElevation(event.to));
        }
        break;
      }
      case 'slide':
        if (event.entity === 'crate') {
          await this.animateCrateSlide(event.crateIndex, event.from, event.to, event.path, signal, reduced);
        } else {
          await getActor(event.entity)?.playSlide(event.from, event.to, event.path, signal, reduced, this.isPipe(event.to),
            (position) => this.slideTrail(position), this.actorElevation(event.to));
        }
        break;
      case 'rotate':
        await this.animateTurntable(event, signal, reduced);
        break;
      case 'crumble':
        await this.animateCrumble(event.position, signal, reduced);
        break;
      case 'piggyback': {
        const { from, to, actor } = event;
        const support = { ...to, y: to.y - 1 };
        if ('piggy' in actors) getActor(actor === 'piggy' ? 'buddy' : 'piggy')?.setSupporting(true);
        await getActor(actor)?.playPiggyback(from, to, signal, reduced,
          this.actorElevation(from), this.actorElevation(to, support));
        break;
      }
      case 'conveyor':
      case 'geyser':
      case 'illusionCross':
        await this.animateTraverse(event, signal, reduced, getActor);
        break;
      case 'duckMove':
        await this.animateDuck(event, signal, reduced);
        break;
      case 'magnetSnap':
        this.playMagnetSparks(event.indices, reduced);
        break;
    }
  }

  async animateCrateSpring(crateIndex: number, from: Position, to: Position, signal: AbortSignal, reduced: boolean,
    launch?: () => void): Promise<void> {
    const crate = this.crates[crateIndex];
    if (!crate) return;
    const revision = this.visualRevision;
    let launched = false;
    const startY = from.y + this.crateElevation(from);
    const endY = to.y + this.crateElevation(to);
    const finished = await animateScene(reduced ? 0 : 470, signal, (t) => {
      if (revision !== this.visualRevision) return;
      const flight = Math.max(0, (t - 0.14) / 0.86);
      if (!reduced && !launched && t >= 0.14) {
        launched = true;
        launch?.();
      }
      const compression = (flight ? Math.exp(-flight * 13) : Math.sin(t * Math.PI / 0.28)) * 0.08;
      crate.position.set(MathUtils.lerp(from.x, to.x, flight),
        MathUtils.lerp(startY, endY, flight) + launchHeight(flight, 1.15) - compression,
        MathUtils.lerp(from.z, to.z, flight));
      crate.rotation.x = Math.sin(flight * Math.PI * 2) * 0.47;
      crate.rotation.z = Math.sin(flight * Math.PI) * 0.31;
    });
    if (!finished || revision !== this.visualRevision) return;
    crate.rotation.x = 0;
    crate.rotation.z = 0;
    this.setCratePosition(crateIndex, to);
  }

  async animateCrateSlide(crateIndex: number, from: Position, to: Position, path: readonly Position[], signal: AbortSignal,
    reduced: boolean): Promise<void> {
    const crate = this.crates[crateIndex];
    if (!crate) return;
    const revision = this.visualRevision;
    const track = slideTrack(from, to, path).map((point) => ({ ...point, y: point.y + this.crateElevation(point) }));
    let lastTrail = -1;
    const finished = await animateScene(reduced ? 0 : Math.min(580, 140 + 70 * (track.length - 1)), signal, (t) => {
      if (revision !== this.visualRevision) return;
      sampleTrack(track, smooth(t), crate.position);
      crate.rotation.z = Math.sin(t * Math.PI) * 0.11;
      if (!reduced && t < 1 && t - lastTrail >= 0.13) {
        lastTrail = t;
        this.slideTrail(crate.position);
      }
    });
    if (!finished || revision !== this.visualRevision) return;
    crate.rotation.z = 0;
    this.setCratePosition(crateIndex, to);
  }

  private async animateTraverse(event: Extract<MechanismEvent, { type: 'conveyor' | 'geyser' | 'illusionCross' }>,
    signal: AbortSignal, reduced: boolean, getActor: (id: Actor) => PiggyActor | undefined): Promise<void> {
    const { from, to } = event;
    const entity = event.type === 'illusionCross' ? event.actor : event.entity;
    const elevate = (point: Position) => entity === 'crate' ? this.crateElevation(point) : this.actorElevation(point);
    const track = slideTrack(from, to, event.type === 'conveyor' ? event.path : [])
      .map((point) => ({ ...point, y: point.y + elevate(point) }));
    const geyser = event.type === 'geyser' ? this.geysers.get(positionKey(from)) ?? this.geysers.get(positionKey(to)) : undefined;
    if (geyser) {
      geyser.active = true;
      geyser.burst = reduced ? 1 : 0;
    }
    const position = new Vector3();
    let previous = -1;
    const trail = (t: number) => {
      if (reduced || t >= 1 || t - previous < 0.14) return;
      previous = t;
      sampleTrack(track, t, position);
      position.y += 0.11;
      if (event.type === 'geyser') this.scatter(position, 4, 0.40, 0.055, 1.26);
      else if (event.type === 'illusionCross') this.scatter(position, 3, 0.49, 0.074, 0.72, [this.starMaterial], this.starGeometry);
      else this.scatter(position, 3, 0.34, 0.048, 0.58, this.petalMaterials, this.crystal);
    };
    if (entity !== 'crate') {
      const actor = getActor(entity);
      if (event.type === 'illusionCross') await actor?.playIllusionCross(track, signal, reduced, trail);
      else if (event.type === 'geyser') await actor?.playGeyser(track, signal, reduced, trail);
      else await actor?.playConveyor(track, signal, reduced, trail);
      return;
    }
    const crateIndex = event.type !== 'illusionCross' ? event.crateIndex : undefined;
    const crate = crateIndex === undefined ? undefined : this.crates[crateIndex];
    if (!crate || crateIndex === undefined) return;
    const revision = this.visualRevision;
    const duration = event.type === 'geyser' ? 370 : Math.min(660, 90 + (track.length - 1) * 86);
    const finished = await animateScene(reduced ? 0 : duration, signal, (t) => {
      if (revision !== this.visualRevision) return;
      const eased = smooth(t);
      sampleTrack(track, eased, crate.position);
      crate.rotation.z = Math.sin(t * Math.PI * 2) * 0.08;
      trail(eased);
    });
    if (!finished || revision !== this.visualRevision) return;
    crate.rotation.z = 0;
    this.setCratePosition(crateIndex, to);
  }

  private setDuckPosition(def: DuckDef, immediate = false): void {
    const duck = this.ducks.get(def.id);
    if (!duck) return;
    duck.model.position.set(def.x, def.y + this.crateElevation(def), def.z);
    duck.model.rotation.set(0, facingAngle[def.dir], 0);
    if (immediate) duck.key.rotation.z = duck.keyAngle;
    this.registerHitPosition(duck.model, def);
  }

  private async animateDuck(event: Extract<GameEvent, { type: 'duckMove' }>, signal: AbortSignal, reduced: boolean): Promise<void> {
    const duck = this.ducks.get(event.id);
    if (!duck) return;
    const revision = this.visualRevision;
    const { from, to, dir, turned } = event;
    const initialYaw = duck.model.rotation.y;
    const initialKey = duck.key.rotation.z;
    const fromY = from.y + this.crateElevation(from);
    const toY = to.y + this.crateElevation(to);
    const finished = await animateScene(reduced ? 0 : 230, signal, (t) => {
      if (revision !== this.visualRevision) return;
      const eased = smooth(t);
      duck.model.position.set(MathUtils.lerp(from.x, to.x, eased),
        MathUtils.lerp(fromY, toY, eased) + 0.095 * Math.sin(t * Math.PI), MathUtils.lerp(from.z, to.z, eased));
      duck.model.rotation.y = initialYaw + (turned ? eased * Math.PI : 0);
      duck.model.rotation.z = Math.sin(t * Math.PI * 2) * 0.12;
      duck.key.rotation.z = initialKey - eased * Math.PI;
    });
    if (finished && revision === this.visualRevision) this.setDuckPosition({ ...to, id: event.id, dir });
  }

  playMagnetSparks(indices: readonly number[], reduced = this.reducedMotion): void {
    if (reduced) return;
    for (const [offset, index] of indices.entries()) {
      const from = this.crates[index]?.position;
      if (!from) continue;
      for (const other of indices.slice(offset + 1)) {
        const to = this.crates[other]?.position;
        if (!to || Math.abs(from.x - to.x) + Math.abs(from.z - to.z) !== 1 || Math.abs(from.y - to.y) > 0.30) continue;
        const origin = new Vector3().lerpVectors(from, to, 0.5);
        origin.y += 0.42;
        this.scatter(origin, 8, 0.46, 0.061, 1.45, this.magnetMaterials, this.starGeometry);
      }
    }
  }

  private async animateTurntable(event: Extract<GameEvent, { type: 'rotate' }>, signal: AbortSignal,
    reduced: boolean): Promise<void> {
    const table = this.turntables.get(event.turntableId);
    if (!table) return;
    const revision = this.visualRevision;
    const { pivot } = table.def;
    const carried = event.movedCrates.flatMap((movement) => {
      const model = this.crates[movement.crateIndex];
      return model ? [{ ...movement, model, yaw: model.rotation.y }] : [];
    });
    for (const arm of table.arms) arm.userData.pickable = false;
    const finished = await animateScene(reduced ? 0 : 420, signal, (t) => {
      if (revision !== this.visualRevision) return;
      const turn = smooth(t) * Math.PI / 2;
      table.rotor.rotation.y = -event.fromRotation * Math.PI / 2 - turn;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      for (const { model, from, yaw } of carried) {
        const x = from.x - pivot.x;
        const z = from.z - pivot.z;
        model.position.set(pivot.x + x * cos - z * sin, from.y, pivot.z + x * sin + z * cos);
        model.rotation.y = yaw - turn;
      }
    });
    if (!finished || revision !== this.visualRevision) return;
    this.setTurntableRotation(table, event.toRotation);
    for (const { crateIndex, to } of carried) this.setCratePosition(crateIndex, to);
  }

  private async animateCrumble(position: Position, signal: AbortSignal, reduced: boolean): Promise<void> {
    const key = positionKey(position);
    const tile = this.crumbleTiles.get(key);
    if (!tile) return;
    const revision = this.visualRevision;
    this.brokenCrumbles.add(key);
    this.recoveringCrumbles.delete(tile);
    if (this.occupiedCrumble === tile) this.occupiedCrumble = undefined;
    tile.userData.pickable = false;
    if (!reduced) this.scatter(new Vector3(position.x, position.y + 0.03, position.z), 9, 0.47, 0.075, 1.65,
      this.crumbs, this.crystal);
    const finished = await animateScene(reduced ? 0 : 430, signal, (t) => {
      if (revision !== this.visualRevision) return;
      const rattle = Math.max(0, 1 - t / 0.26) * Math.sin(t * 92);
      const fall = Math.max(0, (t - 0.17) / 0.83);
      tile.position.set(0.026 * rattle, -1.65 * fall ** 2, 0);
      tile.rotation.set(fall * 1.8, fall * 0.68, rattle * 0.085 + fall * 1.0);
      tile.scale.setScalar(Math.max(0.01, 1 - fall * fall));
    });
    if (finished && revision === this.visualRevision) tile.visible = false;
  }

  celebrate(reducedMotion: boolean): void {
    if (reducedMotion) return;
    const center = this.houseCenter.clone().add(new Vector3(0, 1, 0));
    this.balloonRise = 1;
    this.scatter(center, 27, 1.16, 0.065, 2.7, this.confettiMaterials);
  }

  update(dt: number, reducedMotion: boolean, camera?: PerspectiveCamera): void {
    this.reducedMotion = reducedMotion;
    if (!reducedMotion) this.elapsed += dt;
    this.updateEntrance(dt, reducedMotion);
    this.updateFeedback(dt, reducedMotion);
    this.updateMarkers(reducedMotion);
    this.updateMechanisms(dt, reducedMotion);
    this.updateScenery(dt, reducedMotion, camera);
    this.updateToys(dt, reducedMotion);
    this.updateParticles(dt, reducedMotion, camera);
    this.motes.update(this.elapsed, reducedMotion);
  }

  private updateFeedback(dt: number, reducedMotion: boolean): void {
    for (const bridge of this.bridges) this.updateBridge(bridge, dt, reducedMotion);
    for (const geyser of this.geysers.values()) this.updateGeyser(geyser, dt, reducedMotion);
    for (const button of this.buttons) {
      const target = Number(button.active);
      button.elapsed = reducedMotion ? 1 : button.elapsed + dt;
      const t = Math.min(1, button.elapsed / (button.active ? 0.11 : 0.18));
      const remaining = 1 - t;
      const progress = button.active ? 1 - remaining ** 3 : 1 - remaining ** 2 * Math.cos(t * Math.PI * 2.8);
      button.value = MathUtils.lerp(button.from, target, progress);
      button.cap.position.y = button.restY - 0.075 * button.value;
      button.material.emissiveIntensity = (this.theme === 'twilight' ? 0.22 : 0) + 0.42 * Math.max(0, button.value);
    }
    for (const { model, baseY, phase, collected } of this.daisies) {
      const target = collected ? 0 : 1.32;
      const size = reducedMotion ? target : MathUtils.damp(model.scale.x, target, 24, dt);
      model.scale.setScalar(size);
      model.visible = size > 0.035;
      model.userData.pickable = !collected;
      model.position.y = baseY + 0.035 + (reducedMotion ? 0 : Math.sin(this.elapsed * 2.5 + phase) * 0.03);
      model.rotation.x = 0.24;
      model.rotation.z = reducedMotion ? 0 : Math.sin(this.elapsed * 2 + phase) * 0.11;
      model.rotation.y = phase + (reducedMotion ? 0 : this.elapsed * 0.7);
    }
    this.doorAmount = reducedMotion ? Number(this.doorOpen) : MathUtils.damp(this.doorAmount, Number(this.doorOpen), 12, dt);
    if (this.doorMaterial) this.doorMaterial.emissiveIntensity = (this.theme === 'twilight' ? 0.26 : 0) + 0.78 * this.doorAmount;
    this.doorShutter.visible = this.doorAmount < 0.97;
    this.doorShutter.scale.y = Math.max(0.01, 1 - this.doorAmount);
    this.doorShutter.position.y = 0.305 + 0.1915 * this.doorAmount;
  }

  private updateScenery(dt: number, reducedMotion: boolean, camera?: PerspectiveCamera): void {
    if (this.balloons) {
      this.balloonRise = reducedMotion ? 0 : Math.max(0, this.balloonRise - dt / 1.5);
      const stretch = reducedMotion ? 0 : Math.sin(this.elapsed * 1.75) * 0.018 + Math.sin(this.balloonRise * Math.PI) * 0.29;
      this.balloons.scale.y = 1 + stretch;
      this.balloons.position.y = -1.7 * stretch;
    }
    if (camera) this.frameClouds(camera);
    for (const { pivot, phase } of this.flags) {
      pivot.rotation.x = reducedMotion ? 0 : Math.sin(this.elapsed * 2.3 + phase) * 0.21;
      pivot.rotation.z = reducedMotion ? 0 : Math.sin(this.elapsed * 1.8 + phase) * 0.075;
    }
    for (const bubble of this.bubbles) {
      if (camera) bubble.model.quaternion.copy(camera.quaternion);
      bubble.popAge = Math.min(5, bubble.popAge + dt);
      bubble.model.visible = this.theme === 'mint' && bubble.popAge >= 5;
      if (bubble.model.visible && !reducedMotion) {
        const phase = this.elapsed * 0.095 + bubble.phase;
        const rise = (phase - Math.floor(phase) - 0.5) * 1.55;
        bubble.model.position.copy(bubble.origin);
        bubble.model.position.x += Math.sin(this.elapsed * 0.55 + bubble.phase * 9) * 0.33;
        bubble.model.position.y += rise;
      }
    }
    const age = (this.elapsed % 1.8) / 1.8;
    this.smoke.visible = !reducedMotion && this.elapsed >= 1.8;
    if (this.smoke.visible) {
      this.smoke.position.copy(this.smokeOrigin);
      this.smoke.position.x += age * 0.24;
      this.smoke.position.y += MathUtils.lerp(0.03, 0.78, age);
      this.smoke.scale.setScalar(MathUtils.lerp(0.045, 0.205, age));
      this.smokeMaterial.opacity = 0.62 * Math.min(age * 12, 1) * (1 - age) ** 1.25;
    }
    for (const { object, origin, scale, phase } of this.spoutDrops) {
      if (reducedMotion) {
        object.position.copy(origin);
        object.scale.copy(scale);
        continue;
      }
      const fall = (this.elapsed * 0.9 + phase) % 1;
      object.position.set(MathUtils.lerp(0.61, 0.75, fall), -0.65 - 0.73 * fall ** 1.6, origin.z);
      object.scale.copy(scale).multiplyScalar(Math.min(1, fall * 8, (1 - fall) * 5));
    }
  }

  private updateEntrance(dt: number, reduced: boolean): void {
    this.entranceAge += dt;
    for (let index = this.entrance.length - 1; index >= 0; index--) {
      const { group, y, delay } = this.entrance[index];
      const t = reduced ? 1 : MathUtils.clamp((this.entranceAge - delay) / entranceDuration, 0, 1);
      const remaining = t - 1;
      const progress = 1 + 2.25 * remaining ** 3 + 1.25 * remaining ** 2;
      group.position.y = y - 0.65 * (1 - progress);
      group.scale.setScalar(0.20 + 0.80 * progress);
      if (t === 1) this.entrance.splice(index, 1);
    }
  }

  private updateMarkers(reduced: boolean): void {
    const mark = this.hint.children[0];
    if (mark) {
      const pulse = reduced ? 0.6 : 0.5 + Math.sin(this.elapsed * 5.1) * 0.5;
      mark.scale.setScalar(0.93 + pulse * 0.13);
      this.hintMaterial.opacity = 0.54 + pulse * 0.39;
    }
    for (const { beads, from, to, rise } of this.circuitLinks) {
      const flow = reduced ? 0 : this.elapsed * 0.68;
      for (const [index, bead] of beads.entries()) {
        const t = (index / beads.length + flow) % 1;
        bead.position.copy(from).lerp(to, t);
        bead.position.y += launchHeight(t, rise);
        const envelope = Math.min(t * 10, (1 - t) * 10, 1);
        const glimmer = reduced ? 0.7 : 0.65 + Math.sin(t * 25 - this.elapsed * 8) * 0.35;
        bead.scale.setScalar(0.052 * (0.64 + 0.36 * glimmer) * envelope);
      }
    }
  }

  private updateMechanisms(dt: number, reduced: boolean): void {
    for (const [index, glint] of this.beltGlints.entries()) {
      glint.visible = !reduced;
      const t = (this.elapsed * 0.64 + index * 0.22) % 1;
      glint.position.z = MathUtils.lerp(-0.42, 0.42, t);
      glint.scale.x = 0.36 * Math.sin(t * Math.PI);
    }
    for (const bridge of this.illusions.values()) {
      if (!bridge.active) continue;
      const { a, b } = bridge.def;
      for (const [index, star] of bridge.stars.entries()) {
        const drift = reduced ? 0 : this.elapsed * 0.53;
        const t = ((index + 0.5) / bridge.stars.length + drift) % 1;
        const pulse = reduced ? 0.65 : 0.55 + 0.45 * Math.sin(this.elapsed * 5.5 - index * 0.75);
        star.position.set(MathUtils.lerp(a.x, b.x, t), MathUtils.lerp(a.y, b.y, t) + 0.13 + launchHeight(t, 0.32),
          MathUtils.lerp(a.z, b.z, t));
        star.scale.setScalar((0.06 + pulse * 0.065) * Math.min(1, t * 14, (1 - t) * 14));
        star.rotation.y = reduced ? 0.5 : this.elapsed * 1.75 + index * 0.55;
      }
      for (const ring of bridge.rings) ring.scale.setScalar(reduced ? 0.34 : 0.32 + Math.sin(this.elapsed * 4) * 0.044);
    }
    for (const spring of this.springs.values()) {
      spring.age = reduced ? 1 : Math.min(1, spring.age + dt);
      const press = spring.age <= 0.07 ? Math.sin(spring.age / 0.07 * Math.PI / 2) * -0.08 : 0;
      const release = spring.age > 0.07 && spring.age < 0.33
        ? -0.08 * Math.cos((spring.age - 0.07) * 24) * Math.exp(-(spring.age - 0.07) * 12) : 0;
      spring.pad.position.y = spring.restY + press + release;
    }
    for (const [tile, age] of this.recoveringCrumbles) {
      const next = reduced ? 1 : Math.min(1, (age + dt) / 0.26);
      if (next === 1) this.recoveringCrumbles.delete(tile);
      else this.recoveringCrumbles.set(tile, age + dt);
      const remaining = next - 1;
      const progress = 1 + 2.25 * remaining ** 3 + 1.25 * remaining ** 2;
      tile.position.y = -0.43 * (1 - progress);
      tile.scale.setScalar(0.36 + 0.64 * progress);
    }
    if (this.occupiedCrumble) {
      this.occupiedCrumble.rotation.z = reduced ? 0 : Math.sin(this.elapsed * 52) * 0.017;
    }
    for (let index = this.shockwaves.length - 1; index >= 0; index--) {
      const wave = this.shockwaves[index];
      wave.age += dt;
      const t = wave.age / 0.47;
      if (reduced || t >= 1) {
        wave.mesh.removeFromParent();
        wave.material.dispose();
        this.shockwaves.splice(index, 1);
      } else {
        wave.mesh.scale.setScalar(0.28 + smooth(t) * 0.87);
        wave.material.opacity = 0.8 * (1 - t);
      }
    }
  }

  private updateToys(dt: number, reduced: boolean): void {
    for (const toy of this.toyTargets.values()) {
      const { hit, model, origin, age } = toy;
      if (age >= 1) continue;
      const t = reduced ? 1 : Math.min(1, age + dt / (hit.kind === 'sticker' ? 0.61 : 0.55));
      toy.age = t;
      if (hit.kind === 'tree') {
        const shake = (1 - t) ** 2 * Math.sin(t * Math.PI * 5);
        model.rotation.z = 0.26 * shake;
        model.rotation.x = 0.11 * shake;
      } else if (hit.kind === 'sticker') {
        model.position.copy(origin);
        model.position.y += smooth(t) * 0.85;
        model.rotation.z = smooth(t) * Math.PI * 1.3;
        model.scale.setScalar(Math.max(0.01, 1 + Math.sin(t * Math.PI) * 0.22 - t ** 3));
        model.visible = t < 1;
      }
    }
  }

  private clearTransientEffects(): void {
    this.updateParticles(0, true);
    for (const wave of this.shockwaves) {
      wave.mesh.removeFromParent();
      wave.material.dispose();
    }
    this.shockwaves.length = 0;
    for (const spring of this.springs.values()) {
      spring.age = 1;
      spring.pad.position.y = spring.restY;
    }
    this.balloonRise = 0;
    for (const geyser of this.geysers.values()) geyser.burst = 1;
    this.updateToys(0, true);
    this.recoveringCrumbles.clear();
  }

  dispose(): void {
    this.visualRevision++;
    this.clearTransientEffects();
    this.motes.dispose();
    this.root.removeFromParent();
    this.root.clear();
    for (const geometry of this.geometry) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }

  private entranceGroup(position: Position, parent = this.ground, origin = position): Group {
    const group = new Group();
    group.position.set(position.x, position.y, position.z);
    parent.add(group);
    this.entrance.push({ group, origin, y: position.y, delay: 0 });
    return group;
  }

  private registerToy(model: Group, hit: EasterEgg): ToyTarget {
    const toy = { model, hit, age: 1, origin: model.position.clone() };
    this.toyTargets.set(model, toy);
    this.easterEggTargets.push(model);
    return toy;
  }

  private addGeyser(def: GeyserDef): void {
    const geyser = this.place('geyser_pad', this.entranceGroup(def));
    const base = geyser.getObjectByName('Base');
    const jet = geyser.getObjectByName('Jet');
    const platform = geyser.getObjectByName('Platform');
    if (!base || !jet || !platform) throw new Error('Geyser GLB is missing Base, Jet, or Platform');
    const top = { ...def, y: def.targetY };
    const tile = this.level.tiles.find((candidate) => positionKey(candidate) === positionKey(top));
    if (tile?.kind === 'conveyor') this.addBeltGlint(this.place('conveyor_tile', platform), tile.dir);
    const foam = Array.from({ length: 7 }, () => {
      const droplet = new Mesh(this.sphere, this.foamMaterial);
      geyser.add(droplet);
      return droplet;
    });
    this.geysers.set(positionKey(def), { def, jet, platform, foam, active: false, amount: 0, burst: 1 });
    this.registerTile(base, def);
    this.registerTile(platform, top);
  }

  private updateGeyser(geyser: GeyserVisual, dt: number, reduced: boolean): void {
    const { def, jet, platform, active, foam } = geyser;
    geyser.amount = reduced ? Number(active) : MathUtils.damp(geyser.amount, Number(active), 13, dt);
    geyser.burst = reduced ? 1 : Math.min(1, geyser.burst + dt / 0.54);
    const height = def.targetY - def.y;
    const amount = geyser.amount;
    const float = reduced || !active ? 0 : Math.sin(this.elapsed * 5) * 0.014 * amount;
    const bounce = active ? Math.sin(amount * Math.PI) * 0.35 : 0;
    platform.position.y = MathUtils.lerp(0.14, height, amount + bounce) + float;
    const burst = Math.sin(geyser.burst * Math.PI);
    const ripple = reduced ? 0 : Math.sin(this.elapsed * 8) * 0.032;
    const spread = 1 + burst * 0.21 + ripple;
    jet.visible = amount > 0.035;
    jet.scale.set(spread, Math.max(0.01, (amount + bounce) * height + float), spread);
    jet.rotation.y = reduced ? 0 : this.elapsed * 1.8;
    for (const [index, droplet] of foam.entries()) {
      droplet.visible = !reduced && amount > 0.035;
      const phase = (this.elapsed * (0.95 + burst) + index / foam.length) % 1;
      const angle = index * 2.39996 + this.elapsed * 1.7;
      const radius = 0.23 + 0.14 * phase;
      droplet.position.set(Math.cos(angle) * radius, 0.13 + phase * (height - 0.06) * amount, Math.sin(angle) * radius);
      droplet.scale.setScalar(0.038 * Math.sin(phase * Math.PI) * amount);
    }
    const position = { ...def, y: active ? def.targetY : def.y };
    if (platform.userData.position.y !== position.y) this.registerHitPosition(platform, position);
  }

  private addBeltGlint(model: Group, dir: Cardinal): void {
    model.rotation.y = facingAngle[dir];
    const glint = new Mesh(this.sphere, this.beltGlintMaterial);
    glint.position.y = 0.008;
    glint.scale.set(0.36, 0.003, 0.027);
    model.add(glint);
    this.beltGlints.push(glint);
  }

  private addIllusionBridge(def: IllusionBridgeDef): void {
    const group = new Group();
    group.visible = false;
    this.extras.add(group);
    const toPoint = (point: Position) => new Vector3(point.x, point.y + 0.08, point.z);
    const a = toPoint(def.a);
    const b = toPoint(def.b);
    const perpendicular = new Vector3(b.z - a.z, 0, a.x - b.x).normalize();
    for (const offset of [-0.13, 0, 0.13]) {
      const from = a.clone().addScaledVector(perpendicular, offset);
      const to = b.clone().addScaledVector(perpendicular, offset);
      const crest = from.clone().lerp(to, 0.5);
      crest.y += 0.65;
      const curve = new QuadraticBezierCurve3(from, crest, to);
      group.add(new Mesh(this.ownGeometry(new TubeGeometry(curve, 24, offset ? 0.014 : 0.023, 6)), this.bridgeGlow));
    }
    const edgeDirection = b.clone().sub(a).setY(0).normalize();
    for (const [index, point] of [a, b].entries()) {
      for (const offset of [-0.12, 0, 0.12]) {
        const fleck = new Mesh(this.starGeometry, this.endpointGlow);
        fleck.position.copy(point).addScaledVector(edgeDirection, index ? -0.37 : 0.37)
          .addScaledVector(perpendicular, offset);
        fleck.rotation.x = -Math.PI / 2;
        fleck.scale.setScalar(offset ? 0.031 : 0.046);
        this.extras.add(fleck);
      }
    }
    const rings = [a, b].map((point) => {
      const ring = new Mesh(this.ringGeometry, this.bridgeGlow);
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(point);
      group.add(ring);
      return ring;
    });
    const stars = Array.from({ length: Math.max(4, Math.ceil(a.distanceTo(b) * 4)) }, () => {
      const star = new Mesh(this.starGeometry, this.starMaterial);
      group.add(star);
      return star;
    });
    this.illusions.set(def.id, { def, group, stars, rings, active: false });
  }

  private addTurntable(def: TurntableDef, root: Group, cap: Group, rotation: Rotation): void {
    const rotor = new Group();
    root.add(rotor);
    rotor.add(cap);
    const geometry = this.ownGeometry(new RoundedBoxGeometry(0.14, 0.14, 0.31, 4, 0.052));
    const material = this.ownMaterial(new MeshPhysicalMaterial({ color: '#FAF6EC', roughness: 0.31, clearcoat: 0.22 }));
    const arms = def.arms.map(([dx, dz]) => {
      const arm = this.place('bridge_plank', rotor, dx, 0, dz);
      arm.rotation.y = Math.atan2(dx, dz);
      for (const side of [-1, 1]) {
        const clasp = new Mesh(geometry, material);
        clasp.position.set(side * 0.40, -0.125, -0.24);
        clasp.castShadow = clasp.receiveShadow = true;
        arm.add(clasp);
      }
      return arm;
    });
    const table = { def, rotor, arms };
    this.turntables.set(def.id, table);
    this.setTurntableRotation(table, rotation);
  }

  private setTurntableRotation(table: TurntableVisual, rotation: Rotation): void {
    // Three's positive Y rotation turns Z toward X, the reverse of the grid's clockwise turn.
    table.rotor.rotation.y = -rotation * Math.PI / 2;
    const positions = turntableArmPositions(table.def, rotation);
    for (const [index, arm] of table.arms.entries()) {
      this.registerHitPosition(arm, positions[index]);
      arm.userData.pickable = true;
    }
  }

  private addSpoutDrops(model: Group): void {
    let phase = 0;
    model.traverse((object) => {
      if (!/drop/i.test(object.name)) return;
      this.spoutDrops.push({ object, origin: object.position.clone(), scale: object.scale.clone(), phase });
      phase += 0.48;
    });
  }

  private addNightLight(model: Group, match: RegExp, glow: string, intensity: number, tint?: string): void {
    const recipe = `${glow}/${intensity}/${tint ?? ''}`;
    model.traverse((node) => {
      if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial) || !match.test(node.name)) return;
      const source = node.material;
      const variants = this.nightMaterials.get(source) ?? new Map<string, MeshStandardMaterial>();
      let material = variants.get(recipe);
      if (!material) {
        material = this.ownMaterial(source.clone());
        material.emissive.set(glow);
        material.emissiveIntensity = 0;
        if (tint) material.color.set(tint);
        this.nightLights.push({ material, intensity });
        variants.set(recipe, material);
        this.nightMaterials.set(source, variants);
      }
      node.material = material;
    });
  }

  private springWave(position: Position): void {
    const material = new MeshBasicMaterial({
      color: '#FFCF70', side: DoubleSide, depthWrite: false, transparent: true, opacity: 0.8, toneMapped: false,
    });
    const wave = new Mesh(this.ringGeometry, material);
    wave.rotation.x = -Math.PI / 2;
    wave.position.set(position.x, position.y + 0.32, position.z);
    wave.scale.setScalar(0.28);
    this.extras.add(wave);
    this.shockwaves.push({ mesh: wave, material, age: 0 });
  }

  private slideTrail(position: Position): void {
    this.scatter(new Vector3(position.x, position.y + 0.08, position.z), 3, 0.34, 0.044, 0.59,
      this.iceSparkles, this.crystal);
  }

  private isPipe(position: Position): boolean {
    return this.level.pipes.some((pipe) => positionKey(pipe) === positionKey(position));
  }

  private place(name: AssetName, parent: Object3D, x = 0, y = 0, z = 0): Group {
    const model = this.assets.clone(name);
    model.position.set(x, y, z);
    parent.add(model);
    return model;
  }

  private ownGeometry<T extends BufferGeometry>(geometry: T): T {
    this.geometry.add(geometry);
    return geometry;
  }

  private ownMaterial<T extends Material>(material: T): T {
    this.materials.add(material);
    return material;
  }

  private registerTile(model: Object3D, position: Position, descendants = true): void {
    if (descendants) this.registerHitPosition(model, position);
    else model.userData.position = { x: position.x, y: position.y, z: position.z };
    this.tileTargets.push(model);
  }

  private registerHitPosition(model: Object3D, { x, y, z }: Position): void {
    const position = { x, y, z };
    model.traverse((node) => { node.userData.position = position; });
  }

  private updateBridge(bridge: BridgeVisual, dt: number, immediate: boolean): void {
    bridge.elapsed = immediate ? 1 : bridge.elapsed + dt;
    const travel = bridge.active ? 0.28 : 0.19;
    bridge.model.visible = bridge.active || bridge.elapsed < travel + 0.09;
    for (const [index, { mesh, restY }] of bridge.planks.entries()) {
      const delay = (bridge.active ? index : bridge.planks.length - 1 - index) * 0.045;
      const t = MathUtils.clamp((bridge.elapsed - delay) / travel, 0, 1);
      const released = t - 1;
      const open = bridge.active ? 1 + 2.2 * released ** 3 + 1.2 * released ** 2 : 1 - t * t;
      mesh.scale.setScalar(Math.max(0.01, open));
      mesh.position.y = restY + 0.35 * (open - 1);
      mesh.rotation.x = -0.7 * (1 - open);
    }
    const t = MathUtils.clamp(bridge.elapsed / travel, 0, 1);
    const beamScale = bridge.active ? t : 1 - t;
    for (const bearer of bridge.bearers) bearer.scale.setScalar(Math.max(0.01, beamScale));
  }

  private addBunting(def: BuntingDef, index: number): void {
    const from = new Vector3(...def.from);
    const to = new Vector3(...def.to);
    const points = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      const point = from.clone().lerp(to, t);
      point.y -= def.sag * 4 * t * (1 - t);
      return point;
    });
    const curve = new CatmullRomCurve3(points);
    const cord = new Mesh(this.ownGeometry(new TubeGeometry(curve, 32, 0.012, 6)),
      this.ownMaterial(new MeshStandardMaterial({ color: '#A6A299', roughness: 0.48 })));
    this.extras.add(cord);
    const flag = new Shape();
    flag.moveTo(-0.129, -0.014);
    flag.quadraticCurveTo(-0.139, 0, -0.114, 0);
    flag.lineTo(0.114, 0);
    flag.quadraticCurveTo(0.139, 0, 0.129, -0.014);
    flag.lineTo(0.014, -0.197);
    flag.quadraticCurveTo(0, -0.22, -0.014, -0.197);
    flag.closePath();
    const geometry = this.ownGeometry(new ExtrudeGeometry(flag, {
      depth: 0.014, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3, curveSegments: 6,
    }));
    const materials = flagColors.map((color) => this.ownMaterial(new MeshPhysicalMaterial({
      color, roughness: 0.38, clearcoat: 0.07,
    })));
    const count = Math.max(1, Math.floor(curve.getLength() / 0.44));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const tangent = curve.getTangentAt(t);
      const anchor = new Group();
      anchor.position.copy(curve.getPointAt(t));
      anchor.rotation.y = Math.atan2(-tangent.z, tangent.x);
      const pivot = new Group();
      const pennant = new Mesh(geometry, materials[(i + index) % materials.length]);
      pennant.position.z = -0.007;
      pivot.add(pennant);
      anchor.add(pivot);
      this.extras.add(anchor);
      this.flags.push({ pivot, phase: i * 0.91 + index });
    }
  }

  private addScenery(): void {
    const center = this.bounds.getCenter(this.sceneCenter);
    const size = this.bounds.getSize(new Vector3());
    const farIslands: [number, number, number, number][] = [
      [-7.4, 0.55, -4.2, 0.58], [-2.6, -3.5, 1.8, 0.52], [4.6, -3.2, -1.6, 0.54],
    ];
    const islandWidth = Math.max(0.84, size.x / 6.5);
    for (const [index, [x, y, z, scale]] of farIslands.entries()) {
      const island = new Group();
      island.position.set(center.x + x * islandWidth, center.y + y, center.z + z);
      island.scale.setScalar(scale);
      island.rotation.y = index === 2 ? -0.28 : 0.2;
      this.place('soil_studs', island);
      this.place('grass_cap', island);
      this.place('soil_plain', island, 1, -0.3, 0);
      this.place('grass_cap', island, 1, -0.3, 0);
      this.place('pipe_green', island);
      if (index !== 0) this.place('bridge_plank', island, 2, -0.3, 0).rotation.y = Math.PI / 2;
      island.traverse((node) => { node.castShadow = false; });
      this.extras.add(island);
    }
    const cloudMaterial = this.ownMaterial(new MeshStandardMaterial({ color: '#FAF7EE', roughness: 0.42 }));
    for (const [viewX, viewY, size] of [[0.55, 0.73, 1.04], [0.79, 0.60, 0.73]]) {
      const cloud = new Group();
      cloud.visible = false;
      cloud.scale.setScalar(size);
      for (const [ox, oy, oz, sx, sy, sz] of [
        [-0.52, 0, 0, 0.56, 0.31, 0.32], [0.02, 0.18, -0.04, 0.58, 0.53, 0.4],
        [0.57, -0.02, 0.01, 0.48, 0.29, 0.32], [0.03, -0.11, 0.18, 0.66, 0.29, 0.34],
      ]) {
        const puff = new Mesh(this.sphere, cloudMaterial);
        puff.position.set(ox, oy, oz);
        puff.scale.set(sx, sy, sz);
        cloud.add(puff);
      }
      this.extras.add(cloud);
      this.clouds.push({ model: cloud, size, viewX, viewY });
      this.registerToy(cloud, { kind: 'cloud' });
    }

    const soap = this.ownMaterial(new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        centerColor: { value: new Color('#5B9682') },
        whiteColor: { value: new Color('#FFFFFF') },
        cyanColor: { value: new Color('#DDF8FF') },
        pinkColor: { value: new Color('#FFE6F2') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalView;
        void main() {
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 centerColor;
        uniform vec3 whiteColor;
        uniform vec3 cyanColor;
        uniform vec3 pinkColor;
        varying vec3 vNormalView;
        void main() {
          vec3 normalView = normalize(vNormalView);
          float fresnel = pow(1.0 - abs(dot(normalView, vec3(0.0, 0.0, 1.0))), 2.2);
          float hue = 0.5 + 0.5 * sin(dot(normalView.xy, vec2(4.5, 2.8)));
          float sheen = 0.45 + 0.35 * cos(dot(normalView.xy, vec2(3.0, -4.0)));
          vec3 rimColor = mix(whiteColor, mix(cyanColor, pinkColor, hue), sheen) * 2.8;
          gl_FragColor = vec4(mix(centerColor, rimColor, fresnel), mix(0.08, 0.62, fresnel));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }));
    // Use a linear highlight above display white so the AgX pass preserves the glints.
    const glint = this.ownMaterial(new MeshBasicMaterial({ color: new Color('#FFFFFF').multiplyScalar(4), toneMapped: false }));
    const placements = [[-0.67, 2.5, 0.45], [-0.77, 0.3, 1.3], [-0.54, -1.45, 2.2],
      [0.54, 2.3, 0.42], [0.72, 0.6, 1.1], [0.59, -1.1, 2.3], [0.27, -2.7, 3]];
    const radii = [0.28, 0.19, 0.34, 0.14, 0.36, 0.17, 0.24];
    for (const [index, [x, y, z]] of placements.entries()) {
      const origin = new Vector3(center.x + x * size.x, center.y + y, center.z + z);
      const model = new Group();
      const radius = radii[index];
      model.position.copy(origin);
      model.scale.setScalar(radius);
      model.add(new Mesh(this.sphere, soap));
      const mainGlint = new Mesh(this.sphere, glint);
      mainGlint.position.set(-0.36, 0.44, 0.82);
      mainGlint.scale.set(0.16, 0.11, 0.05);
      const smallGlint = new Mesh(this.sphere, glint);
      smallGlint.position.set(0.32, -0.38, 0.86);
      smallGlint.scale.setScalar(0.065);
      model.add(mainGlint, smallGlint);
      const bubble = { model, origin, phase: index * 0.227, radius, popAge: 5 };
      model.userData.bubble = bubble;
      this.bubbles.push(bubble);
      this.bubbleTargets.push(model);
      this.extras.add(model);
    }
  }

  private frameClouds(camera: PerspectiveCamera): void {
    const depth = camera.position.distanceTo(this.sceneCenter) + 7;
    const height = depth * Math.tan(MathUtils.degToRad(camera.fov) / 2);
    const width = height * camera.aspect;
    const hudOffset = camera.aspect < 1 ? 0.15 : 0.04;
    for (const { model, size, viewX, viewY } of this.clouds) {
      model.visible = true;
      model.position.set(viewX * width, (viewY - hudOffset) * height, -depth).applyMatrix4(camera.matrixWorld);
      model.quaternion.copy(camera.quaternion);
      const age = this.toyTargets.get(model)?.age ?? 1;
      const shake = this.reducedMotion ? 0 : (1 - age) * Math.sin(age * Math.PI * 6);
      model.rotateZ(shake * 0.11);
      model.scale.setScalar(size * MathUtils.clamp(width / 6, 0.55, 1) * (1 + shake * 0.08));
    }
  }

  private scatter(origin: Vector3, count: number, lifespan: number, size: number, speed: number,
    colors: Material[] = [this.drops], geometry: BufferGeometry = this.sphere, motion: 'burst' | 'rise' | 'rain' = 'burst'): void {
    const rising = motion === 'rise';
    for (let index = 0; index < count; index++) {
      const angle = index * 2.39996;
      const elevation = 1 - 2 * (index + 0.5) / count;
      const flat = Math.sqrt(1 - elevation * elevation);
      const velocity = new Vector3(Math.cos(angle) * flat, elevation + 0.35, Math.sin(angle) * flat).multiplyScalar(speed);
      if (rising) velocity.set(velocity.x * 0.5, 0.52 + index * 0.17, velocity.z * 0.5);
      else if (motion === 'rain') velocity.y = -0.52 - (index % 4) * 0.28;
      const mesh = new Mesh(geometry, colors[index % colors.length]);
      mesh.position.copy(origin);
      if (geometry !== this.sphere) mesh.rotation.set(angle, angle * 0.54, 0);
      mesh.scale.setScalar(size);
      this.extras.add(mesh);
      this.particles.push({ mesh, origin: origin.clone(), velocity, age: 0, duration: lifespan, size, rising });
    }
  }

  private updateParticles(dt: number, reducedMotion: boolean, camera?: PerspectiveCamera): void {
    for (let index = this.particles.length - 1; index >= 0; index--) {
      const particle = this.particles[index];
      particle.age += dt;
      if (reducedMotion || particle.age >= particle.duration) {
        particle.mesh.removeFromParent();
        this.particles.splice(index, 1);
      } else {
        particle.mesh.position.copy(particle.origin).addScaledVector(particle.velocity, particle.age);
        if (particle.rising) {
          if (camera) particle.mesh.quaternion.copy(camera.quaternion);
        } else {
          particle.mesh.position.y -= 0.95 * particle.age ** 2;
        }
        particle.mesh.scale.setScalar(particle.size * (1 - particle.age / particle.duration));
      }
    }
  }
}

function makeStar(): ExtrudeGeometry {
  const shape = new Shape();
  for (let index = 0; index < 10; index++) {
    const angle = Math.PI / 2 + index * Math.PI / 5;
    const radius = index % 2 ? 0.48 : 1;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (index === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 0.14, bevelSize: 0.05, bevelThickness: 0.04, bevelSegments: 2 });
}

function makeHeart(): ExtrudeGeometry {
  const shape = new Shape();
  shape.moveTo(0, -0.94);
  shape.bezierCurveTo(-0.29, -0.58, -1, -0.12, -1, 0.39);
  shape.bezierCurveTo(-1, 0.92, -0.35, 1.05, 0, 0.52);
  shape.bezierCurveTo(0.35, 1.05, 1, 0.92, 1, 0.39);
  shape.bezierCurveTo(1, -0.12, 0.29, -0.58, 0, -0.94);
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 0.16, bevelSize: 0.06, bevelThickness: 0.05, bevelSegments: 2 });
}

function roundedSquare<T extends Path>(path: T, size: number, radius: number): T {
  const half = size / 2;
  path.moveTo(-half + radius, -half);
  path.lineTo(half - radius, -half);
  path.quadraticCurveTo(half, -half, half, -half + radius);
  path.lineTo(half, half - radius);
  path.quadraticCurveTo(half, half, half - radius, half);
  path.lineTo(-half + radius, half);
  path.quadraticCurveTo(-half, half, -half, half - radius);
  path.lineTo(-half, -half + radius);
  path.quadraticCurveTo(-half, -half, -half + radius, -half);
  path.closePath();
  return path;
}

function makeOutline(size: number, radius: number, stroke: number): ShapeGeometry {
  const shape = roundedSquare(new Shape(), size, radius);
  shape.holes.push(roundedSquare(new Path(), size - 2 * stroke, radius - stroke));
  return new ShapeGeometry(shape, 10);
}
