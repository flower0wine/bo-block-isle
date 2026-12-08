import { Vector3 } from 'three';
import type { Position } from '../core/types';

export const smooth = (t: number) => t * t * (3 - 2 * t);
export const launchHeight = (t: number, height: number) => 4 * height * t * (1 - t);

export function slideTrack(from: Position, to: Position, path: readonly Position[]): Position[] {
  const track = [from];
  for (const point of [...path, to]) {
    const previous = track[track.length - 1];
    if (point.x !== previous.x || point.y !== previous.y || point.z !== previous.z) track.push(point);
  }
  return track;
}

export function sampleTrack(track: readonly Position[], t: number, out: Vector3): Vector3 {
  const index = t * (track.length - 1);
  const from = track[Math.floor(index)];
  const to = track[Math.ceil(index)];
  return out.set(from.x, from.y, from.z).lerp(to, index % 1);
}

export function animateScene(duration: number, signal: AbortSignal, draw: (t: number) => void): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (duration === 0) {
    draw(1);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let frame: number;
    const started = performance.now();
    const abort = () => {
      cancelAnimationFrame(frame);
      resolve(false);
    };
    const tick = (now: number) => {
      const t = Math.max(0, Math.min((now - started) / duration, 1));
      draw(t);
      if (t === 1) {
        signal.removeEventListener('abort', abort);
        resolve(true);
      } else {
        frame = requestAnimationFrame(tick);
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    draw(0);
    frame = requestAnimationFrame(tick);
  });
}
