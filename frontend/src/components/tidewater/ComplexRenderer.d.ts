import type { Scene, PerspectiveCamera } from 'three';
import type { Look } from '../complexScene';
export interface Quality { name: 'high' | 'medium' | 'low'; shadow: number; pcss: number; ssr: boolean; clouds: boolean }
export const QUALITY: Record<'high' | 'medium' | 'low', Quality>;
/** The shared WebGPU device, made ahead of the first view. */
export function warmDevice(): Promise<void>;
export class ComplexRenderer {
  static create(host: HTMLElement, quality?: Quality): Promise<ComplexRenderer>;
  canvas: HTMLCanvasElement;
  ready: boolean;
  pending?: boolean;
  compiling?: boolean;
  shown: boolean;
  /** Existing render counter, used to confirm a destination-camera frame. */
  frameNo: number;
  failed: boolean;
  /** Canvases emptied after upload (a fall back to WebGL must repaint them). */
  released?: number;
  quality: Quality;
  /** The drone's sky (0…1): crisper clouds and the sun's corona. */
  droneSky?: number;
  /** The drone's distance haze: where it starts and where all is haze (m, horizontal). */
  droneFog?: [number, number];
  /** CPU time already spent advancing the current frame before rendering. */
  simulationMs?: number;
  stats: { draws: number; triangles: number; pipelines: number };
  /** Smoothed GPU ms per pass and their sum (total); empty without timestamp queries. */
  timer: { enabled: boolean; ms: Record<string, number>; samples: number };
  /** the occlusion (AO) and the glow (bloom) passes, switchable while it runs */
  aoOn: boolean;
  bloomOn: boolean;
  render(scene: Scene, camera: PerspectiveCamera, look: Look, time: number): void;
  objectsReady(root: import('three').Object3D): boolean;
  setSize(width: number, height: number, ratio: number): void;
  setQuality(quality: Quality): void;
  suspendTargets(): void;
  dispose(): void;
  /** Free the materials of a model taken off the scene at the next sweep (not after 20 s unused). */
  forget(materials: Set<import("three").Material>): void;
}
