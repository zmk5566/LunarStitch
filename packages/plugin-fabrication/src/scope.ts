import {
  boundsOfPointSets,
  type Bounds2D,
  type CompiledHardware,
  type CompiledPanel,
  type CompiledPath,
  type LunarIr,
  type Point2D,
} from '@lunarstitch/core';

export interface FabricationScope {
  kind: 'project' | 'material' | 'parts' | 'panels';
  name: string | null;
  material: string | null;
  materialNames: string[];
  partNames: string[];
  panelNames: string[];
  panels: CompiledPanel[];
  paths: CompiledPath[];
  hardware: CompiledHardware[];
  coordinates: {
    mode: 'preserve' | 'local';
    translationMm: Point2D;
    sourceBounds: Bounds2D;
    outputBounds: Bounds2D;
  };
}

export interface ScopeOptions {
  material?: string;
  partNames?: string[];
  panelNames?: string[];
  coordinateMode?: 'preserve' | 'local';
}

export function createFabricationScope(ir: LunarIr, options: ScopeOptions = {}): FabricationScope {
  const { material, partNames, panelNames, coordinateMode = 'preserve' } = options;
  const partSet = partNames ? new Set(partNames) : null;
  const panelSet = panelNames ? new Set(panelNames) : null;

  const sourcePanels = Object.values(ir.panels).filter((panel) => {
    if (material !== undefined) return panel.material === material;
    if (partSet) return partSet.has(panel.part);
    if (panelSet) return panelSet.has(panel.name);
    return true;
  });

  if (sourcePanels.length === 0) {
    throw new Error(`Fabrication scope matched no panels`);
  }

  const selectedNames = new Set(sourcePanels.map((p) => p.name));
  const sourcePaths = Object.values(ir.paths).filter(
    (path) => selectedNames.has(path.panel) && path.fabrication !== 'none',
  );

  const sourceBounds = boundsOfPointSets([
    ...sourcePanels.map((p) => p.outline),
    ...sourcePaths.map((p) => p.points),
  ]);

  const translationMm: Point2D =
    coordinateMode === 'local'
      ? {
          x: sourceBounds.minX === 0 ? 0 : -sourceBounds.minX,
          y: sourceBounds.minY === 0 ? 0 : -sourceBounds.minY,
        }
      : { x: 0, y: 0 };

  const shift = (pt: Point2D): Point2D => ({
    x: pt.x + translationMm.x,
    y: pt.y + translationMm.y,
  });

  const panels: CompiledPanel[] = sourcePanels.map((panel) => ({
    ...panel,
    x: panel.x + translationMm.x,
    y: panel.y + translationMm.y,
    outline: panel.outline.map(shift),
    ...(panel.sewOutline ? { sewOutline: panel.sewOutline.map(shift) } : {}),
  }));

  const paths: CompiledPath[] = sourcePaths.map((path) => ({
    ...path,
    points: path.points.map(shift),
  }));

  const hardware: CompiledHardware[] = Object.values(ir.hardware ?? {})
    .filter((hw) => selectedNames.has(hw.panel))
    .map((hw) => ({
      ...hw,
      point: shift(hw.point),
    }));

  const outputBounds: Bounds2D = {
    minX: sourceBounds.minX + translationMm.x,
    minY: sourceBounds.minY + translationMm.y,
    maxX: sourceBounds.maxX + translationMm.x,
    maxY: sourceBounds.maxY + translationMm.y,
  };

  return {
    kind: material !== undefined ? 'material' : partSet ? 'parts' : panelSet ? 'panels' : 'project',
    name: material ?? (partNames?.length === 1 ? partNames[0] : ir.project.name),
    material: material ?? null,
    materialNames: [...new Set(sourcePanels.map((p) => p.material))],
    partNames: [...new Set(sourcePanels.map((p) => p.part))],
    panelNames: sourcePanels.map((p) => p.name),
    panels,
    paths,
    hardware,
    coordinates: {
      mode: coordinateMode,
      translationMm,
      sourceBounds,
      outputBounds,
    },
  };
}
