import {
  HalfFloatType, Vector2, WebGLRenderTarget,
  type PerspectiveCamera, type Scene, type WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export class PostFX {
  enabled = true;
  private readonly composer: EffectComposer;
  private readonly ao: GTAOPass;
  private readonly blur: ShaderPass;
  private readonly output: OutputPass;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
  ) {
    const target = new WebGLRenderTarget(1, 1, { samples: 4, type: HalfFloatType });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));

    this.ao = new GTAOPass(scene, camera, 1, 1);
    this.ao.blendIntensity = 0.58;
    this.ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.3, thickness: 0.32, scale: 1.12 });
    this.composer.addPass(this.ao);

    this.blur = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, texelSize: { value: new Vector2(1, 1) } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 texelSize;
        varying vec2 vUv;
        void main() {
          vec4 center = texture2D(tDiffuse, vUv);
          float edge = min(vUv.y, 1.0 - vUv.y);
          float spread = 1.0 - smoothstep(0.0, 0.18, edge);
          if (spread <= 0.0) {
            gl_FragColor = center;
            return;
          }
          const float centerWeight = 0.22;
          const float innerWeight = 0.52;
          const float outerWeight = 1.0 - centerWeight - innerWeight;
          const int directions = 12;
          vec4 inner = vec4(0.0);
          vec4 outer = vec4(0.0);
          for (int i = 0; i < directions; i++) {
            float angle = float(i) * (6.28318530718 / float(directions));
            vec2 offset = vec2(cos(angle), sin(angle)) * texelSize * spread;
            inner += texture2D(tDiffuse, vUv + offset * 6.5);
            outer += texture2D(tDiffuse, vUv + offset * 14.5);
          }
          gl_FragColor = center * centerWeight + (inner * innerWeight + outer * outerWeight) / float(directions);
        }
      `,
    });
    this.composer.addPass(this.blur);
    this.output = new OutputPass();
    this.composer.addPass(this.output);
  }

  resize(width: number, height: number): void {
    const pixelRatio = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.blur.uniforms.texelSize.value.set(1 / (width * pixelRatio), 1 / (height * pixelRatio));
  }

  render(): void {
    if (this.enabled) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.ao.dispose();
    this.blur.dispose();
    this.output.dispose();
    this.composer.dispose();
  }
}
