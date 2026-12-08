import {
  AgXToneMapping, BackSide, Color, DataTexture, DataUtils, DirectionalLight, HalfFloatType,
  HemisphereLight, LinearFilter, LinearSRGBColorSpace, Matrix3, Mesh, MeshBasicMaterial,
  PCFShadowMap, PlaneGeometry, PMREMGenerator, RGBAFormat, Scene, ShaderMaterial,
  SphereGeometry, SRGBColorSpace, Vector3, type WebGLRenderer,
} from 'three';
import type { ThemeId } from '../core/types';

const themes = {
  mint: {
    background: ['#BCECD8', '#A6E1C8', '#91D4B8'],
    key: '#FFF8EE', keyIntensity: 2.85, keyPosition: [-6.2, 11.2, 7.8],
    sky: '#DCF9EC', ground: '#C87C3E', fill: 0.48, rim: '#EEFFF9',
  },
  peach: {
    background: ['#FFE6CF', '#FFC9A6', '#F5A39B'],
    key: '#FFE0B0', keyIntensity: 3.0, keyPosition: [-7.5, 9.2, 6.5],
    sky: '#FFF0DF', ground: '#B5644C', fill: 0.50, rim: '#FFF4E6',
  },
  twilight: {
    background: ['#B6C4FA', '#99A3EC', '#7E87D6'],
    key: '#E6EEFF', keyIntensity: 2.55, keyPosition: [-5.8, 11.0, 7.2],
    sky: '#C8D6FF', ground: '#6D5A9E', fill: 0.56, rim: '#D6E2FF',
  },
} as const;

export interface StudioEnvironment {
  applyTheme(theme: ThemeId): void;
  dispose(): void;
}

export function setupStudioEnvironment(renderer: WebGLRenderer, scene: Scene): StudioEnvironment {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  // In Three r187 the soft PCF implementation is exposed as PCFShadowMap.
  renderer.shadowMap.type = PCFShadowMap;

  const studio = new Scene();
  const dome = new Mesh(new SphereGeometry(25, 32, 16), new ShaderMaterial({
    side: BackSide,
    uniforms: {
      sky: { value: new Color('#E4F9F0') },
      ground: { value: new Color('#F3DEC4') },
    },
    vertexShader: /* glsl */ `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 sky;
      uniform vec3 ground;
      varying vec3 direction;
      void main() {
        float t = smoothstep(-0.35, 0.35, normalize(direction).y);
        gl_FragColor = vec4(mix(ground, sky, t), 1.0);
      }
    `,
  }));
  studio.add(dome);

  const panels = [
    softbox(8, 6, '#FFFBF2', 3, -6, 8, 6),
    softbox(6, 5, '#D4F6E8', 1.6, 7, 5, -7),
    softbox(10, 2, '#FFFFFF', 2.4, -4, 5, -9),
  ];
  studio.add(...panels);

  const generator = new PMREMGenerator(renderer);
  const environment = generator.fromScene(studio);
  generator.dispose();
  for (const mesh of [dome, ...panels]) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.30;

  const backgrounds = new Map<ThemeId, DataTexture>();
  const key = new DirectionalLight();
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -6.5;
  key.shadow.camera.right = 6.5;
  key.shadow.camera.top = 6.5;
  key.shadow.camera.bottom = -6.5;
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.radius = 5;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  const fill = new HemisphereLight();
  const bounce = new DirectionalLight('#FFDAB3', 0.20);
  bounce.position.set(4, -6, 5);
  const rim = new DirectionalLight('#EEFFF9', 0.52);
  rim.position.set(6, 7, -7);
  scene.add(key, fill, bounce, rim);

  const applyTheme = (theme: ThemeId) => {
    const recipe = themes[theme];
    let background = backgrounds.get(theme);
    if (!background) {
      background = studioBackdrop(recipe.background, renderer.toneMappingExposure);
      backgrounds.set(theme, background);
    }
    scene.background = background;
    key.color.set(recipe.key);
    key.intensity = recipe.keyIntensity;
    const [x, y, z] = recipe.keyPosition;
    key.position.set(x, y, z);
    fill.color.set(recipe.sky);
    fill.groundColor.set(recipe.ground);
    fill.intensity = recipe.fill;
    rim.color.set(recipe.rim);
  };
  applyTheme('mint');

  const dispose = () => {
    scene.remove(key, fill, bounce, rim);
    key.dispose();
    bounce.dispose();
    rim.dispose();
    scene.environment = null;
    scene.background = null;
    environment.dispose();
    for (const background of backgrounds.values()) background.dispose();
    backgrounds.clear();
  };
  return { applyTheme, dispose };
}

// Encode the display colors before AgX so both render paths reproduce the gradient.
function studioBackdrop(stops: readonly [string, string, string], exposure: number): DataTexture {
  const toRec2020 = new Matrix3().fromArray([
    1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187,
  ]).invert();
  const fromOutset = new Matrix3().fromArray([
    1.1271005818, -0.1413297635, -0.1413297635,
    -0.1106066431, 1.1578237022, -0.1106066431,
    -0.0164939387, -0.0164939387, 1.2519364066,
  ]).invert();
  const fromInset = new Matrix3().fromArray([
    0.8566271533, 0.1373189729, 0.1118982130,
    0.0951212405, 0.7612419906, 0.0767994186,
    0.0482516061, 0.1014390365, 0.8113023684,
  ]).multiply(new Matrix3().fromArray([
    0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956,
  ])).invert();

  const height = 512;
  const pixels = new Uint16Array(height * 4);
  // DataTexture rows start at the bottom. The control points are in display sRGB.
  const [top, middle, bottom] = stops.map((stop) => new Color(stop).convertLinearToSRGB());
  const color = new Color();
  const rgb = new Vector3();
  for (let row = 0; row < height; row++) {
    const t = row / (height - 1);
    if (t <= 0.45) color.copy(bottom).lerp(middle, t / 0.45);
    else color.copy(middle).lerp(top, (t - 0.45) / 0.55);
    color.convertSRGBToLinear();
    rgb.set(color.r, color.g, color.b).applyMatrix3(toRec2020);
    rgb.set(rgb.x ** (1 / 2.2), rgb.y ** (1 / 2.2), rgb.z ** (1 / 2.2)).applyMatrix3(fromOutset);
    rgb.set(invertAgXCurve(rgb.x), invertAgXCurve(rgb.y), invertAgXCurve(rgb.z)).applyMatrix3(fromInset);
    pixels[row * 4] = DataUtils.toHalfFloat(rgb.x / exposure);
    pixels[row * 4 + 1] = DataUtils.toHalfFloat(rgb.y / exposure);
    pixels[row * 4 + 2] = DataUtils.toHalfFloat(rgb.z / exposure);
    pixels[row * 4 + 3] = DataUtils.toHalfFloat(1);
  }
  const texture = new DataTexture(pixels, 1, height, RGBAFormat, HalfFloatType);
  texture.colorSpace = LinearSRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function invertAgXCurve(value: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 20; i++) {
    const x = (low + high) * 0.5;
    const result = (((((15.5 * x - 40.14) * x + 31.96) * x - 6.868) * x + 0.4298) * x + 0.1191) * x - 0.00232;
    if (result < value) low = x;
    else high = x;
  }
  return 2 ** (-12.47393 + 16.499999 * (low + high) * 0.5);
}

function softbox(width: number, height: number, color: string, intensity: number,
  x: number, y: number, z: number) {
  const panel = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({
    color: new Color(color).multiplyScalar(intensity), toneMapped: false,
  }));
  panel.position.set(x, y, z);
  panel.lookAt(0, 0, 0);
  return panel;
}
