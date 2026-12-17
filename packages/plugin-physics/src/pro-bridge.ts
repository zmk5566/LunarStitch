import type { CompiledSupportForm, SolverIR } from '@lunarstitch/core';
import type { CompiledMannequin } from '@lunarstitch/plugin-mannequin';

export type ExternalResearchBackend = 'warp' | 'c-ipc' | 'diffcloth' | 'custom-http';

export interface ProBridgeJobManifest {
  protocol: 'lunarstitch.pro-bridge@1';
  createdAt: string;
  projectName: string;
  solverIrVfsPath: '/scene/solver-ir.json';
  solverIrSummary: {
    arrangementMode: SolverIR['arrangementMode'];
    panelCount: number;
    totalVertices: number;
    totalTriangles: number;
    totalHinges: number;
    totalDartSlits: number;
    totalSeamZippers: number;
    mannequins: string[];
    supportForms: string[];
  };
  recommendedBackends: ExternalResearchBackend[];
  solverConfig: {
    targetEquilibriumMaxVelocityMs: number;
    targetEquilibriumKineticEnergyJ: number;
    gravityY: number;
    enableSelfCollision: boolean;
    enableFriction: boolean;
    differentiableGradients: boolean;
  };
  /** Complete inline SolverIR payload when dispatched over HTTP or headless IPC. */
  solverIr?: SolverIR;
  /** Optional rigid collider summaries for external barrier/IPC contact construction. */
  colliders: Array<{
    kind: 'mannequin' | 'support-form';
    name: string;
    vfsMeshPath?: string;
    bounds: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
  }>;
}

export interface ProBridgeResultPayload {
  protocol: 'lunarstitch.pro-bridge@1';
  backend: ExternalResearchBackend | string;
  backendVersion?: string;
  projectName: string;
  converged: boolean;
  iterations: number;
  wallTimeMs: number;
  finalEnergyJ?: number;
  finalMaxVelocityMs?: number;
  /** Solved 3D vertex positions (meters, Y-up, flat [x0,y0,z0,...]) keyed by panelName. */
  positionsByPanel: Record<string, number[]>;
  /** Optional per-parameter shape gradients returned by differentiable backends (e.g., DiffCloth/Warp). */
  parameterGradients?: Record<string, number>;
  notes?: string;
}

export function buildProBridgeJobManifest(
  projectName: string,
  solverIr: SolverIR,
  mannequins: CompiledMannequin[],
  supportForms: CompiledSupportForm[],
  includeInlineIr = false,
): ProBridgeJobManifest {
  return {
    protocol: 'lunarstitch.pro-bridge@1',
    createdAt: new Date().toISOString(),
    projectName,
    solverIrVfsPath: '/scene/solver-ir.json',
    solverIrSummary: {
      arrangementMode: solverIr.arrangementMode,
      panelCount: solverIr.panels.length,
      totalVertices: solverIr.totalVertices,
      totalTriangles: solverIr.totalTriangles,
      totalHinges: solverIr.totalHinges,
      totalDartSlits: solverIr.totalDartSlits,
      totalSeamZippers: solverIr.totalSeamZippers,
      mannequins: mannequins.map((m) => m.name),
      supportForms: supportForms.map((f) => f.name),
    },
    recommendedBackends: ['warp', 'c-ipc', 'diffcloth'],
    solverConfig: {
      targetEquilibriumMaxVelocityMs: 0.015,
      targetEquilibriumKineticEnergyJ: 5e-5,
      gravityY: -9.81,
      enableSelfCollision: true,
      enableFriction: true,
      differentiableGradients: false,
    },
    ...(includeInlineIr ? { solverIr } : {}),
    colliders: [
      ...mannequins.map((m) => ({
        kind: 'mannequin' as const,
        name: m.name,
        vfsMeshPath: `/scene/mannequins/${m.name}/collider.json`,
        bounds: m.colliderProxy.bounds,
      })),
      ...supportForms.map((f) => ({
        kind: 'support-form' as const,
        name: f.name,
        vfsMeshPath: `/scene/forms/${f.name}.json`,
        bounds: f.collider.bounds,
      })),
    ],
  };
}

export function validateProBridgeResult(
  solverIr: SolverIR,
  payload: ProBridgeResultPayload,
): { ok: true } | { ok: false; error: string } {
  if (!payload || payload.protocol !== 'lunarstitch.pro-bridge@1') {
    return { ok: false, error: 'Invalid pro-bridge protocol header (expected lunarstitch.pro-bridge@1).' };
  }
  if (!payload.positionsByPanel || typeof payload.positionsByPanel !== 'object') {
    return { ok: false, error: 'Missing positionsByPanel map in pro-bridge result.' };
  }
  for (const panel of solverIr.panels) {
    const arr = payload.positionsByPanel[panel.panelName];
    if (!Array.isArray(arr)) {
      return { ok: false, error: `Missing solved positions for panel "${panel.panelName}".` };
    }
    const expected = panel.vertexCount * 3;
    if (arr.length !== expected) {
      return {
        ok: false,
        error: `Panel "${panel.panelName}" vertex float count mismatch: expected ${expected}, got ${arr.length}.`,
      };
    }
    for (let i = 0; i < arr.length; i += 1) {
      if (!Number.isFinite(arr[i])) {
        return { ok: false, error: `Non-finite coordinate in panel "${panel.panelName}" at index ${i}.` };
      }
    }
  }
  return { ok: true };
}

/**
 * Dispatches a ProBridgeJobManifest (with inline SolverIR) to a local or remote
 * external research backend HTTP endpoint (e.g., Python FastAPI wrapping NVIDIA Warp,
 * C-IPC/uIPC, or DiffCloth) and validates the returned vertex positions.
 */
export async function dispatchProBridgeHttp(
  endpointUrl: string,
  manifest: ProBridgeJobManifest,
  solverIr: SolverIR,
): Promise<ProBridgeResultPayload> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(manifest),
  });
  if (!res.ok) {
    throw new Error(`Pro Bridge HTTP backend error (${res.status}): ${await res.text()}`);
  }
  const payload = (await res.json()) as ProBridgeResultPayload;
  const check = validateProBridgeResult(solverIr, payload);
  if (!check.ok) {
    throw new Error(check.error);
  }
  return payload;
}
