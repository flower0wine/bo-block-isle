import { BufferGeometry, Color, Float32BufferAttribute, Points, ShaderMaterial, Vector3, type Box3 } from 'three';
import type { ThemeId } from '../core/types';

const count = 86;

export class StudioMotes {
  private readonly geometry = new BufferGeometry();
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      elapsed: { value: 0 },
      night: { value: 0 },
      color: { value: new Color('#FFE9A6') },
    },
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float elapsed;
      uniform float night;
      varying float brightness;
      varying float shape;
      void main() {
        float phase = seed * 6.283185;
        vec3 point = position;
        point.x += 0.25 * sin(elapsed * 0.32 + phase);
        point.y += 0.34 * sin(elapsed * 0.24 + phase * 2.0);
        point.z += 0.17 * cos(elapsed * 0.23 + phase);
        vec4 viewPoint = modelViewMatrix * vec4(point, 1.0);
        gl_Position = projectionMatrix * viewPoint;
        float pulse = sin(elapsed * mix(0.8, 1.55, night) + phase * 3.0);
        brightness = mix(0.20, 0.62, 0.5 + 0.5 * pulse);
        shape = step(0.76, seed) * night;
        float size = mix(5.3, 3.3 + shape * 3.7, night) * mix(0.64, 1.26, seed);
        gl_PointSize = max(1.5, size * clamp(17.0 / -viewPoint.z, 0.55, 1.65));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      varying float brightness;
      varying float shape;
      void main() {
        vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
        float glow = 1.0 - smoothstep(0.0, 1.0, length(p));
        float rays = pow(max(0.0, 1.0 - max(p.x, p.y)), 1.3)
          * pow(max(0.0, 1.0 - min(p.x, p.y)), 9.0);
        gl_FragColor = vec4(mix(color, vec3(1.0), glow * 0.42), brightness * mix(glow, rays, shape));
        #include <colorspace_fragment>
      }
    `,
  });
  readonly root = new Points(this.geometry, this.material);

  constructor() {
    this.root.visible = false;
    this.root.frustumCulled = false;
  }

  place(bounds: Box3): void {
    const center = bounds.getCenter(new Vector3());
    const spread = bounds.getSize(new Vector3());
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    let randomSeed = 46111;
    const random = () => {
      randomSeed = (Math.imul(1664525, randomSeed) + 1013904223) >>> 0;
      return randomSeed / 0x100000000;
    };
    for (let index = 0; index < count; index++) {
      positions[index * 3] = center.x + (random() - 0.5) * Math.max(13, spread.x * 2.35);
      positions[index * 3 + 1] = center.y + (random() - 0.44) * Math.max(7, spread.y * 2.35);
      positions[index * 3 + 2] = center.z + (random() - 0.5) * Math.max(10, spread.z * 2.3);
      seeds[index] = random();
    }
    this.geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    this.geometry.setAttribute('seed', new Float32BufferAttribute(seeds, 1));
  }

  setTheme(theme: ThemeId): void {
    const twilight = theme === 'twilight';
    this.root.visible = theme !== 'mint';
    this.material.uniforms.night.value = Number(twilight);
    this.material.uniforms.color.value.set(twilight ? '#F0E8FF' : '#FFE9A6');
  }

  update(elapsed: number, reduced: boolean): void {
    this.material.uniforms.elapsed.value = reduced ? 0 : elapsed;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
