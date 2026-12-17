import { Context, Service } from '@deepseek-ai/cordis';
import type { LunarIr, PhysicsSolverPlugin, Point3D, SolverStatus } from '@lunarstitch/core';

declare module '@deepseek-ai/cordis' {
  interface Context {
    physics: PhysicsSolverStubService;
  }
}

/**
 * Clean contract for the Phase 2 physics engine rewrite.
 *
 * Intentionally contains ZERO legacy per-bag XPBD special-casing. Future solver
 * plugins (generic XPBD, GPU/WebGPU cloth, C++/WASM IPC contact backend) will
 * implement this interface cleanly against the domain-neutral IR and mannequin
 * collider proxy.
 */
export interface PhysicsFrameSnapshot {
  tick: number;
  simTimeSeconds: number;
  kineticEnergyJ: number;
  maxPrincipalStrain: number;
  contactIntersections: number;
  panelVertices: Record<string, Float32Array>;
}

export interface PhysicsColliderProxy {
  kind: 'plane' | 'cylinder' | 'box' | 'mannequin_slices' | 'triangle_mesh';
  id: string;
  bounds: { min: Point3D; max: Point3D };
  payload: unknown;
}

export interface PhysicsEngineContract {
  readonly id: string;
  readonly status: SolverStatus;
  initialize(ir: LunarIr, colliders: PhysicsColliderProxy[]): Promise<void> | void;
  step(dtSeconds: number): PhysicsFrameSnapshot;
  reset(): void;
}

export class PhysicsSolverStubService extends Service {
  static inject = ['lunar'];

  readonly status: SolverStatus = {
    solverId: 'lunarstitch-physics-todo-stub',
    ready: false,
    mode: 'stub',
    note: 'TODO (Phase 2): Replace legacy per-bag XPBD with a domain-neutral, contact-safe solver plugin consuming IR + mannequin collider proxy. See docs/physics-engine-todo.md.',
  };

  constructor(ctx: Context) {
    super(ctx, 'physics');
    const plugin: PhysicsSolverPlugin = {
      id: this.status.solverId,
      label: 'Physics Engine (TODO · Static Preview Only)',
      status: this.status,
    };
    ctx.lunar.registerSolver(plugin, ctx);
  }
}

export const name = 'lunarstitch-physics';
export const inject = ['lunar'] as const;

export function apply(ctx: Context): void {
  new PhysicsSolverStubService(ctx);
}
