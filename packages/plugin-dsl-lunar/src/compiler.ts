import {
  boundsOfPointSets,
  expectDimension,
  hashCanonicalJson,
  lengthMm,
  nonNegativeLengthMm,
  pointAtDistance,
  pointInPolygonOrBoundary,
  polygonArea,
  polylineMetrics,
  positiveForceN,
  positiveLengthMm,
  scalarValue,
  type ClosureKind,
  type CompiledAnchor,
  type CompiledAssembly,
  type CompiledBom,
  type CompiledClosure,
  type CompiledEdgeFinish,
  type CompiledFixture,
  type CompiledGather,
  type CompiledHardware,
  type CompiledLayout,
  type CompiledOverlay,
  type CompiledPanel,
  type CompiledPanelReinforcement,
  type CompiledPart,
  type CompiledPath,
  type CompiledPlacement,
  type CompiledSeam,
  type CompiledThread,
  type CompilerDiagnostic,
  type EdgeFinishKind,
  type HardwareKind,
  type LunarIr,
  type LunarService,
  type NestingPlacement,
  type PanelAttachmentMode,
  type PanelAttachmentSide,
  type PanelBodyPlacement,
  type PanelReinforcementKind,
  type PanelSurfaceAttachment,
  type ParsedBlock,
  type Quantity,
  type ResolvedMaterial,
  type ResolvedPropertyValue,
} from '@lunarstitch/core';
import { evaluateExpression, parseLunar, type AstBlock, type AstExpression } from './parser.ts';

const CORE_BLOCK_TYPES = new Set([
  'simulation',
  'material',
  'part',
  'thread',
  'panel',
  'path',
  'anchor',
  'hardware',
  'closure',
  'overlay',
  'assembly',
  'gather',
  'placement',
  'fixture',
  'seam',
  'layout',
]);

const HARDWARE_FINISH_HEX: Record<string, string> = {
  antique_copper: '#D9864E',
  copper: '#DE8852',
  antique_brass: '#DCB360',
  brass: '#E0BA66',
  gold: '#E2A642',
  nickel: '#D0D6DE',
  silver: '#D6DCE3',
  gunmetal: '#646C7A',
  matte_black: '#343840',
};

const REINFORCEMENT_CATALOG: Record<
  Exclude<PanelReinforcementKind, 'none'>,
  {
    label: string;
    defaultThicknessMm: number;
    arealDensityKgM2: number;
    bendMultiplier: number;
    addedBendModulusNm: number;
  }
> = {
  bontex: {
    label: 'Bontex cellulose bag board',
    defaultThicknessMm: 1.2,
    arealDensityKgM2: 0.85,
    bendMultiplier: 20,
    addedBendModulusNm: 0.16,
  },
  texon: {
    label: 'Texon rigid luggage board',
    defaultThicknessMm: 1.0,
    arealDensityKgM2: 0.72,
    bendMultiplier: 15,
    addedBendModulusNm: 0.12,
  },
  salpa: {
    label: 'Salpa bonded leather stiffener',
    defaultThicknessMm: 0.8,
    arealDensityKgM2: 0.5,
    bendMultiplier: 8,
    addedBendModulusNm: 0.06,
  },
  eva: {
    label: 'EVA closed-cell foam stiffener',
    defaultThicknessMm: 2.0,
    arealDensityKgM2: 0.2,
    bendMultiplier: 4,
    addedBendModulusNm: 0.02,
  },
};

export function compileLunarSource(source: string, lunar: LunarService): LunarIr {
  const ast = parseLunar(source);
  if (ast.units !== 'mm') {
    throw new Error(`Only 'mm' project units are currently supported, got '${ast.units}'`);
  }

  const resolvedParameters: Record<string, Quantity> = {};
  for (const [paramName, expr] of Object.entries(ast.parameters)) {
    const val = evaluateExpression(expr, ast.parameters);
    if (typeof val === 'string') {
      throw new Error(`Parameter '${paramName}' must evaluate to a numeric quantity`);
    }
    resolvedParameters[paramName] = val;
  }

  const grouped = new Map<string, ParsedBlock[]>();
  const seenNames = new Map<string, Set<string>>();

  for (const block of ast.blocks) {
    if (!CORE_BLOCK_TYPES.has(block.type) && !lunar.getBlockCompiler(block.type)) {
      throw new Error(
        `Unknown block type '${block.type}' (load the plugin providing '${block.type}' blocks)`,
      );
    }
    let names = seenNames.get(block.type);
    if (!names) {
      names = new Set();
      seenNames.set(block.type, names);
    }
    if (names.has(block.name)) {
      throw new Error(`Duplicate ${block.type} '${block.name}'`);
    }
    names.add(block.name);

    const list = grouped.get(block.type) ?? [];
    list.push({
      type: block.type,
      name: block.name,
      properties: resolveBlockProperties(block, ast.parameters),
    });
    grouped.set(block.type, list);
  }

  const extensions: Record<string, Record<string, unknown>> = {};
  const diagnostics: CompilerDiagnostic[] = [];
  const domains = new Set<string>();

  const simBlocks = grouped.get('simulation') ?? [];
  if (simBlocks.length > 1) {
    throw new Error(`Only one simulation block is supported, got ${simBlocks.length}`);
  }
  const simulation = simBlocks.length === 1 ? compileSimulation(simBlocks[0]) : null;

  const materials: Record<string, ResolvedMaterial> = {};
  for (const block of grouped.get('material') ?? []) {
    const mat = compileMaterial(block, lunar);
    materials[mat.name] = mat;
    if (mat.family) domains.add(mat.family);
  }

  const explicitParts: Record<string, { name: string; label: string; role: string; implicit: false }> =
    {};
  for (const block of grouped.get('part') ?? []) {
    explicitParts[block.name] = {
      name: block.name,
      label: nonEmptyText(block.properties.label ?? block.name, `${block.name}.label`),
      role: nonEmptyText(block.properties.role ?? 'component', `${block.name}.role`),
      implicit: false,
    };
  }

  const threads: Record<string, CompiledThread> = {};
  for (const block of grouped.get('thread') ?? []) {
    threads[block.name] = {
      name: block.name,
      diameter: positiveLengthMm(block.properties.diameter, `${block.name}.diameter`),
      tailEach: nonNegativeLengthMm(block.properties.tail_each ?? { value: 120, dimension: 'length' }, `${block.name}.tail_each`),
    };
  }

  // Run plugin pre-panel block compilers (e.g. leather `hole`, mannequin `mannequin`)
  for (const [blockType, spec] of lunar.listBlockCompilers('pre-panel')) {
    const blocks = grouped.get(blockType) ?? [];
    if (blocks.length > 0) {
      domains.add(spec.domain);
      spec.compile(blocks, { materials, panels: {}, paths: {}, seams: {}, extensions });
    }
  }

  // Panels (shape compilation delegated to ctx.lunar shape plugins)
  const panels: Record<string, CompiledPanel> = {};
  const pendingAttachments: Array<{
    panelName: string;
    props: Record<string, ResolvedPropertyValue>;
  }> = [];
  for (const block of grouped.get('panel') ?? []) {
    const props = block.properties;
    const materialName = nonEmptyText(props.material, `panel ${block.name}.material`);
    const material = materials[materialName];
    if (!material) {
      throw new Error(`panel ${block.name}.material references unknown '${materialName}'`);
    }
    const partName = props.part !== undefined ? nonEmptyText(props.part, `${block.name}.part`) : block.name;
    if (props.part !== undefined && !explicitParts[partName]) {
      throw new Error(`panel ${block.name}.part references unknown '${partName}'`);
    }
    const shapeName = nonEmptyText(props.shape, `panel ${block.name}.shape`);
    const shapeHandler = lunar.getShape(shapeName);
    if (!shapeHandler) {
      throw new Error(
        `panel '${block.name}' uses unknown shape '${shapeName}' (load the plugin providing it)`,
      );
    }
    const x = props.origin_x !== undefined ? lengthMm(props.origin_x, `${block.name}.origin_x`) : 0;
    const y = props.origin_y !== undefined ? lengthMm(props.origin_y, `${block.name}.origin_y`) : 0;
    const shapeResult = shapeHandler({
      panelName: block.name,
      properties: props,
      x,
      y,
      material,
      extensions,
    });

    const bodyPlacement = compileBodyPlacement(props, block.name);
    const reinforcement = compilePanelReinforcement(props, block.name);
    const edgeFinish = compilePanelEdgeFinish(props, block.name);
    const gussetFold = compilePanelGussetFold(props, block.name);
    if (props.attach_to !== undefined) {
      pendingAttachments.push({ panelName: block.name, props });
    }
    const panel: CompiledPanel = {
      name: block.name,
      shape: shapeName,
      material: material.name,
      part: partName,
      layer: nonEmptyText(props.layer ?? 'primary', `${block.name}.layer`),
      x,
      y,
      width: shapeResult.width,
      height: shapeResult.height,
      outline: shapeResult.outline,
      area: polygonArea(shapeResult.outline),
      ...(shapeResult.sewOutline ? { sewOutline: shapeResult.sewOutline } : {}),
      ...(shapeResult.namedEdges ? { namedEdges: shapeResult.namedEdges } : {}),
      ...(shapeResult.seamAllowanceMm !== undefined
        ? { seamAllowanceMm: shapeResult.seamAllowanceMm }
        : {}),
      ...(shapeResult.radius !== undefined ? { radius: shapeResult.radius } : {}),
      ...(shapeResult.topRadius !== undefined ? { topRadius: shapeResult.topRadius } : {}),
      ...(shapeResult.bottomRadius !== undefined ? { bottomRadius: shapeResult.bottomRadius } : {}),
      ...(shapeResult.topWidth !== undefined ? { topWidth: shapeResult.topWidth } : {}),
      ...(bodyPlacement ? { bodyPlacement } : {}),
      ...(reinforcement ? { reinforcement } : {}),
      ...(edgeFinish ? { edgeFinish } : {}),
      ...(gussetFold ? { gussetFold } : {}),
      ...(shapeResult.metadata ? { metadata: shapeResult.metadata } : {}),
    };
    panels[panel.name] = panel;
  }

  // Resolve & validate first-class surface-mounted patch attachments (`attach_to = <host_panel>`)
  for (const item of pendingAttachments) {
    const panel = panels[item.panelName];
    const props = item.props;
    const hostName = nonEmptyText(props.attach_to, `panel ${panel.name}.attach_to`);
    const host = panels[hostName];
    if (!host) {
      throw new Error(`panel ${panel.name}.attach_to references unknown host panel '${hostName}'`);
    }
    if (host.name === panel.name) {
      throw new Error(`panel '${panel.name}' cannot attach_to itself`);
    }
    const side = oneOf(
      String(props.attach_side ?? 'outer').toLowerCase(),
      ['outer', 'inner'] as const,
      `${panel.name}.attach_side`,
    ) as PanelAttachmentSide;
    const mode = oneOf(
      String(props.attach_mode ?? 'drape').toLowerCase(),
      ['drape', 'bonded'] as const,
      `${panel.name}.attach_mode`,
    ) as PanelAttachmentMode;
    const xMm =
      props.attach_x !== undefined
        ? lengthMm(props.attach_x, `${panel.name}.attach_x`)
        : Number((host.width * 0.5).toFixed(2));
    const yMm =
      props.attach_y !== undefined
        ? lengthMm(props.attach_y, `${panel.name}.attach_y`)
        : Number((host.height * 0.5).toFixed(2));
    const matPatch = materials[panel.material];
    const matHost = materials[host.material];
    const defaultClearanceMm = Number(
      Math.max(2.2, ((matPatch?.thickness ?? 0.5) + (matHost?.thickness ?? 0.5)) * 0.5 + 1.6).toFixed(2),
    );
    const clearanceMm =
      props.attach_clearance !== undefined
        ? nonNegativeLengthMm(props.attach_clearance, `${panel.name}.attach_clearance`)
        : defaultClearanceMm;
    const rotationDeg =
      props.attach_rotation !== undefined
        ? Number(((expectDimension(props.attach_rotation, 'angle', `${panel.name}.attach_rotation`) * 180) / Math.PI).toFixed(2))
        : 0;

    let edges: string[];
    if (props.attach_edges !== undefined) {
      const rawEdges = String(props.attach_edges)
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== 'none');
      edges = rawEdges;
    } else if (mode === 'bonded') {
      edges = [];
    } else if (
      panel.namedEdges?.side_left &&
      panel.namedEdges?.bottom_curve &&
      panel.namedEdges?.side_right
    ) {
      edges = ['side_left', 'bottom_curve', 'side_right'];
    } else if (panel.namedEdges?.left && panel.namedEdges?.bottom && panel.namedEdges?.right) {
      edges = ['left', 'bottom', 'right'];
    } else if (panel.namedEdges) {
      edges = Object.keys(panel.namedEdges).filter(
        (k) => k !== 'top' && k !== 'outer_stitch' && k !== 'curve',
      );
    } else {
      edges = [];
    }

    for (const edgeName of edges) {
      if (!panel.namedEdges?.[edgeName] || panel.namedEdges[edgeName].length < 2) {
        throw new Error(
          `panel '${panel.name}' attach_edges references unknown edge '${edgeName}' (available: ${Object.keys(panel.namedEdges ?? {}).join(', ') || 'none'})`,
        );
      }
    }

    const threadRef =
      props.attach_thread !== undefined
        ? nonEmptyText(props.attach_thread, `${panel.name}.attach_thread`)
        : undefined;
    if (threadRef && !threads[threadRef]) {
      throw new Error(`panel ${panel.name}.attach_thread references unknown thread '${threadRef}'`);
    }
    const pitchMm =
      props.attach_pitch !== undefined
        ? positiveLengthMm(props.attach_pitch, `${panel.name}.attach_pitch`)
        : undefined;

    const attachment: PanelSurfaceAttachment = {
      hostPanel: host.name,
      xMm: Number(xMm.toFixed(2)),
      yMm: Number(yMm.toFixed(2)),
      side,
      mode,
      clearanceMm: Number(clearanceMm.toFixed(2)),
      ...(Math.abs(rotationDeg) > 1e-4 ? { rotationDeg } : {}),
      edges,
      ...(threadRef ? { thread: threadRef } : {}),
      ...(pitchMm !== undefined ? { pitchMm: Number(pitchMm.toFixed(2)) } : {}),
    };
    panel.surfaceAttachment = attachment;
  }

  // Detect any cyclic attach_to chains & propagate stacking layerOrder from host -> attached patch
  for (const item of pendingAttachments) {
    const start = panels[item.panelName];
    const visited = new Set<string>([start.name]);
    let cur = start.surfaceAttachment?.hostPanel;
    let depth = 1;
    while (cur) {
      if (visited.has(cur)) {
        throw new Error(`Cyclic attach_to chain detected involving panel '${start.name}'`);
      }
      visited.add(cur);
      const nextPanel = panels[cur];
      cur = nextPanel?.surfaceAttachment?.hostPanel;
      if (cur) depth += 1;
    }
    const host = panels[start.surfaceAttachment!.hostPanel];
    const hostLayer = host.bodyPlacement?.layerOrder ?? 0;
    const nextLayer =
      start.surfaceAttachment!.side === 'outer' ? Math.max(hostLayer + depth, 1) : hostLayer;
    if (host.bodyPlacement || start.bodyPlacement) {
      start.bodyPlacement = {
        ...(host.bodyPlacement?.mannequin ? { mannequin: host.bodyPlacement.mannequin } : {}),
        zone: start.bodyPlacement?.zone ?? `attached:${host.name}`,
        offsetMm: start.bodyPlacement?.offsetMm ?? (host.bodyPlacement?.offsetMm ?? 14) + start.surfaceAttachment!.clearanceMm,
        ...(start.bodyPlacement?.side ? { side: start.bodyPlacement.side } : {}),
        layerOrder: Math.max(start.bodyPlacement?.layerOrder ?? 0, nextLayer),
      };
    }
  }

  const parts = compileParts(explicitParts, panels);

  // Paths (delegated to ctx.lunar path kind handlers)
  const paths: Record<string, CompiledPath> = {};
  for (const block of grouped.get('path') ?? []) {
    const props = block.properties;
    const panelName = nonEmptyText(props.panel, `path ${block.name}.panel`);
    const panel = panels[panelName];
    if (!panel) throw new Error(`path ${block.name}.panel references unknown '${panelName}'`);
    const kind = nonEmptyText(props.kind, `path ${block.name}.kind`);
    const handler = lunar.getPathKind(kind);
    if (!handler) {
      throw new Error(`path '${block.name}' uses unknown kind '${kind}'`);
    }
    const fabrication = oneOf(
      String(props.fabrication ?? 'mark'),
      ['mark', 'none'] as const,
      `${block.name}.fabrication`,
    );
    const pathResult = handler({
      pathName: block.name,
      properties: props,
      panel,
      extensions,
    });
    paths[block.name] = {
      name: block.name,
      kind,
      panel: panel.name,
      fabrication,
      points: pathResult.points,
      ...(pathResult.inset !== undefined ? { inset: pathResult.inset } : {}),
      ...(pathResult.edge !== undefined ? { edge: pathResult.edge } : {}),
      ...(pathResult.metadata ? { metadata: pathResult.metadata } : {}),
    };
  }

  // Anchors
  const anchors: Record<string, CompiledAnchor> = {};
  for (const block of grouped.get('anchor') ?? []) {
    const props = block.properties;
    const panelName = nonEmptyText(props.panel, `anchor ${block.name}.panel`);
    const panel = panels[panelName];
    if (!panel) throw new Error(`anchor ${block.name}.panel references unknown '${panelName}'`);
    const x = lengthMm(props.x, `${block.name}.x`);
    const y = lengthMm(props.y, `${block.name}.y`);
    const point = { x: panel.x + x, y: panel.y + y };
    if (!pointInPolygonOrBoundary(point, panel.outline)) {
      throw new Error(`anchor '${block.name}' must lie inside panel '${panel.name}'`);
    }
    anchors[block.name] = { name: block.name, panel: panel.name, x, y, point };
  }

  // First-class Hardware & Reinforcements (`rivet`, `stud`, `snap`, `grommet`, `bartack`)
  // Strictly authored in `.lunar` -> single source of truth across 2D SVG/DXF, BOM, and 3D!
  const hardware: Record<string, CompiledHardware> = {};
  for (const block of grouped.get('hardware') ?? []) {
    const props = block.properties;
    const panelName = nonEmptyText(props.panel, `hardware ${block.name}.panel`);
    const panel = panels[panelName];
    if (!panel) throw new Error(`hardware ${block.name}.panel references unknown '${panelName}'`);

    const kind = oneOf(
      String(props.kind ?? 'rivet'),
      ['rivet', 'tack_button', 'buttonhole', 'stud', 'snap', 'grommet', 'bartack', 'd_ring'] as const,
      `${block.name}.kind`,
    ) as HardwareKind;

    const mat = materials[panel.material];
    const isThickLeather =
      (mat?.profileRef ?? '').startsWith('leather.') || (mat?.thickness ?? 0) >= 1.1;

    const defaultDia =
      kind === 'd_ring'
        ? 20
        : kind === 'tack_button'
          ? 17
          : kind === 'buttonhole'
            ? 4.2
            : kind === 'bartack'
              ? 2.6
              : kind === 'grommet'
                ? 12
                : kind === 'snap'
                  ? 12
                  : 9;
    const diameterMm =
      props.diameter !== undefined
        ? positiveLengthMm(props.diameter, `${block.name}.diameter`)
        : defaultDia;
    const defaultHoleDia =
      kind === 'bartack' || kind === 'buttonhole' || kind === 'd_ring'
        ? 0
        : kind === 'grommet'
          ? diameterMm * 0.55
          : 2.5;
    const holeDiameterMm =
      props.hole_diameter !== undefined
        ? nonNegativeLengthMm(props.hole_diameter, `${block.name}.hole_diameter`)
        : defaultHoleDia;
    const lengthMmVal =
      props.length !== undefined
        ? positiveLengthMm(props.length, `${block.name}.length`)
        : kind === 'buttonhole'
          ? 20
          : kind === 'bartack'
            ? 8
            : diameterMm;

    const finishRaw = String(
      props.finish ??
        (kind === 'bartack' || kind === 'buttonhole'
          ? 'gold'
          : isThickLeather
            ? 'antique_brass'
            : 'antique_copper'),
    );
    const colorHex = /^#[0-9a-fA-F]{6}$/.test(finishRaw)
      ? finishRaw.toUpperCase()
      : (HARDWARE_FINISH_HEX[finishRaw.toLowerCase()] ?? '#D9864E');

    const bothFaces =
      props.both_faces !== undefined
        ? booleanValue(props.both_faces, `${block.name}.both_faces`)
        : isThickLeather && kind !== 'bartack' && kind !== 'buttonhole' && kind !== 'd_ring';

    let point: { x: number; y: number };
    let angleRad =
      props.angle !== undefined
        ? expectDimension(props.angle, 'angle', `${block.name}.angle`)
        : 0;
    let placement: CompiledHardware['placement'];

    if (props.path !== undefined || props.edge !== undefined) {
      let poly: { x: number; y: number }[] | undefined;
      let pathRef: string | undefined;
      let edgeRef: string | undefined;
      if (props.path !== undefined) {
        pathRef = nonEmptyText(props.path, `${block.name}.path`);
        poly = paths[pathRef]?.points;
        if (!poly) throw new Error(`hardware ${block.name}.path references unknown '${pathRef}'`);
      } else {
        edgeRef = nonEmptyText(props.edge, `${block.name}.edge`);
        poly = panel.namedEdges?.[edgeRef];
        if (!poly) {
          throw new Error(`hardware ${block.name}.edge '${edgeRef}' not found on panel '${panel.name}'`);
        }
      }
      const metrics = polylineMetrics(poly);
      let targetDist: number;
      let fracUsed: number | undefined;
      let distUsed: number | undefined;
      if (props.distance !== undefined) {
        distUsed = nonNegativeLengthMm(props.distance, `${block.name}.distance`);
        targetDist = Math.min(metrics.length, distUsed);
      } else {
        fracUsed = props.fraction !== undefined ? unitInterval(props.fraction, `${block.name}.fraction`) : 0.5;
        targetDist = metrics.length * fracUsed;
      }
      const sampled = pointAtDistance(metrics, targetDist);
      const insetMm =
        props.inset !== undefined ? lengthMm(props.inset, `${block.name}.inset`) : 0;

      // Orient perpendicular inward toward panel centroid
      const outline = panel.sewOutline ?? panel.outline;
      let cx = 0;
      let cy = 0;
      for (const p of outline) {
        cx += p.x;
        cy += p.y;
      }
      cx /= Math.max(1, outline.length);
      cy /= Math.max(1, outline.length);

      let nx = -Math.sin(sampled.tangent);
      let ny = Math.cos(sampled.tangent);
      if (nx * (cx - sampled.x) + ny * (cy - sampled.y) < 0) {
        nx = -nx;
        ny = -ny;
      }
      point = { x: sampled.x + nx * insetMm, y: sampled.y + ny * insetMm };
      if (props.angle === undefined) {
        // Default bartack & buttonhole run perpendicular across seam; rivets/buttons align tangent to seam
        angleRad =
          kind === 'bartack' || kind === 'buttonhole' ? Math.atan2(ny, nx) : sampled.tangent;
      }
      placement = {
        ...(pathRef ? { path: pathRef } : {}),
        ...(edgeRef ? { edge: edgeRef } : {}),
        ...(fracUsed !== undefined ? { fraction: fracUsed } : {}),
        ...(distUsed !== undefined ? { distanceMm: distUsed } : {}),
        ...(insetMm !== 0 ? { insetMm } : {}),
      };
    } else if (props.x !== undefined && props.y !== undefined) {
      const lx = lengthMm(props.x, `${block.name}.x`);
      const ly = lengthMm(props.y, `${block.name}.y`);
      point = { x: panel.x + lx, y: panel.y + ly };
    } else {
      throw new Error(
        `hardware '${block.name}' requires either (x + y) or (path/edge + fraction/distance)`,
      );
    }

    if (!pointInPolygonOrBoundary(point, panel.outline)) {
      throw new Error(
        `hardware '${block.name}' at (${(point.x - panel.x).toFixed(1)}, ${(point.y - panel.y).toFixed(1)})mm lies outside panel '${panel.name}'`,
      );
    }

    hardware[block.name] = {
      name: block.name,
      kind,
      panel: panel.name,
      localX: Number((point.x - panel.x).toFixed(3)),
      localY: Number((point.y - panel.y).toFixed(3)),
      point: { x: Number(point.x.toFixed(3)), y: Number(point.y.toFixed(3)) },
      diameterMm,
      holeDiameterMm,
      lengthMm: lengthMmVal,
      angleRad,
      finish: finishRaw,
      colorHex,
      bothFaces,
      ...(placement ? { placement } : {}),
    };
  }

  // First-class Paired Bag Closures (`magnetic_snap`, `turn_lock`)
  // Strictly authored in `.lunar` -> single source of truth across 2D SVG/DXF, BOM, 3D clasps, and AVBD physics!
  const closures: Record<string, CompiledClosure> = {};
  for (const block of grouped.get('closure') ?? []) {
    const props = block.properties;
    const kind = oneOf(
      String(props.kind ?? 'magnetic_snap'),
      ['magnetic_snap', 'tuck_lock', 'turn_lock', 'button', 'tack_button', 'tri_glide'] as const,
      `closure ${block.name}.kind`,
    ) as ClosureKind;

    const panelAName = nonEmptyText(props.panel_a, `closure ${block.name}.panel_a`);
    const panelBName = nonEmptyText(props.panel_b, `closure ${block.name}.panel_b`);
    const panelA = panels[panelAName];
    const panelB = panels[panelBName];
    if (!panelA) throw new Error(`closure ${block.name}.panel_a references unknown '${panelAName}'`);
    if (!panelB) throw new Error(`closure ${block.name}.panel_b references unknown '${panelBName}'`);
    const lxA = lengthMm(props.x_a, `closure ${block.name}.x_a`);
    const lyA = lengthMm(props.y_a, `closure ${block.name}.y_a`);
    const lxB = lengthMm(props.x_b, `closure ${block.name}.x_b`);
    const lyB = lengthMm(props.y_b, `closure ${block.name}.y_b`);
    if (panelA.name === panelB.name && Math.hypot(lxA - lxB, lyA - lyB) < 8) {
      throw new Error(
        `closure '${block.name}' on single panel '${panelA.name}' must connect two distinct overlap points (>= 8mm apart)`,
      );
    }
    const pointA = { x: panelA.x + lxA, y: panelA.y + lyA };
    const pointB = { x: panelB.x + lxB, y: panelB.y + lyB };

    if (!pointInPolygonOrBoundary(pointA, panelA.outline)) {
      throw new Error(
        `closure '${block.name}' side A (${lxA.toFixed(1)}, ${lyA.toFixed(1)})mm lies outside panel '${panelA.name}'`,
      );
    }
    if (!pointInPolygonOrBoundary(pointB, panelB.outline)) {
      throw new Error(
        `closure '${block.name}' side B (${lxB.toFixed(1)}, ${lyB.toFixed(1)})mm lies outside panel '${panelB.name}'`,
      );
    }

    const isButtonLike = kind === 'button' || kind === 'tack_button';
    const isTriGlide = kind === 'tri_glide';
    const isMechanical =
      kind === 'tuck_lock' || kind === 'turn_lock' || isButtonLike || isTriGlide;
    const hardwareWidthMm = isTriGlide
      ? props.width !== undefined
        ? positiveLengthMm(props.width, `closure ${block.name}.width`)
        : props.strap_width !== undefined
          ? positiveLengthMm(props.strap_width, `closure ${block.name}.strap_width`)
          : 46
      : props.width !== undefined
        ? positiveLengthMm(props.width, `closure ${block.name}.width`)
        : undefined;
    const hardwareLengthMm = isTriGlide
      ? props.length !== undefined
        ? positiveLengthMm(props.length, `closure ${block.name}.length`)
        : props.height !== undefined
          ? positiveLengthMm(props.height, `closure ${block.name}.height`)
          : 26
      : props.length !== undefined
        ? positiveLengthMm(props.length, `closure ${block.name}.length`)
        : undefined;
    const diameterMm =
      props.diameter !== undefined
        ? positiveLengthMm(props.diameter, `closure ${block.name}.diameter`)
        : isTriGlide
          ? (hardwareWidthMm ?? 46)
          : kind === 'tuck_lock'
            ? 22
            : kind === 'turn_lock'
              ? 20
              : kind === 'tack_button'
                ? 13
                : kind === 'button'
                  ? 13.5
                  : 14;
    const holeDiameterMm =
      props.hole_diameter !== undefined
        ? nonNegativeLengthMm(props.hole_diameter, `closure ${block.name}.hole_diameter`)
        : isTriGlide
          ? 0
          : kind === 'tuck_lock'
            ? 3.0
            : kind === 'turn_lock'
              ? 8
              : isButtonLike
                ? Number((diameterMm + 4.5).toFixed(1))
                : 3.5;
    const prongSpacingMm =
      props.prong_spacing !== undefined
        ? positiveLengthMm(props.prong_spacing, `closure ${block.name}.prong_spacing`)
        : isTriGlide
          ? Math.max(8, (hardwareLengthMm ?? 26) * 0.42)
          : isButtonLike
            ? 3.2
            : isMechanical
              ? Math.max(10, diameterMm * 0.64)
              : Math.max(7, diameterMm * 0.56);
    const holdingForceN =
      props.holding_force !== undefined
        ? positiveForceN(props.holding_force, `closure ${block.name}.holding_force`)
        : isTriGlide
          ? 65
          : kind === 'tack_button'
            ? 28
            : kind === 'button'
              ? 32
              : isMechanical
                ? 45
                : 12;
    const captureRadiusMm =
      props.capture_radius !== undefined
        ? positiveLengthMm(props.capture_radius, `closure ${block.name}.capture_radius`)
        : isMechanical
          ? 0
          : 28;
    const stackThicknessMm =
      props.stack_thickness !== undefined
        ? nonNegativeLengthMm(props.stack_thickness, `closure ${block.name}.stack_thickness`)
        : isTriGlide
          ? 3.2
          : kind === 'tack_button'
            ? 3.0
            : kind === 'button'
              ? 1.8
              : isMechanical
                ? 3.4
                : 2.6;
    const angleRad =
      props.angle !== undefined
        ? expectDimension(props.angle, 'angle', `closure ${block.name}.angle`)
        : kind === 'button'
          ? Math.PI * 0.5
          : 0;
    const adjustRangeMm =
      props.adjust_range !== undefined
        ? nonNegativeLengthMm(props.adjust_range, `closure ${block.name}.adjust_range`)
        : isTriGlide
          ? 40
          : 0;
    const slotsRaw =
      props.slots !== undefined
        ? Math.round(nonNegativeScalar(props.slots, `closure ${block.name}.slots`))
        : isTriGlide
          ? 0
          : adjustRangeMm > 0
            ? 3
            : 1;
    const slots = isTriGlide ? 0 : Math.max(1, Math.min(7, slotsRaw));
    const adjustAxisAngleRad =
      props.adjust_angle !== undefined
        ? expectDimension(props.adjust_angle, 'angle', `closure ${block.name}.adjust_angle`)
        : angleRad;
    const activeOffsetRaw =
      props.active_offset !== undefined
        ? lengthMm(props.active_offset, `closure ${block.name}.active_offset`)
        : 0;
    const halfAdjust = adjustRangeMm * 0.5;
    const activeOffsetMm =
      adjustRangeMm > 0 ? Math.max(-halfAdjust, Math.min(halfAdjust, activeOffsetRaw)) : 0;
    const tailAllowanceMm =
      props.tail_allowance !== undefined
        ? nonNegativeLengthMm(props.tail_allowance, `closure ${block.name}.tail_allowance`)
        : isTriGlide
          ? 24
          : undefined;
    const baseWorkingLengthMm =
      props.base_length !== undefined
        ? positiveLengthMm(props.base_length, `closure ${block.name}.base_length`)
        : isTriGlide
          ? Number(
              Math.max(
                40,
                Math.abs(Math.cos(adjustAxisAngleRad)) * lxA +
                  Math.abs(Math.sin(adjustAxisAngleRad)) * lyA,
              ).toFixed(1),
            )
          : undefined;
    const cutLengthMm =
      props.cut_length !== undefined
        ? positiveLengthMm(props.cut_length, `closure ${block.name}.cut_length`)
        : isTriGlide && baseWorkingLengthMm !== undefined
          ? Number((baseWorkingLengthMm + halfAdjust + (tailAllowanceMm ?? 18)).toFixed(1))
          : undefined;
    const finishRaw = String(props.finish ?? 'antique_brass');
    const colorHex = /^#[0-9a-fA-F]{6}$/.test(finishRaw)
      ? finishRaw.toUpperCase()
      : (HARDWARE_FINISH_HEX[finishRaw.toLowerCase()] ?? '#DCB360');
    const initiallyClosed =
      props.closed !== undefined
        ? booleanValue(props.closed, `closure ${block.name}.closed`)
        : true;

    closures[block.name] = {
      name: block.name,
      kind,
      panelA: panelA.name,
      localXA: Number(lxA.toFixed(3)),
      localYA: Number(lyA.toFixed(3)),
      pointA: { x: Number(pointA.x.toFixed(3)), y: Number(pointA.y.toFixed(3)) },
      panelB: panelB.name,
      localXB: Number(lxB.toFixed(3)),
      localYB: Number(lyB.toFixed(3)),
      pointB: { x: Number(pointB.x.toFixed(3)), y: Number(pointB.y.toFixed(3)) },
      diameterMm,
      holeDiameterMm,
      prongSpacingMm: Number(prongSpacingMm.toFixed(2)),
      holdingForceN,
      captureRadiusMm,
      stackThicknessMm: Number(stackThicknessMm.toFixed(2)),
      angleRad: Number(angleRad.toFixed(4)),
      finish: finishRaw,
      colorHex,
      initiallyClosed,
      ...(adjustRangeMm > 0
        ? {
            adjustRangeMm: Number(adjustRangeMm.toFixed(2)),
            slots,
            adjustAxisAngleRad: Number(adjustAxisAngleRad.toFixed(4)),
            activeOffsetMm: Number(activeOffsetMm.toFixed(2)),
          }
        : {}),
      ...(hardwareWidthMm !== undefined ? { hardwareWidthMm: Number(hardwareWidthMm.toFixed(2)) } : {}),
      ...(hardwareLengthMm !== undefined ? { hardwareLengthMm: Number(hardwareLengthMm.toFixed(2)) } : {}),
      ...(tailAllowanceMm !== undefined ? { tailAllowanceMm: Number(tailAllowanceMm.toFixed(2)) } : {}),
      ...(baseWorkingLengthMm !== undefined ? { baseWorkingLengthMm } : {}),
      ...(cutLengthMm !== undefined ? { cutLengthMm } : {}),
    };
  }

  // Overlays
  const overlays: Record<string, CompiledOverlay> = {};
  for (const block of grouped.get('overlay') ?? []) {
    const props = block.properties;
    const panel = requireRef(panels, props.panel, `overlay ${block.name}.panel`);
    const overPanel = requireRef(panels, props.over_panel, `overlay ${block.name}.over_panel`);
    if (panel.name === overPanel.name) {
      throw new Error(`overlay '${block.name}' cannot place panel '${panel.name}' over itself`);
    }
    const clearance = nonNegativeLengthMm(props.clearance, `${block.name}.clearance`);
    overlays[block.name] = {
      name: block.name,
      panel: panel.name,
      overPanel: overPanel.name,
      clearance,
      contact: booleanValue(props.contact, `${block.name}.contact`),
      selfContact: booleanValue(props.self_contact, `${block.name}.self_contact`),
      minimumMidSurfaceGap:
        (materials[panel.material].thickness + materials[overPanel.material].thickness) / 2 +
        clearance,
    };
  }

  // Assemblies
  const assemblies: Record<string, CompiledAssembly> = {};
  for (const block of grouped.get('assembly') ?? []) {
    const props = block.properties;
    const start = unitInterval(props.start, `${block.name}.start`);
    const end = unitInterval(props.end, `${block.name}.end`);
    if (end <= start) throw new Error(`${block.name}.end must be greater than ${block.name}.start`);
    assemblies[block.name] = {
      name: block.name,
      start,
      end,
      label: nonEmptyText(props.label ?? block.name, `${block.name}.label`),
      kind: oneOf(
        String(props.kind ?? 'auto'),
        ['auto', 'position', 'fixture', 'form', 'gather', 'stitch', 'release', 'settle', 'test'] as const,
        `${block.name}.kind`,
      ),
    };
  }

  // Gathers
  const gathers: Record<string, CompiledGather> = {};
  for (const block of grouped.get('gather') ?? []) {
    const props = block.properties;
    const overlay = requireRef(overlays, props.overlay, `gather ${block.name}.overlay`);
    const path = requireRef(paths, props.path, `gather ${block.name}.path`);
    const anchor = requireRef(anchors, props.anchor, `gather ${block.name}.anchor`);
    const assembly = requireRef(assemblies, props.assembly, `gather ${block.name}.assembly`);
    const sourceLength = polylineMetrics(path.points).length;
    const targetLength = positiveLengthMm(props.target_length, `${block.name}.target_length`);
    if (targetLength > sourceLength) {
      throw new Error(`${block.name}.target_length exceeds source path length ${sourceLength}`);
    }
    gathers[block.name] = {
      name: block.name,
      overlay: overlay.name,
      panel: overlay.panel,
      path: path.name,
      anchor: anchor.name,
      assembly: assembly.name,
      sourceLength,
      targetLength,
      ratio: targetLength / sourceLength,
      rotation: expectDimension(props.rotation, 'angle', `${block.name}.rotation`),
      compliance: nonNegativeScalar(props.compliance, `${block.name}.compliance`),
      spacing: positiveLengthMm(props.spacing, `${block.name}.spacing`),
      minimumMidSurfaceGap: overlay.minimumMidSurfaceGap,
    };
  }

  // Placements
  const placements: Record<string, CompiledPlacement> = {};
  for (const block of grouped.get('placement') ?? []) {
    const props = block.properties;
    const gather = requireRef(gathers, props.gather, `placement ${block.name}.gather`);
    const assembly = requireRef(assemblies, props.assembly, `placement ${block.name}.assembly`);
    const holdUntil = requireRef(assemblies, props.hold_until, `placement ${block.name}.hold_until`);
    placements[block.name] = {
      name: block.name,
      kind: nonEmptyText(props.kind, `${block.name}.kind`),
      panel: gather.panel,
      overlay: gather.overlay,
      gather: gather.name,
      assembly: assembly.name,
      normalOffset: nonNegativeLengthMm(props.normal_offset, `${block.name}.normal_offset`),
      rotation: expectDimension(props.rotation, 'angle', `${block.name}.rotation`),
      holdUntil: holdUntil.name,
    };
  }

  // Fixtures (validated by registered fixture kinds)
  const fixtures: Record<string, CompiledFixture> = {};
  for (const block of grouped.get('fixture') ?? []) {
    const props = block.properties;
    const kind = nonEmptyText(props.kind, `fixture ${block.name}.kind`);
    const validator = lunar.getFixtureKind(kind);
    if (!validator) {
      throw new Error(`fixture '${block.name}' uses unknown kind '${kind}'`);
    }
    const target = nonEmptyText(props.target, `fixture ${block.name}.target`);
    if (validator.allowedTargets.length > 0 && !validator.allowedTargets.includes(target)) {
      throw new Error(
        `fixture ${block.name}.target must be one of ${validator.allowedTargets.join(', ')}, got '${target}'`,
      );
    }
    const anchor = props.anchor !== undefined ? requireRef(anchors, props.anchor, `fixture ${block.name}.anchor`) : undefined;
    const compliance = props.compliance !== undefined ? nonNegativeScalar(props.compliance, `${block.name}.compliance`) : 0;
    const metadata = validator.validate ? validator.validate(props, block.name) : undefined;
    fixtures[block.name] = {
      name: block.name,
      kind,
      ...(anchor ? { anchor: anchor.name, panel: anchor.panel } : {}),
      target,
      influenceRadius:
        props.influence_radius !== undefined
          ? positiveLengthMm(props.influence_radius, `${block.name}.influence_radius`)
          : null,
      compliance,
      enabled: props.enabled !== undefined ? booleanValue(props.enabled, `${block.name}.enabled`) : true,
      terminal: props.terminal !== undefined ? booleanValue(props.terminal, `${block.name}.terminal`) : true,
      label: nonEmptyText(props.label ?? block.name, `${block.name}.label`),
      ...(metadata ? { metadata } : {}),
    };
  }

  // Run plugin post-panel block compilers (e.g. apparel `dart`, `notch`, `grainline`)
  for (const [blockType, spec] of lunar.listBlockCompilers('post-panel')) {
    const blocks = grouped.get(blockType) ?? [];
    if (blocks.length > 0) {
      domains.add(spec.domain);
      spec.compile(blocks, { materials, panels, paths, seams: {}, extensions });
    }
  }

  // Seams (delegated to ctx.lunar seam planner plugins)
  const seams: Record<string, CompiledSeam> = {};
  for (const block of grouped.get('seam') ?? []) {
    const props = block.properties;
    const seamType = nonEmptyText(props.type, `seam ${block.name}.type`);
    const planner = lunar.getSeamPlanner(seamType);
    if (!planner) {
      throw new Error(
        `seam '${block.name}' uses unknown type '${seamType}' (load the craft plugin providing '${seamType}')`,
      );
    }
    const pathA = requireRef(paths, props.path_a, `seam ${block.name}.path_a`);
    const pathB = requireRef(paths, props.path_b, `seam ${block.name}.path_b`);
    if (pathA.fabrication === 'none' || pathB.fabrication === 'none') {
      throw new Error(`seam '${block.name}' cannot reference a fabrication = none path`);
    }
    const panelA = panels[pathA.panel];
    const panelB = panels[pathB.panel];
    const materialA = materials[panelA.material];
    const materialB = materials[panelB.material];

    const baseSeam = planner({
      seamName: block.name,
      properties: props,
      pathA,
      pathB,
      panelA,
      panelB,
      materialA,
      materialB,
      threads,
      extensions,
    });
    domains.add(baseSeam.craftDomain);

    let assemblyMeta: Partial<CompiledSeam> = {};
    if (props.assembly !== undefined) {
      const assembly = requireRef(assemblies, props.assembly, `seam ${block.name}.assembly`);
      const matchingOverlays = Object.values(overlays).filter((overlay) => {
        const pair = new Set([pathA.panel, pathB.panel]);
        return pair.size === 2 && pair.has(overlay.panel) && pair.has(overlay.overPanel);
      });
      if (matchingOverlays.length === 1) {
        assemblyMeta = {
          assembly: assembly.name,
          overlay: matchingOverlays[0].name,
        };
      } else {
        assemblyMeta = { assembly: assembly.name };
      }
    }

    seams[block.name] = {
      ...baseSeam,
      ...assemblyMeta,
    };
  }

  // Auto-synthesize exact host 2D stitch guide paths & `lap` topstitch seams for `attach_to` panels!
  // Ensures 0.00mm 2D-to-3D alignment, automatic 2D pattern/projector stitch guides, and full BOM thread tracking.
  const firstThreadName = Object.keys(threads)[0];
  for (const panel of Object.values(panels)) {
    const att = panel.surfaceAttachment;
    if (!att || att.edges.length === 0) continue;
    const host = panels[att.hostPanel];
    if (!host) continue;

    const patchBounds = boundsOfPointSets([panel.sewOutline ?? panel.outline]);
    const pCx = (patchBounds.minX + patchBounds.maxX) * 0.5;
    const pCy = (patchBounds.minY + patchBounds.maxY) * 0.5;
    const hostOrigin = { x: host.x + att.xMm, y: host.y + att.yMm };
    const rotRad = ((att.rotationDeg ?? 0) * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);

    const materialA = materials[panel.material];
    const materialB = materials[host.material];
    const isLeatherPair =
      (materialA?.family === 'leather' || (materialA?.profileRef ?? '').startsWith('leather.')) &&
      (materialB?.family === 'leather' || (materialB?.profileRef ?? '').startsWith('leather.'));
    const preferredSeamType = isLeatherPair ? 'saddle_stitch' : 'lockstitch';
    const planner =
      lunar.getSeamPlanner(preferredSeamType) ??
      lunar.getSeamPlanner('lockstitch') ??
      lunar.getSeamPlanner('saddle_stitch');
    const threadName = att.thread ?? firstThreadName;
    const hostPathNames: string[] = [];

    for (const edgeName of att.edges) {
      const edgePts = panel.namedEdges?.[edgeName];
      if (!edgePts || edgePts.length < 2) continue;

      // Skip auto-synthesizing if the author already declared an explicit seam on this patch panel + edge
      const alreadyManuallySewn = Object.values(seams).some((s) => {
        const pA = paths[s.pathA];
        const pB = paths[s.pathB];
        return (
          (pA?.panel === panel.name && pA?.edge === edgeName) ||
          (pB?.panel === panel.name && pB?.edge === edgeName)
        );
      });

      const hostGuidePts = edgePts.map((pt) => {
        const dx = pt.x - pCx;
        const dy = pt.y - pCy;
        return {
          x: Number((hostOrigin.x + dx * cosR - dy * sinR).toFixed(3)),
          y: Number((hostOrigin.y + dx * sinR + dy * cosR).toFixed(3)),
        };
      });

      const hostPathName = `__attach_host_${panel.name}_${edgeName}`;
      paths[hostPathName] = {
        name: hostPathName,
        kind: 'attach_guide',
        panel: host.name,
        fabrication: 'mark',
        points: hostGuidePts,
        metadata: { attachedPanel: panel.name, attachedEdge: edgeName },
      };
      hostPathNames.push(hostPathName);

      if (alreadyManuallySewn || !planner) continue;

      const patchPathName = `__attach_src_${panel.name}_${edgeName}`;
      paths[patchPathName] = {
        name: patchPathName,
        kind: 'panel_edge',
        panel: panel.name,
        fabrication: 'none',
        edge: edgeName,
        points: edgePts.map((pt) => ({ x: pt.x, y: pt.y })),
        metadata: { attachedHost: host.name, autoSynthesized: true },
      };

      const seamName = `__attach_seam_${panel.name}_${edgeName}`;
      const pitchVal = att.pitchMm ?? (isLeatherPair ? 3.85 : 2.6);
      const seamProps: Record<string, ResolvedPropertyValue> = {
        type: preferredSeamType,
        construction: 'lap',
        path_a: patchPathName,
        path_b: hostPathName,
        pitch: { value: pitchVal, dimension: 'length' },
        ...(threadName ? { thread: threadName } : {}),
      };
      const baseSeam = planner({
        seamName,
        properties: seamProps,
        pathA: paths[patchPathName],
        pathB: paths[hostPathName],
        panelA: panel,
        panelB: host,
        materialA,
        materialB,
        threads,
        extensions,
      });
      domains.add(baseSeam.craftDomain);
      seams[seamName] = {
        ...baseSeam,
        metadata: {
          ...(baseSeam.metadata ?? {}),
          autoAttached: true,
          attachedPanel: panel.name,
          hostPanel: host.name,
          attachSide: att.side,
          attachClearanceMm: att.clearanceMm,
        },
      };
    }

    att.hostPathNames = hostPathNames;
  }

  // Run plugin post-seam block compilers
  for (const [blockType, spec] of lunar.listBlockCompilers('post-seam')) {
    const blocks = grouped.get(blockType) ?? [];
    if (blocks.length > 0) {
      domains.add(spec.domain);
      spec.compile(blocks, { materials, panels, paths, seams, extensions });
    }
  }

  // Layouts
  const layouts: Record<string, CompiledLayout> = {};
  for (const block of grouped.get('layout') ?? []) {
    const props = block.properties;
    const material = requireRef(materials, props.material, `layout ${block.name}.material`);
    const rotation = oneOf(
      String(props.rotation ?? 'fixed'),
      ['fixed', 'orthogonal'] as const,
      `${block.name}.rotation`,
    );
    if (rotation === 'orthogonal' && !material.fabrication.allowedQuarterTurn) {
      throw new Error(
        `layout '${block.name}' requests orthogonal rotation but material '${material.name}' forbids quarter turns`,
      );
    }
    const materialPanels = Object.values(panels).filter((p) => p.material === material.name);
    if (materialPanels.length === 0) {
      throw new Error(`layout '${block.name}' has no panels using material '${material.name}'`);
    }
    const gap = nonNegativeLengthMm(props.gap, `${block.name}.gap`);
    const nested = planShelfLayout(materialPanels, gap, rotation === 'orthogonal');
    layouts[block.name] = {
      name: block.name,
      material: material.name,
      gap,
      rotation,
      ...nested,
    };
  }

  const bom = buildBom(parts, panels, materials, seams, hardware, closures, layouts);
  for (const warning of bom.warnings) {
    diagnostics.push({ severity: 'warning', message: warning });
  }

  return {
    schemaVersion: '2.0.0',
    project: {
      name: ast.name,
      sourceVersion: ast.version,
      units: 'mm',
      domains: [...domains].sort(),
    },
    parameters: resolvedParameters,
    simulation,
    materials,
    parts,
    threads,
    panels,
    paths,
    anchors,
    overlays,
    assemblies,
    gathers,
    placements,
    fixtures,
    seams,
    hardware,
    closures,
    layouts,
    extensions,
    bom,
    diagnostics,
  };
}

function resolveBlockProperties(
  block: AstBlock,
  parameters: Record<string, AstExpression>,
): Record<string, ResolvedPropertyValue> {
  const out: Record<string, ResolvedPropertyValue> = {};
  for (const [key, expr] of Object.entries(block.properties)) {
    out[key] = evaluateExpression(expr, parameters);
  }
  return out;
}

function compileSimulation(block: ParsedBlock): Record<string, unknown> {
  const props = block.properties;
  return {
    name: block.name,
    execution: String(props.execution ?? 'auto'),
    physicsCage: {
      targetSpacingMm:
        props.physics_spacing !== undefined
          ? positiveLengthMm(props.physics_spacing, `${block.name}.physics_spacing`)
          : null,
    },
    renderSurface: {
      subdivisions:
        props.render_subdivisions !== undefined
          ? scalarValue(props.render_subdivisions, `${block.name}.render_subdivisions`)
          : 1,
    },
  };
}

function compileMaterial(block: ParsedBlock, lunar: LunarService): ResolvedMaterial {
  const props = block.properties;
  const name = block.name;
  const hasProfile = props.profile !== undefined;
  const profileRef = hasProfile ? String(props.profile) : 'medium';
  const base = lunar.resolveMaterialProfile(profileRef);
  const overridePaths: string[] = [];

  if (props.thickness !== undefined) {
    base.mechanics.thicknessM = Number(
      (positiveLengthMm(props.thickness, `${name}.thickness`) * 0.001).toPrecision(12),
    );
    overridePaths.push('mechanics.thicknessM');
  }
  if (props.areal_density !== undefined) {
    base.mechanics.arealDensityKgM2 = expectDimension(
      props.areal_density,
      'arealDensity',
      `${name}.areal_density`,
    );
    overridePaths.push('mechanics.arealDensityKgM2');
  }
  const strainX = props.working_strain_x ?? props.stretch_x;
  const strainY = props.working_strain_y ?? props.stretch_y;
  if (strainX !== undefined) {
    base.mechanics.workingStrainX = scalarValue(strainX, `${name}.working_strain_x`);
    overridePaths.push('mechanics.workingStrainX');
  }
  if (strainY !== undefined) {
    base.mechanics.workingStrainY = scalarValue(strainY, `${name}.working_strain_y`);
    overridePaths.push('mechanics.workingStrainY');
  }
  if (props.shear !== undefined) {
    const shear = scalarValue(props.shear, `${name}.shear`);
    base.mechanics.complianceScale.shear = Math.max(0.25, shear / 0.08);
    overridePaths.push('mechanics.complianceScale.shear');
  }
  if (props.bend !== undefined) {
    const bend = scalarValue(props.bend, `${name}.bend`);
    base.mechanics.complianceScale.bend = 0.6 / Math.max(1e-6, bend);
    overridePaths.push('mechanics.complianceScale.bend');
  }
  if (props.friction !== undefined) {
    base.mechanics.frictionCoefficient = nonNegativeScalar(props.friction, `${name}.friction`);
    overridePaths.push('mechanics.frictionCoefficient');
  }
  if (props.damping !== undefined) {
    base.mechanics.damping = unitInterval(props.damping, `${name}.damping`);
    overridePaths.push('mechanics.damping');
  }
  if (props.base_color !== undefined) {
    base.appearance.baseColorFactor = parseHexColorLinear(String(props.base_color), `${name}.base_color`);
    overridePaths.push('appearance.baseColorFactor');
  }
  if (props.roughness !== undefined) {
    base.appearance.roughnessFactor = unitInterval(props.roughness, `${name}.roughness`);
    overridePaths.push('appearance.roughnessFactor');
  }
  if (props.metallic !== undefined) {
    base.appearance.metallicFactor = unitInterval(props.metallic, `${name}.metallic`);
    overridePaths.push('appearance.metallicFactor');
  }
  if (props.clearcoat !== undefined || props.clearcoat_roughness !== undefined) {
    base.appearance.clearcoat = base.appearance.clearcoat ?? {
      clearcoatFactor: 0,
      clearcoatRoughnessFactor: 0.5,
    };
    if (props.clearcoat !== undefined) {
      base.appearance.clearcoat.clearcoatFactor = unitInterval(props.clearcoat, `${name}.clearcoat`);
      overridePaths.push('appearance.clearcoat.clearcoatFactor');
    }
    if (props.clearcoat_roughness !== undefined) {
      base.appearance.clearcoat.clearcoatRoughnessFactor = unitInterval(
        props.clearcoat_roughness,
        `${name}.clearcoat_roughness`,
      );
      overridePaths.push('appearance.clearcoat.clearcoatRoughnessFactor');
    }
  }
  if (props.surface !== undefined) {
    const surfaceOptions: { textureScaleMm?: number; normalStrength?: number } = {};
    if (props.texture_scale !== undefined) {
      surfaceOptions.textureScaleMm = positiveLengthMm(props.texture_scale, `${name}.texture_scale`);
    }
    if (props.normal_strength !== undefined) {
      surfaceOptions.normalStrength = unitInterval(props.normal_strength, `${name}.normal_strength`);
    }
    const surface = lunar.resolveSurface(String(props.surface), surfaceOptions);
    if (surface.mode === 'scalar-only') {
      delete base.appearance.surface;
      overridePaths.push('appearance.surface');
    } else {
      base.appearance.surface = surface;
      overridePaths.push('appearance.surface');
    }
  } else if (
    base.appearance.surface &&
    (props.texture_scale !== undefined || props.normal_strength !== undefined)
  ) {
    const nextSurface = structuredClone(base.appearance.surface);
    if (props.texture_scale !== undefined) {
      nextSurface.textureScaleMm = positiveLengthMm(props.texture_scale, `${name}.texture_scale`);
      overridePaths.push('appearance.surface.textureScaleMm');
    }
    if (props.normal_strength !== undefined) {
      nextSurface.normalStrength = unitInterval(props.normal_strength, `${name}.normal_strength`);
      overridePaths.push('appearance.surface.normalStrength');
    }
    base.appearance.surface = nextSurface;
  }
  if (props.grain_angle !== undefined) {
    base.fabrication.grainAngleRad = expectDimension(props.grain_angle, 'angle', `${name}.grain_angle`);
    overridePaths.push('fabrication.grainAngleRad');
  }
  if (props.allow_quarter_turn !== undefined) {
    base.fabrication.allowedQuarterTurn = booleanValue(props.allow_quarter_turn, `${name}.allow_quarter_turn`);
    overridePaths.push('fabrication.allowedQuarterTurn');
  }

  const contentHash = hashCanonicalJson({
    appearance: base.appearance,
    mechanics: base.mechanics,
    fabrication: base.fabrication,
  });
  const provenanceHash = hashCanonicalJson({
    profileRef: base.profileRef,
    profileVersion: base.profileVersion,
    overridePaths,
  });
  const snapshotHash = hashCanonicalJson({ contentHash, provenanceHash });

  return {
    name,
    family: base.family,
    profileRef: base.profileRef,
    profileVersion: base.profileVersion,
    profileSource: hasProfile ? 'library-profile' : 'legacy-inline-fallback',
    snapshotHash,
    contentHash,
    provenanceHash,
    hashAlgorithm: 'fnv1a-32/canonical-json-v2',
    overridePaths,
    evidence: base.evidence,
    appearance: base.appearance,
    mechanics: base.mechanics,
    fabrication: base.fabrication,
    thickness: base.mechanics.thicknessM * 1000,
    arealDensity: base.mechanics.arealDensityKgM2,
    workingStrainX: base.mechanics.workingStrainX,
    workingStrainY: base.mechanics.workingStrainY,
    shear: 0.08 * base.mechanics.complianceScale.shear,
    bend: 0.6 / base.mechanics.complianceScale.bend,
    friction: base.mechanics.frictionCoefficient,
    temper: props.temper !== undefined ? String(props.temper) : base.feel,
  };
}

function compilePanelReinforcement(
  props: Record<string, ResolvedPropertyValue>,
  panelName: string,
): CompiledPanelReinforcement | undefined {
  if (props.reinforcement === undefined) return undefined;
  const kind = oneOf(
    String(props.reinforcement).toLowerCase(),
    ['none', 'bontex', 'salpa', 'texon', 'eva'] as const,
    `${panelName}.reinforcement`,
  );
  if (kind === 'none') return undefined;
  const spec = REINFORCEMENT_CATALOG[kind];
  const thicknessMm =
    props.reinforcement_thickness !== undefined
      ? positiveLengthMm(props.reinforcement_thickness, `${panelName}.reinforcement_thickness`)
      : spec.defaultThicknessMm;
  const thicknessRatio = Math.max(0.35, Math.min(2.5, thicknessMm / spec.defaultThicknessMm));
  const bendScale = Math.pow(thicknessRatio, 3);
  return {
    kind,
    label: spec.label,
    thicknessMm: Number(thicknessMm.toFixed(2)),
    arealDensityKgM2: Number((spec.arealDensityKgM2 * thicknessRatio).toFixed(3)),
    bendMultiplier: Number(Math.max(1, spec.bendMultiplier * bendScale).toFixed(2)),
    addedBendModulusNm: Number((spec.addedBendModulusNm * bendScale).toFixed(4)),
  };
}

const EDGE_FINISH_CATALOG: Record<
  Exclude<EdgeFinishKind, 'none' | 'raw'>,
  { label: string; defaultInsetMm: number; defaultWidthMm: number; defaultPitchMm: number }
> = {
  rolled_hem: {
    label: 'Baby Rolled Hem',
    defaultInsetMm: 6,
    defaultWidthMm: 8,
    defaultPitchMm: 2.8,
  },
  turned_hem: {
    label: 'Turned Hem Topstitch',
    defaultInsetMm: 10,
    defaultWidthMm: 12,
    defaultPitchMm: 3.6,
  },
  bias_bound: {
    label: 'Bias-Bound Edge',
    defaultInsetMm: 7,
    defaultWidthMm: 10,
    defaultPitchMm: 3.0,
  },
  overlock_hem: {
    label: 'Overlocked Edge',
    defaultInsetMm: 5,
    defaultWidthMm: 6,
    defaultPitchMm: 3.2,
  },
};

function compilePanelEdgeFinish(
  props: Record<string, ResolvedPropertyValue>,
  panelName: string,
): CompiledEdgeFinish | undefined {
  if (props.edge_finish === undefined) return undefined;
  const kind = oneOf(
    String(props.edge_finish).toLowerCase(),
    ['none', 'raw', 'rolled_hem', 'turned_hem', 'bias_bound', 'overlock_hem'] as const,
    `${panelName}.edge_finish`,
  );
  if (kind === 'none' || kind === 'raw') return undefined;
  const spec = EDGE_FINISH_CATALOG[kind];
  const insetRaw = props.edge_finish_inset ?? props.hem_inset;
  const widthRaw = props.edge_finish_width ?? props.hem_width;
  const pitchRaw = props.edge_finish_pitch ?? props.hem_pitch;
  const insetMm =
    insetRaw !== undefined
      ? positiveLengthMm(insetRaw, `${panelName}.edge_finish_inset`)
      : spec.defaultInsetMm;
  const widthMm =
    widthRaw !== undefined
      ? positiveLengthMm(widthRaw, `${panelName}.edge_finish_width`)
      : spec.defaultWidthMm;
  const pitchMm =
    pitchRaw !== undefined
      ? positiveLengthMm(pitchRaw, `${panelName}.edge_finish_pitch`)
      : spec.defaultPitchMm;
  const colorRaw = props.edge_finish_color ?? props.binding_color;
  const color =
    colorRaw !== undefined && String(colorRaw).trim().length > 0
      ? String(colorRaw).trim()
      : undefined;
  return {
    kind,
    label: spec.label,
    insetMm: Number(insetMm.toFixed(2)),
    widthMm: Number(widthMm.toFixed(2)),
    pitchMm: Number(pitchMm.toFixed(2)),
    ...(color ? { color } : {}),
  };
}

function compilePanelGussetFold(
  props: Record<string, ResolvedPropertyValue>,
  panelName: string,
): CompiledPanel['gussetFold'] | undefined {
  if (props.gusset_fold === undefined) return undefined;
  const kind = oneOf(
    String(props.gusset_fold).toLowerCase(),
    ['none', 'accordion'] as const,
    `${panelName}.gusset_fold`,
  );
  if (kind === 'none') return undefined;
  const pleatDepthMm =
    props.pleat_depth !== undefined
      ? positiveLengthMm(props.pleat_depth, `${panelName}.pleat_depth`)
      : 16;
  return { kind, pleatDepthMm: Number(pleatDepthMm.toFixed(2)) };
}

function compileBodyPlacement(
  props: Record<string, ResolvedPropertyValue>,
  panelName: string,
): PanelBodyPlacement | undefined {
  if (props.body_zone === undefined) return undefined;
  const zone = nonEmptyText(props.body_zone, `${panelName}.body_zone`);
  const offsetMm =
    props.body_offset !== undefined
      ? nonNegativeLengthMm(props.body_offset, `${panelName}.body_offset`)
      : 14;
  const wrapAngleDeg =
    props.wrap_angle !== undefined
      ? (expectDimension(props.wrap_angle, 'angle', `${panelName}.wrap_angle`) * 180) / Math.PI
      : undefined;
  const sideRaw = props.body_side !== undefined ? String(props.body_side) : 'center';
  const side = oneOf(sideRaw, ['center', 'left', 'right'] as const, `${panelName}.body_side`);
  const layerOrder =
    props.layer_order !== undefined
      ? Math.max(0, Math.round(scalarValue(props.layer_order, `${panelName}.layer_order`)))
      : 0;
  return {
    ...(props.mannequin !== undefined ? { mannequin: String(props.mannequin) } : {}),
    zone,
    ...(props.anchor_landmark !== undefined
      ? { anchorLandmark: String(props.anchor_landmark) }
      : {}),
    offsetMm,
    ...(wrapAngleDeg !== undefined ? { wrapAngleDeg } : {}),
    side,
    ...(layerOrder > 0 ? { layerOrder } : {}),
  };
}

function compileParts(
  explicitParts: Record<string, { name: string; label: string; role: string; implicit: false }>,
  panels: Record<string, CompiledPanel>,
): Record<string, CompiledPart> {
  const byPart = new Map<string, CompiledPanel[]>();
  for (const panel of Object.values(panels)) {
    const list = byPart.get(panel.part) ?? [];
    list.push(panel);
    byPart.set(panel.part, list);
  }
  for (const part of Object.values(explicitParts)) {
    if (!byPart.has(part.name)) {
      throw new Error(`part '${part.name}' must own at least one panel`);
    }
  }
  const parts: Record<string, CompiledPart> = {};
  for (const [partName, owned] of byPart.entries()) {
    const declared = explicitParts[partName];
    parts[partName] = {
      name: partName,
      label: declared?.label ?? partName,
      role: declared?.role ?? 'cut-panel',
      implicit: declared ? false : true,
      panelNames: owned.map((p) => p.name),
      materialNames: [...new Set(owned.map((p) => p.material))],
      layers: [...new Set(owned.map((p) => p.layer))],
      cutAreaMm2: owned.reduce((sum, p) => sum + p.area, 0),
    };
  }
  return parts;
}

function planShelfLayout(
  panels: CompiledPanel[],
  gap: number,
  allowQuarterTurn: boolean,
): Omit<CompiledLayout, 'name' | 'material' | 'gap' | 'rotation'> {
  const oriented = panels.map((p) => {
    const b = boundsOfPointSets([p.outline]);
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const rotate = allowQuarterTurn && h > w;
    return {
      panel: p,
      width: rotate ? h : w,
      height: rotate ? w : h,
      rotationDeg: rotate ? 90 : 0,
    };
  });
  oriented.sort((a, b) => b.height - a.height);
  const totalArea = oriented.reduce((s, item) => s + item.width * item.height, 0);
  const targetWidth = Math.max(Math.sqrt(totalArea) * 1.35, Math.max(...oriented.map((o) => o.width)));

  const rows: Array<typeof oriented> = [[]];
  let rowW = 0;
  for (const item of oriented) {
    const add = rows[rows.length - 1].length === 0 ? item.width : gap + item.width;
    if (rows[rows.length - 1].length > 0 && rowW + add > targetWidth) {
      rows.push([item]);
      rowW = item.width;
    } else {
      rows[rows.length - 1].push(item);
      rowW += add;
    }
  }

  const placements: NestingPlacement[] = [];
  let y = 0;
  let widthMm = 0;
  for (const row of rows) {
    const rowH = Math.max(...row.map((r) => r.height));
    let x = 0;
    for (const item of row) {
      placements.push({
        panel: item.panel.name,
        part: item.panel.part,
        layer: item.panel.layer,
        material: item.panel.material,
        x,
        y,
        width: item.width,
        height: item.height,
        rotationDeg: item.rotationDeg,
      });
      x += item.width + gap;
    }
    widthMm = Math.max(widthMm, x - gap);
    y += rowH + gap;
  }
  const heightMm = Math.max(0, y - gap);
  const pieceAreaMm2 = panels.reduce((sum, p) => sum + p.area, 0);
  const rectangleAreaMm2 = widthMm * heightMm;
  return {
    method: 'heuristic_shelf',
    optimality: 'shelf heuristic; verify grain and stock fit before cutting',
    pieceAreaMm2,
    bounds: {
      widthMm,
      heightMm,
      rectangleAreaMm2,
      utilization: rectangleAreaMm2 === 0 ? 0 : pieceAreaMm2 / rectangleAreaMm2,
    },
    placements,
  };
}

function buildBom(
  parts: Record<string, CompiledPart>,
  panels: Record<string, CompiledPanel>,
  materials: Record<string, ResolvedMaterial>,
  seams: Record<string, CompiledSeam>,
  hardware: Record<string, CompiledHardware>,
  closures: Record<string, CompiledClosure>,
  layouts: Record<string, CompiledLayout>,
): CompiledBom {
  const panelItems = Object.values(panels).map((panel) => ({
    panel: panel.name,
    part: panel.part,
    layer: panel.layer,
    material: panel.material,
    family: materials[panel.material].family,
    thickness: materials[panel.material].thickness,
    areaMm2: panel.area,
    ...(panel.reinforcement ? { reinforcement: panel.reinforcement.kind } : {}),
  }));
  const partItems = Object.values(parts).map((part) => ({
    part: part.name,
    label: part.label,
    role: part.role,
    implicit: part.implicit,
    panels: [...part.panelNames],
    materials: [...part.materialNames],
    layers: [...part.layers],
    cutAreaMm2: part.cutAreaMm2,
  }));
  const materialItems = Object.values(materials)
    .map((material) => ({
      material,
      panels: Object.values(panels).filter((p) => p.material === material.name),
    }))
    .filter((item) => item.panels.length > 0)
    .map(({ material, panels: matPanels }) => {
      const bounds = boundsOfPointSets(matPanels.map((p) => p.outline));
      const widthMm = bounds.maxX - bounds.minX;
      const heightMm = bounds.maxY - bounds.minY;
      const rectangleAreaMm2 = widthMm * heightMm;
      const pieceAreaMm2 = matPanels.reduce((s, p) => s + p.area, 0);
      return {
        material: material.name,
        family: material.family,
        thickness: material.thickness,
        panels: matPanels.map((p) => p.name),
        parts: [...new Set(matPanels.map((p) => p.part))],
        pieceAreaMm2,
        layoutBounds: {
          ...bounds,
          widthMm,
          heightMm,
          rectangleAreaMm2,
          utilization: rectangleAreaMm2 === 0 ? 0 : pieceAreaMm2 / rectangleAreaMm2,
        },
        recommendedLayouts: Object.values(layouts)
          .filter((l) => l.material === material.name)
          .map((l) => l.name),
      };
    });

  const threadItems = Object.values(seams).map((seam) => {
    const holePairs = Number(seam.plan.countPerPanel ?? 0);
    const holesTotal = Number(seam.plan.totalHoleCount ?? 0);
    return {
      seam: seam.name,
      type: seam.type,
      thread: seam.thread ?? null,
      segments: seam.threadEstimate.count,
      lengthMm: seam.threadEstimate.length,
      holePairs,
      holesTotal,
    };
  });

  const cutAreaMm2 = panelItems.reduce((sum, item) => sum + item.areaMm2, 0);
  const warnings = Object.values(seams)
    .filter((seam) => !seam.withinTolerance)
    .map((seam) => `Seam '${seam.name}' exceeds pitch/ease tolerance`);

  const hardwareGroupMap = new Map<
    string,
    {
      kind: HardwareKind;
      finish: string;
      diameterMm: number;
      holeDiameterMm: number;
      count: number;
      items: string[];
    }
  >();
  for (const hw of Object.values(hardware)) {
    const key = `${hw.kind}:${hw.finish}:${hw.diameterMm}:${hw.holeDiameterMm}`;
    const cur = hardwareGroupMap.get(key);
    if (cur) {
      cur.count += 1;
      cur.items.push(hw.name);
    } else {
      hardwareGroupMap.set(key, {
        kind: hw.kind,
        finish: hw.finish,
        diameterMm: hw.diameterMm,
        holeDiameterMm: hw.holeDiameterMm,
        count: 1,
        items: [hw.name],
      });
    }
  }
  const hardwareBom = [...hardwareGroupMap.values()];

  const closureGroupMap = new Map<
    string,
    {
      kind: ClosureKind;
      finish: string;
      diameterMm: number;
      holdingForceN: number;
      count: number;
      items: string[];
    }
  >();
  for (const cl of Object.values(closures)) {
    const key = `${cl.kind}:${cl.finish}:${cl.diameterMm}:${cl.holdingForceN}`;
    const cur = closureGroupMap.get(key);
    if (cur) {
      cur.count += 1;
      cur.items.push(cl.name);
    } else {
      closureGroupMap.set(key, {
        kind: cl.kind,
        finish: cl.finish,
        diameterMm: cl.diameterMm,
        holdingForceN: cl.holdingForceN,
        count: 1,
        items: [cl.name],
      });
    }
  }
  const closuresBom = [...closureGroupMap.values()];

  const reinforcementGroupMap = new Map<
    string,
    {
      kind: Exclude<PanelReinforcementKind, 'none'>;
      label: string;
      thicknessMm: number;
      panels: string[];
      areaMm2: number;
    }
  >();
  let reinforcementAreaMm2 = 0;
  for (const panel of Object.values(panels)) {
    const r = panel.reinforcement;
    if (!r) continue;
    reinforcementAreaMm2 += panel.area;
    const key = `${r.kind}:${r.thicknessMm}`;
    const cur = reinforcementGroupMap.get(key);
    if (cur) {
      cur.panels.push(panel.name);
      cur.areaMm2 += panel.area;
    } else {
      reinforcementGroupMap.set(key, {
        kind: r.kind,
        label: r.label,
        thicknessMm: r.thicknessMm,
        panels: [panel.name],
        areaMm2: panel.area,
      });
    }
  }
  const reinforcementsBom = [...reinforcementGroupMap.values()];

  return {
    parts: partItems,
    panels: panelItems,
    materials: materialItems,
    cutAreaMm2,
    leatherAreaMm2: cutAreaMm2,
    thread: threadItems,
    holesTotal: threadItems.reduce((sum, item) => sum + item.holesTotal, 0),
    hardware: hardwareBom,
    hardwareTotal: Object.keys(hardware).length,
    closures: closuresBom,
    closuresTotal: Object.keys(closures).length,
    reinforcements: reinforcementsBom,
    reinforcementAreaMm2,
    warnings,
  };
}

function requireRef<T>(collection: Record<string, T>, raw: unknown, label: string): T {
  const key = nonEmptyText(raw, label);
  const found = collection[key];
  if (!found) throw new Error(`${label} references unknown '${key}'`);
  return found;
}

function nonEmptyText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty identifier or string`);
  }
  return value;
}

function nonNegativeScalar(value: unknown, label: string): number {
  const n = scalarValue(value, label);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be non-negative`);
  return n;
}

function unitInterval(value: unknown, label: string): number {
  const n = scalarValue(value, label);
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`${label} must be between zero and one`);
  }
  return n;
}

function booleanValue(value: unknown, label: string): boolean {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error(`${label} must be true or false`);
}

function oneOf<T extends string>(value: string, allowed: readonly T[], label: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`${label} must be one of ${allowed.join(', ')}, got '${value}'`);
  }
  return value as T;
}

function parseHexColorLinear(value: string, label: string): [number, number, number, number] {
  if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(value)) {
    throw new Error(`${label} must be a quoted #RRGGBB or #RRGGBBAA color`);
  }
  const chunks = value.slice(1).match(/.{2}/g)!;
  const channels = chunks.map((hex) => Number.parseInt(hex, 16) / 255);
  const alpha = channels.length === 4 ? channels.pop()! : 1;
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [toLinear(channels[0]), toLinear(channels[1]), toLinear(channels[2]), alpha];
}
