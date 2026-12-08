import {
  MathUtils, PerspectiveCamera, Raycaster, Spherical, Vector2, Vector3,
  type Box3, type Intersection, type Object3D,
} from 'three';
import type { Cardinal, Position } from '../core/types';

const defaultAzimuth = 0.44;
const defaultPolar = 1.05;
const minimumPolar = 0.72;
const maximumPolar = 1.24;
const cardinalVectors: Record<Cardinal, [number, number]> = {
  N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0],
};

export class CameraRig {
  readonly camera: PerspectiveCamera;
  private readonly desired = new Spherical(19, defaultPolar, defaultAzimuth);
  private readonly orbit = this.desired.clone();
  private readonly center = new Vector3();
  private readonly desiredTarget = new Vector3();
  private readonly target = new Vector3();
  private readonly offset = new Vector3();
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private bounds?: Box3;
  private fitDistance = 19;
  private zoomFactor = 1;

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(24, aspect, 0.5, 120);
    this.apply();
  }

  frame(bounds: Box3, immediate = true): void {
    this.bounds = bounds.clone();
    bounds.getCenter(this.center);
    this.center.y -= 0.22;
    this.reset(immediate);
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.fitDistance = this.calculateDistance();
    this.desired.radius = this.fitDistance * this.zoomFactor;
    this.orbit.radius = this.desired.radius;
    this.apply();
  }

  reset(immediate = false): void {
    this.fitDistance = this.calculateDistance();
    this.zoomFactor = 1;
    const turn = MathUtils.euclideanModulo(defaultAzimuth - this.orbit.theta + Math.PI, 2 * Math.PI) - Math.PI;
    this.desired.set(this.fitDistance, defaultPolar, this.orbit.theta + turn);
    this.follow();
    if (immediate) this.update(0, true);
  }

  follow(position?: Position, immediate = false): void {
    this.desiredTarget.copy(this.center);
    if (position) {
      this.offset.set(position.x, position.y, position.z).sub(this.center).multiplyScalar(0.19);
      this.desiredTarget.add(this.offset.clampLength(0, 0.75));
    }
    if (immediate) {
      this.target.copy(this.desiredTarget);
      this.apply();
    }
  }

  get azimuthDegrees(): number {
    return MathUtils.radToDeg(this.orbit.theta);
  }

  alignTo(azimuthDegrees: number, immediate = false): void {
    const delta = MathUtils.degToRad(azimuthDegrees) - this.orbit.theta;
    this.desired.theta = this.orbit.theta + MathUtils.euclideanModulo(delta + Math.PI, 2 * Math.PI) - Math.PI;
    if (immediate) this.update(0, true);
  }

  rotate(steps: number): void {
    this.desired.theta += steps * Math.PI / 4;
  }

  drag(dx: number, dy: number): void {
    this.desired.theta -= dx * 0.006;
    this.desired.phi = MathUtils.clamp(this.desired.phi - dy * 0.006, minimumPolar, maximumPolar);
  }

  zoom(deltaY: number): void {
    this.zoomFactor = MathUtils.clamp(this.zoomFactor * Math.exp(deltaY * 0.0012), 0.55, 1.75);
    this.desired.radius = this.fitDistance * this.zoomFactor;
  }

  update(deltaSeconds: number, reducedMotion: boolean): void {
    const blend = reducedMotion ? 1 : 1 - Math.exp(-13 * deltaSeconds);
    this.orbit.radius = MathUtils.lerp(this.orbit.radius, this.desired.radius, blend);
    this.orbit.phi = MathUtils.lerp(this.orbit.phi, this.desired.phi, blend);
    this.orbit.theta = MathUtils.lerp(this.orbit.theta, this.desired.theta, blend);
    this.target.lerp(this.desiredTarget, blend);
    this.apply();
  }

  screenDirection(direction: Cardinal): Cardinal {
    const [screenX, screenZ] = cardinalVectors[direction];
    const angle = this.orbit.theta;
    const x = screenX * Math.cos(angle) + screenZ * Math.sin(angle);
    const z = screenZ * Math.cos(angle) - screenX * Math.sin(angle);
    if (Math.abs(x) > Math.abs(z)) return x > 0 ? 'E' : 'W';
    return z > 0 ? 'S' : 'N';
  }

  pick(clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
    targets: readonly Object3D[]): Intersection | undefined {
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects([...targets], true).find(({ object }) => {
      for (let node: Object3D | null = object; node; node = node.parent) {
        if (!node.visible || node.userData.pickable === false) return false;
      }
      return true;
    });
    return hit;
  }

  private apply(): void {
    this.camera.position.setFromSpherical(this.orbit).add(this.target);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  private calculateDistance(): number {
    if (!this.bounds || this.bounds.isEmpty()) return 19;
    const outward = new Vector3().setFromSphericalCoords(1, defaultPolar, defaultAzimuth);
    const right = new Vector3(0, 1, 0).cross(outward).normalize();
    const up = new Vector3().crossVectors(outward, right);
    const vertical = Math.tan(MathUtils.degToRad(this.camera.fov) / 2) * 1.12;
    const horizontal = vertical * this.camera.aspect;
    const point = new Vector3();
    const { min, max } = this.bounds;
    let distance = 10.8;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) {
          point.set(x, y, z).sub(this.center);
          const extent = Math.max(Math.abs(point.dot(right)) / horizontal, Math.abs(point.dot(up)) / vertical);
          distance = Math.max(distance, extent + point.dot(outward));
        }
      }
    }
    return Math.min(distance, this.camera.far / 1.62);
  }
}
