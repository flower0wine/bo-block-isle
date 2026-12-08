import { type Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const assetNames = [
  'soil_plain', 'soil_studs', 'soil_recess', 'soil_hollow', 'soil_spout', 'bo_plaque',
  'grass_cap', 'piggy', 'house_goal', 'button_blue', 'button_amber', 'bridge_plank',
  'pipe_green', 'pipe_coral', 'ladder', 'crate_box', 'tree_cube', 'logs_prop',
  'grass_tuft', 'daisy',
  'spring_pad', 'crumble_tile', 'ice_tile', 'button_lilac', 'turntable_hub',
  'buddy_pig', 'duck_toy', 'geyser_pad', 'conveyor_tile', 'magnet_crate', 'sticker_star',
  'hat_straw', 'hat_crown', 'hat_bow',
] as const;
const authoredMaterials = new Set<AssetName>([
  'spring_pad', 'crumble_tile', 'ice_tile', 'button_lilac', 'turntable_hub',
  'piggy', 'buddy_pig', 'duck_toy', 'geyser_pad', 'conveyor_tile', 'magnet_crate', 'sticker_star',
  'hat_straw', 'hat_crown', 'hat_bow',
]);

export type AssetName = (typeof assetNames)[number];

export class AssetLoader {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<AssetName, Group>();
  private readonly pending = new Map<AssetName, Promise<void>>();

  preload(): Promise<void> {
    return Promise.all(assetNames.map((name) => this.load(name))).then(() => undefined);
  }

  clone(name: AssetName): Group {
    const asset = this.cache.get(name);
    if (!asset) throw new Error(`Model ${name} has not been loaded`);
    return asset.clone(true);
  }

  private load(name: AssetName): Promise<void> {
    if (this.cache.has(name)) return Promise.resolve();
    const pending = this.pending.get(name);
    if (pending) return pending;

    const request = this.loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`)
      .then(({ scene }) => {
        const processedMaterials = new Set<MeshStandardMaterial>();
        const hsl = { h: 0, s: 0, l: 0 };
        scene.traverse((node) => {
          if (!(node instanceof Mesh)) return;
          node.castShadow = true;
          node.receiveShadow = name !== 'daisy' && !(name === 'soil_spout' && /drop/i.test(node.name));
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (!(material instanceof MeshStandardMaterial) || processedMaterials.has(material)) continue;
            processedMaterials.add(material);
            material.color.getHSL(hsl);
            if (!authoredMaterials.has(name)) {
              if (hsl.s > 0.08) material.color.setHSL(hsl.h, Math.min(1, hsl.s * 1.18), hsl.l * 0.94);
              material.metalness = 0;
            }
            material.envMapIntensity = 0.55;
          }
        });
        this.cache.set(name, scene);
      })
      .finally(() => this.pending.delete(name));
    this.pending.set(name, request);
    return request;
  }
}
