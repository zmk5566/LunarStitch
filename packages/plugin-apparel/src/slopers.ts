import {
  dedupeAdjacent,
  nonNegativeLengthMm,
  offsetPolygon,
  positiveLengthMm,
  sampleCubicBezier,
  type Point2D,
  type ResolvedPropertyValue,
  type ShapeCompileResult,
} from '@lunarstitch/core';

function optLength(
  props: Record<string, ResolvedPropertyValue>,
  key: string,
  fallback: number,
  panelName: string,
): number {
  return props[key] !== undefined ? positiveLengthMm(props[key], `${panelName}.${key}`) : fallback;
}

function optSeamAllowance(
  props: Record<string, ResolvedPropertyValue>,
  panelName: string,
  fallback = 12,
): number {
  return props.seam_allowance !== undefined
    ? nonNegativeLengthMm(props.seam_allowance, `${panelName}.seam_allowance`)
    : fallback;
}

/**
 * Generates a full symmetric front or back bodice block with smooth cubic
 * Bézier neckline, sloping shoulders, curved armholes, and waist shaping.
 * Returns both the inner sew contour (`sewOutline`) and outer cut contour
 * (`outline`, offset outward by `seamAllowanceMm`).
 */
export function buildBodiceBlock(
  kind: 'front' | 'back',
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const width = positiveLengthMm(props.width, `${panelName}.width`); // chest width across panel
  const height = positiveLengthMm(props.height, `${panelName}.height`); // waist to high-point shoulder
  const waistWidth = optLength(props, 'waist_width', width * 0.84, panelName);
  const shoulderWidth = optLength(props, 'shoulder_width', width * 0.88, panelName);
  const neckWidth = optLength(props, 'neck_width', width * 0.34, panelName);
  const neckDrop = optLength(
    props,
    'neck_drop',
    kind === 'front' ? height * 0.19 : height * 0.06,
    panelName,
  );
  const shoulderDrop = optLength(props, 'shoulder_drop', height * 0.085, panelName);
  const armholeDepth = optLength(props, 'armhole_depth', height * 0.47, panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 12);

  const cx = x + width / 2;
  const halfW = width / 2;
  const halfWaist = waistWidth / 2;
  const halfShoulder = shoulderWidth / 2;
  const halfNeck = neckWidth / 2;

  const yWaist = y;
  const yArmhole = y + height - armholeDepth;
  const yShoulderTip = y + height - shoulderDrop;
  const yHps = y + height; // High Point Shoulder
  const yNeckCenter = yHps - neckDrop;

  // Build CCW sew contour starting from bottom-left waist corner
  const pWaistL: Point2D = { x: cx - halfWaist, y: yWaist };
  const pWaistR: Point2D = { x: cx + halfWaist, y: yWaist };
  const pUnderarmR: Point2D = { x: cx + halfW, y: yArmhole };
  const pShoulderR: Point2D = { x: cx + halfShoulder, y: yShoulderTip };
  const pNeckR: Point2D = { x: cx + halfNeck, y: yHps };
  const pNeckL: Point2D = { x: cx - halfNeck, y: yHps };
  const pShoulderL: Point2D = { x: cx - halfShoulder, y: yShoulderTip };
  const pUnderarmL: Point2D = { x: cx - halfW, y: yArmhole };

  const hemEdge: Point2D[] = [pWaistL, pWaistR];
  const sideRight = sampleCubicBezier(
    {
      p0: pWaistR,
      c1: { x: cx + halfWaist + (halfW - halfWaist) * 0.4, y: yWaist + (yArmhole - yWaist) * 0.38 },
      c2: { x: cx + halfW, y: yWaist + (yArmhole - yWaist) * 0.72 },
      p3: pUnderarmR,
    },
    10,
  );
  const armholeInset = kind === 'front' ? halfW * 0.22 : halfW * 0.14;
  const armholeRight = sampleCubicBezier(
    {
      p0: pUnderarmR,
      c1: { x: cx + halfW - armholeInset * 0.9, y: yArmhole + (yShoulderTip - yArmhole) * 0.28 },
      c2: { x: cx + halfShoulder - armholeInset * 0.45, y: yArmhole + (yShoulderTip - yArmhole) * 0.65 },
      p3: pShoulderR,
    },
    14,
  );
  const shoulderRight: Point2D[] = [pShoulderR, pNeckR];
  const neckline = sampleCubicBezier(
    {
      p0: pNeckR,
      c1: { x: cx + halfNeck * 0.55, y: yNeckCenter },
      c2: { x: cx - halfNeck * 0.55, y: yNeckCenter },
      p3: pNeckL,
    },
    14,
  );
  const shoulderLeft: Point2D[] = [pNeckL, pShoulderL];
  const armholeLeft = sampleCubicBezier(
    {
      p0: pShoulderL,
      c1: { x: cx - halfShoulder + armholeInset * 0.45, y: yArmhole + (yShoulderTip - yArmhole) * 0.65 },
      c2: { x: cx - halfW + armholeInset * 0.9, y: yArmhole + (yShoulderTip - yArmhole) * 0.28 },
      p3: pUnderarmL,
    },
    14,
  );
  const sideLeft = sampleCubicBezier(
    {
      p0: pUnderarmL,
      c1: { x: cx - halfW, y: yWaist + (yArmhole - yWaist) * 0.72 },
      c2: { x: cx - halfWaist - (halfW - halfWaist) * 0.4, y: yWaist + (yArmhole - yWaist) * 0.38 },
      p3: pWaistL,
    },
    10,
  );

  const sewOutline = dedupeAdjacent([
    ...hemEdge,
    ...sideRight.slice(1),
    ...armholeRight.slice(1),
    ...shoulderRight.slice(1),
    ...neckline.slice(1),
    ...shoulderLeft.slice(1),
    ...armholeLeft.slice(1),
    ...sideLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      waist: hemEdge,
      hem: hemEdge,
      side_right: sideRight,
      armhole_right: armholeRight,
      shoulder_right: shoulderRight,
      neckline,
      shoulder_left: shoulderLeft,
      armhole_left: armholeLeft,
      side_left: sideLeft,
    },
    metadata: {
      sloper: `bodice_${kind}`,
      waistWidth,
      shoulderWidth,
      neckWidth,
      neckDrop,
      armholeDepth,
    },
  };
}

/**
 * Generates a true split left or right front shirt/jacket bodice half with a
 * straight vertical Center-Front button placket edge (`center_front`) and a
 * C1-horizontal half-neckline so `bodice_front_left` + `bodice_front_right`
 * zip seamlessly down Center Front into an authentic button-front garment.
 *
 * Orientation (face-up 2D front pattern facing the viewer):
 * - `side = 'left'`  (wearer's left front):  2D right half — `center_front` on 2D left, armhole/side on 2D right.
 * - `side = 'right'` (wearer's right front): 2D left half  — `center_front` on 2D right, armhole/side on 2D left.
 */
export function buildSplitBodiceFront(
  side: 'left' | 'right',
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const halfW = positiveLengthMm(props.width, `${panelName}.width`); // half-front chest width (from CF to side)
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const placketOverlapMm =
    props.placket_overlap !== undefined
      ? nonNegativeLengthMm(props.placket_overlap, `${panelName}.placket_overlap`)
      : 0;
  const waistW = optLength(props, 'waist_width', halfW * 0.9, panelName);
  const shoulderW = optLength(props, 'shoulder_width', halfW * 0.86, panelName);
  const neckW = optLength(props, 'neck_width', halfW * 0.31, panelName);
  const neckDrop = optLength(props, 'neck_drop', height * 0.16, panelName);
  const shoulderDrop = optLength(props, 'shoulder_drop', height * 0.085, panelName);
  const armholeDepth = optLength(props, 'armhole_depth', height * 0.47, panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 12);

  const totalW = halfW + placketOverlapMm;
  const yWaist = y;
  const yArmhole = y + height - armholeDepth;
  const yShoulderTip = y + height - shoulderDrop;
  const yHps = y + height;
  const yNeckCf = yHps - neckDrop;
  const armholeInset = halfW * 0.22;

  if (side === 'left') {
    // Wearer's left front = 2D right half: outer placket edge at x, anatomical CF line at x + placketOverlapMm
    const placketEdgeX = x;
    const cfX = x + placketOverlapMm;
    const pWaistCf: Point2D = { x: placketEdgeX, y: yWaist };
    const pWaistOut: Point2D = { x: cfX + waistW, y: yWaist };
    const pUnderarm: Point2D = { x: cfX + halfW, y: yArmhole };
    const pShoulderOut: Point2D = { x: cfX + shoulderW, y: yShoulderTip };
    const pNeckTop: Point2D = { x: cfX + neckW, y: yHps };
    const pNeckCf: Point2D = { x: cfX, y: yNeckCf };
    const pNeckPlacket: Point2D = { x: placketEdgeX, y: yNeckCf };

    const hemEdge: Point2D[] = [pWaistCf, pWaistOut];
    const sideEdge = sampleCubicBezier(
      {
        p0: pWaistOut,
        c1: { x: cfX + waistW + (halfW - waistW) * 0.4, y: yWaist + (yArmhole - yWaist) * 0.38 },
        c2: { x: cfX + halfW, y: yWaist + (yArmhole - yWaist) * 0.72 },
        p3: pUnderarm,
      },
      10,
    );
    const armholeEdge = sampleCubicBezier(
      {
        p0: pUnderarm,
        c1: { x: cfX + halfW - armholeInset * 0.9, y: yArmhole + (yShoulderTip - yArmhole) * 0.28 },
        c2: { x: cfX + shoulderW - armholeInset * 0.45, y: yArmhole + (yShoulderTip - yArmhole) * 0.65 },
        p3: pShoulderOut,
      },
      14,
    );
    const shoulderEdge: Point2D[] = [pShoulderOut, pNeckTop];
    const necklineCurve = sampleCubicBezier(
      {
        p0: pNeckTop,
        c1: { x: cfX + neckW * 0.85, y: yNeckCf + (yHps - yNeckCf) * 0.22 },
        c2: { x: cfX + neckW * 0.45, y: yNeckCf },
        p3: pNeckCf,
      },
      12,
    );
    const necklineEdge: Point2D[] =
      placketOverlapMm > 0 ? [...necklineCurve, pNeckPlacket] : necklineCurve;
    const cfEdge: Point2D[] = [pNeckPlacket, pWaistCf];

    const sewOutline = dedupeAdjacent([
      ...hemEdge,
      ...sideEdge.slice(1),
      ...armholeEdge.slice(1),
      ...shoulderEdge.slice(1),
      ...necklineEdge.slice(1),
      ...cfEdge.slice(1, -1),
    ]);
    const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

    return {
      width: totalW,
      height,
      outline,
      sewOutline,
      seamAllowanceMm,
      namedEdges: {
        waist: hemEdge,
        hem: hemEdge,
        side: sideEdge,
        side_right: sideEdge,
        armhole: armholeEdge,
        armhole_right: armholeEdge,
        shoulder: shoulderEdge,
        shoulder_right: shoulderEdge,
        neckline: necklineEdge,
        center_front: cfEdge,
      },
      metadata: {
        sloper: 'bodice_front_left',
        splitSide: 'left',
        placketOverlapMm,
        waistWidth: waistW + placketOverlapMm,
        shoulderWidth: shoulderW,
        neckWidth: neckW,
        neckDrop,
        armholeDepth,
      },
    };
  }

  // Wearer's right front = 2D left half: outer side at x, anatomical CF line at x + halfW, placket edge at x + totalW
  const cfX = x + halfW;
  const placketEdgeX = x + totalW;
  const pWaistOut: Point2D = { x: cfX - waistW, y: yWaist };
  const pWaistCf: Point2D = { x: placketEdgeX, y: yWaist };
  const pNeckPlacket: Point2D = { x: placketEdgeX, y: yNeckCf };
  const pNeckCf: Point2D = { x: cfX, y: yNeckCf };
  const pNeckTop: Point2D = { x: cfX - neckW, y: yHps };
  const pShoulderOut: Point2D = { x: cfX - shoulderW, y: yShoulderTip };
  const pUnderarm: Point2D = { x: cfX - halfW, y: yArmhole };

  const hemEdge: Point2D[] = [pWaistOut, pWaistCf];
  const cfEdge: Point2D[] = [pWaistCf, pNeckPlacket];
  const necklineCurve = sampleCubicBezier(
    {
      p0: pNeckCf,
      c1: { x: cfX - neckW * 0.45, y: yNeckCf },
      c2: { x: cfX - neckW * 0.85, y: yNeckCf + (yHps - yNeckCf) * 0.22 },
      p3: pNeckTop,
    },
    12,
  );
  const necklineEdge: Point2D[] =
    placketOverlapMm > 0 ? [pNeckPlacket, ...necklineCurve] : necklineCurve;
  const shoulderEdge: Point2D[] = [pNeckTop, pShoulderOut];
  const armholeEdge = sampleCubicBezier(
    {
      p0: pShoulderOut,
      c1: { x: cfX - shoulderW + armholeInset * 0.45, y: yArmhole + (yShoulderTip - yArmhole) * 0.65 },
      c2: { x: cfX - halfW + armholeInset * 0.9, y: yArmhole + (yShoulderTip - yArmhole) * 0.28 },
      p3: pUnderarm,
    },
    14,
  );
  const sideEdge = sampleCubicBezier(
    {
      p0: pUnderarm,
      c1: { x: cfX - halfW, y: yWaist + (yArmhole - yWaist) * 0.72 },
      c2: { x: cfX - waistW - (halfW - waistW) * 0.4, y: yWaist + (yArmhole - yWaist) * 0.38 },
      p3: pWaistOut,
    },
    10,
  );

  const sewOutline = dedupeAdjacent([
    ...hemEdge,
    ...cfEdge.slice(1),
    ...necklineEdge.slice(1),
    ...shoulderEdge.slice(1),
    ...armholeEdge.slice(1),
    ...sideEdge.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width: totalW,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      waist: hemEdge,
      hem: hemEdge,
      center_front: cfEdge,
      neckline: necklineEdge,
      shoulder: shoulderEdge,
      shoulder_left: shoulderEdge,
      armhole: armholeEdge,
      armhole_left: armholeEdge,
      side: sideEdge,
      side_left: sideEdge,
    },
    metadata: {
      sloper: 'bodice_front_right',
      splitSide: 'right',
      placketOverlapMm,
      waistWidth: waistW + placketOverlapMm,
      shoulderWidth: shoulderW,
      neckWidth: neckW,
      neckDrop,
      armholeDepth,
    },
  };
}

/**
 * Generates an A-line / straight / flared skirt panel with curved waist & swept hem.
 */
export function buildSkirtPanel(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const hemWidth = positiveLengthMm(props.width, `${panelName}.width`);
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const waistWidth = optLength(props, 'waist_width', hemWidth * 0.62, panelName);
  const hipWidth = optLength(props, 'hip_width', Math.max(waistWidth * 1.24, hemWidth * 0.82), panelName);
  const hipDrop = optLength(props, 'hip_drop', Math.min(height * 0.35, 195), panelName);
  const waistDrop = props.waist_curve !== undefined ? nonNegativeLengthMm(props.waist_curve, `${panelName}.waist_curve`) : 12;
  const hemLift = props.hem_curve !== undefined ? nonNegativeLengthMm(props.hem_curve, `${panelName}.hem_curve`) : 14;
  const seamAllowanceMm = optSeamAllowance(props, panelName, 12);

  const cx = x + hemWidth / 2;
  const halfHem = hemWidth / 2;
  const halfHip = hipWidth / 2;
  const halfWaist = waistWidth / 2;

  const yHemCenter = y;
  const yHemSide = y + hemLift;
  const yWaistSide = y + height;
  const yWaistCenter = y + height - waistDrop;
  const yHip = y + height - hipDrop;

  const pHemL: Point2D = { x: cx - halfHem, y: yHemSide };
  const pHemR: Point2D = { x: cx + halfHem, y: yHemSide };
  const pWaistR: Point2D = { x: cx + halfWaist, y: yWaistSide };
  const pWaistL: Point2D = { x: cx - halfWaist, y: yWaistSide };

  const hem = sampleCubicBezier(
    {
      p0: pHemL,
      c1: { x: cx - halfHem * 0.45, y: yHemCenter },
      c2: { x: cx + halfHem * 0.45, y: yHemCenter },
      p3: pHemR,
    },
    14,
  );
  const sideRight = sampleCubicBezier(
    {
      p0: pHemR,
      c1: { x: cx + halfHip + (halfHem - halfHip) * 0.35, y: yHemSide + (yHip - yHemSide) * 0.5 },
      c2: { x: cx + halfHip, y: yHip + (yWaistSide - yHip) * 0.3 },
      p3: pWaistR,
    },
    14,
  );
  const waist = sampleCubicBezier(
    {
      p0: pWaistR,
      c1: { x: cx + halfWaist * 0.45, y: yWaistCenter },
      c2: { x: cx - halfWaist * 0.45, y: yWaistCenter },
      p3: pWaistL,
    },
    14,
  );
  const sideLeft = sampleCubicBezier(
    {
      p0: pWaistL,
      c1: { x: cx - halfHip, y: yHip + (yWaistSide - yHip) * 0.3 },
      c2: { x: cx - halfHip - (halfHem - halfHip) * 0.35, y: yHemSide + (yHip - yHemSide) * 0.5 },
      p3: pHemL,
    },
    14,
  );

  const sewOutline = dedupeAdjacent([
    ...hem,
    ...sideRight.slice(1),
    ...waist.slice(1),
    ...sideLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width: hemWidth,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      hem,
      side_right: sideRight,
      waist,
      side_left: sideLeft,
    },
    metadata: {
      sloper: 'skirt_panel',
      waistWidth,
      hipWidth,
      hemWidth,
      hipDrop,
    },
  };
}

/**
 * Generates a set-in sleeve block with bell-curve sleeve cap & tapered cuff.
 */
export function buildSleevePanel(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const bicepWidth = positiveLengthMm(props.width, `${panelName}.width`);
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const cuffWidth = optLength(props, 'cuff_width', bicepWidth * 0.68, panelName);
  const capHeight = optLength(props, 'cap_height', Math.min(height * 0.36, 145), panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 12);

  const cx = x + bicepWidth / 2;
  const halfBicep = bicepWidth / 2;
  const halfCuff = cuffWidth / 2;
  const yBicep = y + height - capHeight;
  const yCrown = y + height;

  const pCuffL: Point2D = { x: cx - halfCuff, y };
  const pCuffR: Point2D = { x: cx + halfCuff, y };
  const pBicepR: Point2D = { x: cx + halfBicep, y: yBicep };
  const pCrown: Point2D = { x: cx, y: yCrown };
  const pBicepL: Point2D = { x: cx - halfBicep, y: yBicep };

  const cuff: Point2D[] = [pCuffL, pCuffR];
  const underarmRight: Point2D[] = [pCuffR, pBicepR];
  const capRight = sampleCubicBezier(
    {
      p0: pBicepR,
      c1: { x: cx + halfBicep * 0.62, y: yBicep + capHeight * 0.15 },
      c2: { x: cx + halfBicep * 0.42, y: yCrown },
      p3: pCrown,
    },
    12,
  );
  const capLeft = sampleCubicBezier(
    {
      p0: pCrown,
      c1: { x: cx - halfBicep * 0.42, y: yCrown },
      c2: { x: cx - halfBicep * 0.62, y: yBicep + capHeight * 0.15 },
      p3: pBicepL,
    },
    12,
  );
  const underarmLeft: Point2D[] = [pBicepL, pCuffL];
  const sleeveCap = dedupeAdjacent([...capRight, ...capLeft.slice(1)]);

  const sewOutline = dedupeAdjacent([
    ...cuff,
    ...underarmRight.slice(1),
    ...sleeveCap.slice(1),
    ...underarmLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width: bicepWidth,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      cuff,
      underarm_right: underarmRight,
      cap_right: capRight,
      cap_left: capLeft,
      sleeve_cap: sleeveCap,
      underarm_left: underarmLeft,
    },
    metadata: { sloper: 'sleeve_panel', bicepWidth, cuffWidth, capHeight },
  };
}

/**
 * Generates an authentic tailored canine coat saddle panel (`dog_coat_back`):
 * - Curved front neckline (`neck`) ready to join `dog_collar.neck_seam`
 * - Front chest wrap wings (`front_left` / `front_right`) framing the brisket
 * - Tailored flank edges (`side_left` / `side_right`) with dedicated mid-flank belly-strap join segments
 * - Smooth rounded couture rump hem (`rump_hem`) clearing a curled Shiba tail cleanly
 */
export function buildDogCoatBack(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const width = positiveLengthMm(props.width, `${panelName}.width`);
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const neckWidth = optLength(props, 'neck_width', width * 0.44, panelName);
  const neckDrop = optLength(props, 'neck_drop', Math.min(height * 0.14, 48), panelName);
  const rumpWidth = optLength(props, 'rump_width', width * 0.84, panelName);
  const frontShoulderWidth = optLength(props, 'front_width', width * 0.88, panelName);
  const strapWidth = optLength(props, 'strap_width', 68, panelName);
  const strapCenterY = optLength(props, 'strap_y', height * 0.54, panelName);
  const chestTabHeight = optLength(props, 'chest_tab_height', 0, panelName);
  const frontWrapLen = optLength(props, 'front_wrap_len', 0, panelName);
  const frontWrapWidth = optLength(props, 'front_wrap_width', 66, panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 10);

  const cx = x + width / 2;
  const halfW = width / 2;
  const halfRump = rumpWidth / 2;
  const hasFrontWrap = frontWrapLen > 10;
  const halfNeck = Math.min(halfW - 36, neckWidth / 2);
  const effWrapW = hasFrontWrap ? Math.min(frontWrapWidth, Math.max(36, halfW - halfNeck - 10)) : 0;
  const halfFront = hasFrontWrap ? halfNeck + effWrapW : frontShoulderWidth / 2;

  const yRump = y;
  const yRumpCorner = y + Math.min(height * 0.22, 82);
  const yStrapBot = y + Math.max(yRumpCorner - y + 12, strapCenterY - strapWidth * 0.5);
  const yStrapTop = yStrapBot + strapWidth;
  const hasChestTab = !hasFrontWrap && chestTabHeight > 1;
  const yFrontTop = hasFrontWrap
    ? y + height - 18
    : hasChestTab
      ? y + height - Math.min(height * 0.05, 16)
      : y + height - Math.min(height * 0.14, 52);
  const yTop = y + height;
  const maxChestTab = Math.max(24, halfFront - halfNeck - 16);
  const effChestTab = hasChestTab ? Math.min(chestTabHeight, maxChestTab) : 0;

  const pRumpL: Point2D = { x: cx - halfRump, y: yRumpCorner };
  const pRumpR: Point2D = { x: cx + halfRump, y: yRumpCorner };
  const pStrapBotR: Point2D = { x: cx + halfW, y: yStrapBot };
  const pStrapTopR: Point2D = { x: cx + halfW, y: yStrapTop };
  const pFrontTopR: Point2D = { x: cx + halfFront, y: yFrontTop };
  const pChestTopR: Point2D = { x: cx + halfFront - effChestTab, y: yFrontTop };
  const pNeckR: Point2D = { x: cx + halfNeck, y: yTop };
  const pNeckL: Point2D = { x: cx - halfNeck, y: yTop };
  const pChestTopL: Point2D = { x: cx - halfFront + effChestTab, y: yFrontTop };
  const pFrontTopL: Point2D = { x: cx - halfFront, y: yFrontTop };
  const pStrapTopL: Point2D = { x: cx - halfW, y: yStrapTop };
  const pStrapBotL: Point2D = { x: cx - halfW, y: yStrapBot };

  // Smooth rounded couture rump hem (bottom, left -> right)
  const rumpHem = sampleCubicBezier(
    {
      p0: pRumpL,
      c1: { x: cx - halfRump * 0.65, y: yRump },
      c2: { x: cx + halfRump * 0.65, y: yRump },
      p3: pRumpR,
    },
    18,
  );

  // Right flank: rear sweep -> strap attachment zone -> smooth front flank sweep
  const sideRightRear = sampleCubicBezier(
    {
      p0: pRumpR,
      c1: { x: cx + halfRump + (halfW - halfRump) * 0.55, y: yRumpCorner + (yStrapBot - yRumpCorner) * 0.45 },
      c2: { x: cx + halfW, y: yStrapBot - 16 },
      p3: pStrapBotR,
    },
    8,
  );
  const strapRight: Point2D[] = [pStrapBotR, pStrapTopR];
  const sideRightFront = sampleCubicBezier(
    {
      p0: pStrapTopR,
      c1: { x: cx + halfW, y: yStrapTop + (yFrontTop - yStrapTop) * 0.55 },
      c2: { x: cx + halfFront + (halfW - halfFront) * 0.25, y: yFrontTop - 16 },
      p3: pFrontTopR,
    },
    10,
  );
  const sideRight = dedupeAdjacent([
    ...sideRightRear,
    ...strapRight.slice(1),
    ...sideRightFront.slice(1),
  ]);

  // Right front shoulder / integrated Barbour front chest wrap lobe
  const chestRight: Point2D[] = hasChestTab ? [pFrontTopR, pChestTopR] : [pFrontTopR, pNeckR];
  let frontRight: Point2D[];
  if (hasFrontWrap) {
    const yTip = yTop + frontWrapLen;
    const tipR = Math.min(effWrapW * 0.46, frontWrapLen * 0.4);
    const pOutMidR: Point2D = { x: cx + halfFront, y: yTip - tipR };
    const pInMidR: Point2D = { x: cx + halfNeck + 3, y: yTip - tipR };
    const outRise = sampleCubicBezier(
      {
        p0: pFrontTopR,
        c1: { x: cx + halfFront, y: yFrontTop + (pOutMidR.y - yFrontTop) * 0.35 },
        c2: { x: cx + halfFront, y: yFrontTop + (pOutMidR.y - yFrontTop) * 0.7 },
        p3: pOutMidR,
      },
      7,
    );
    const tipCurve = sampleCubicBezier(
      {
        p0: pOutMidR,
        c1: { x: cx + halfFront, y: yTip + 4 },
        c2: { x: cx + halfNeck + 3, y: yTip + 4 },
        p3: pInMidR,
      },
      10,
    );
    const inDrop = sampleCubicBezier(
      {
        p0: pInMidR,
        c1: { x: cx + halfNeck + 3, y: yTop + (pInMidR.y - yTop) * 0.65 },
        c2: { x: cx + halfNeck + 1, y: yTop + (pInMidR.y - yTop) * 0.3 },
        p3: pNeckR,
      },
      6,
    );
    frontRight = dedupeAdjacent([...outRise, ...tipCurve.slice(1), ...inDrop.slice(1)]);
  } else if (hasChestTab) {
    frontRight = dedupeAdjacent([
      ...chestRight,
      ...sampleCubicBezier(
        {
          p0: pChestTopR,
          c1: { x: cx + halfFront - effChestTab - 10, y: yTop - 2 },
          c2: { x: cx + halfNeck + 14, y: yTop },
          p3: pNeckR,
        },
        8,
      ).slice(1),
    ]);
  } else {
    frontRight = sampleCubicBezier(
      {
        p0: pFrontTopR,
        c1: { x: cx + halfFront - 6, y: yTop - 8 },
        c2: { x: cx + halfNeck + 26, y: yTop + 2 },
        p3: pNeckR,
      },
      12,
    );
  }

  // Concave curved collar neckline (right -> left)
  const neck = sampleCubicBezier(
    {
      p0: pNeckR,
      c1: { x: cx + halfNeck * 0.55, y: yTop - neckDrop },
      c2: { x: cx - halfNeck * 0.55, y: yTop - neckDrop },
      p3: pNeckL,
    },
    14,
  );

  // Left front shoulder / integrated Barbour front chest wrap lobe
  const chestLeft: Point2D[] = hasChestTab ? [pChestTopL, pFrontTopL] : [pNeckL, pFrontTopL];
  let frontLeft: Point2D[];
  if (hasFrontWrap) {
    const yTip = yTop + frontWrapLen;
    const tipR = Math.min(effWrapW * 0.46, frontWrapLen * 0.4);
    const pInMidL: Point2D = { x: cx - halfNeck - 3, y: yTip - tipR };
    const pOutMidL: Point2D = { x: cx - halfFront, y: yTip - tipR };
    const inRise = sampleCubicBezier(
      {
        p0: pNeckL,
        c1: { x: cx - halfNeck - 1, y: yTop + (pInMidL.y - yTop) * 0.3 },
        c2: { x: cx - halfNeck - 3, y: yTop + (pInMidL.y - yTop) * 0.65 },
        p3: pInMidL,
      },
      6,
    );
    const tipCurve = sampleCubicBezier(
      {
        p0: pInMidL,
        c1: { x: cx - halfNeck - 3, y: yTip + 4 },
        c2: { x: cx - halfFront, y: yTip + 4 },
        p3: pOutMidL,
      },
      10,
    );
    const outDrop = sampleCubicBezier(
      {
        p0: pOutMidL,
        c1: { x: cx - halfFront, y: yFrontTop + (pOutMidL.y - yFrontTop) * 0.7 },
        c2: { x: cx - halfFront, y: yFrontTop + (pOutMidL.y - yFrontTop) * 0.35 },
        p3: pFrontTopL,
      },
      7,
    );
    frontLeft = dedupeAdjacent([...inRise, ...tipCurve.slice(1), ...outDrop.slice(1)]);
  } else if (hasChestTab) {
    frontLeft = dedupeAdjacent([
      ...sampleCubicBezier(
        {
          p0: pNeckL,
          c1: { x: cx - halfNeck - 14, y: yTop },
          c2: { x: cx - halfFront + effChestTab + 10, y: yTop - 2 },
          p3: pChestTopL,
        },
        8,
      ),
      ...chestLeft.slice(1),
    ]);
  } else {
    frontLeft = sampleCubicBezier(
      {
        p0: pNeckL,
        c1: { x: cx - halfNeck - 26, y: yTop + 2 },
        c2: { x: cx - halfFront + 6, y: yTop - 8 },
        p3: pFrontTopL,
      },
      12,
    );
  }

  // Left flank (front -> strap -> rear in CCW outline)
  const sideLeftFront = sampleCubicBezier(
    {
      p0: pFrontTopL,
      c1: { x: cx - halfFront - (halfW - halfFront) * 0.25, y: yFrontTop - 16 },
      c2: { x: cx - halfW, y: yStrapTop + (yFrontTop - yStrapTop) * 0.55 },
      p3: pStrapTopL,
    },
    10,
  );
  const strapLeft: Point2D[] = [pStrapTopL, pStrapBotL];
  const sideLeftRear = sampleCubicBezier(
    {
      p0: pStrapBotL,
      c1: { x: cx - halfW, y: yStrapBot - 16 },
      c2: { x: cx - halfRump - (halfW - halfRump) * 0.55, y: yRumpCorner + (yStrapBot - yRumpCorner) * 0.45 },
      p3: pRumpL,
    },
    8,
  );
  const sideLeft = dedupeAdjacent([
    ...sideLeftFront,
    ...strapLeft.slice(1),
    ...sideLeftRear.slice(1),
  ]);

  const sewOutline = dedupeAdjacent([
    ...rumpHem,
    ...sideRight.slice(1),
    ...frontRight.slice(1),
    ...neck.slice(1),
    ...frontLeft.slice(1),
    ...sideLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width,
    height: hasFrontWrap ? height + frontWrapLen : height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      rump_hem: rumpHem,
      hem: rumpHem,
      side_right: sideRight,
      strap_right: strapRight,
      chest_right: chestRight,
      front_right: frontRight,
      neck,
      neckline: neck,
      front_left: frontLeft,
      chest_left: chestLeft,
      side_left: sideLeft,
      strap_left: strapLeft,
    },
    metadata: {
      sloper: 'dog_coat_back',
      bodyHeight: height,
      neckWidth,
      neckDrop,
      rumpWidth,
      frontShoulderWidth: halfFront * 2,
      strapWidth,
      strapCenterY,
      chestTabHeight: effChestTab,
      chestTabY: yFrontTop - y,
      shoulderY: yFrontTop - y,
      frontWrapLen: hasFrontWrap ? frontWrapLen : 0,
      frontWrapWidth: effWrapW,
    },
  };
}

/**
 * Generates a curved couture shawl/turn-down collar panel (`dog_collar`)
 * whose concave `neck_seam` joins `dog_coat_back.neck` cleanly.
 */
export function buildDogCollar(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const width = positiveLengthMm(props.width, `${panelName}.width`);
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const curveRise = optLength(props, 'curve_rise', Math.min(height * 0.32, 16), panelName);
  const outerFlare = optLength(props, 'outer_flare', 28, panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 10);

  const cx = x + width / 2 + outerFlare;
  const halfInner = width / 2;
  const halfOuter = width / 2 + outerFlare;
  const yBot = y;
  // Authentic flat-to-rolled Barbour turn-down collar geometry:
  // `neck_seam` curves CONCAVE DOWNWARD (arching UP at center-back by `curveRise`),
  // while `outer_edge` sweeps CONCENTRICALLY OUTSIDE with radial `outerFlare` so the
  // turned-down leaf matches the broader 3D shoulder circumference with ZERO bowstring tension!
  const endOuterY = yBot + height * 0.86;
  const innerCtrlY = yBot + (curveRise * 4) / 3;
  const outerMidY = yBot + curveRise + height;
  const outerCtrlY = (4 * outerMidY - endOuterY) / 3;

  const pInnerL: Point2D = { x: cx - halfInner, y: yBot };
  const pInnerR: Point2D = { x: cx + halfInner, y: yBot };
  const pOuterR: Point2D = { x: cx + halfOuter, y: endOuterY };
  const pOuterL: Point2D = { x: cx - halfOuter, y: endOuterY };

  // Bottom concave neckline seam (`neck_seam`, left -> right, arching UP at center-back)
  const neckSeam = sampleCubicBezier(
    {
      p0: pInnerL,
      c1: { x: cx - halfInner * 0.46, y: innerCtrlY },
      c2: { x: cx + halfInner * 0.46, y: innerCtrlY },
      p3: pInnerR,
    },
    16,
  );
  // Gently rounded right Barbour shawl tip
  const endRight = sampleCubicBezier(
    {
      p0: pInnerR,
      c1: { x: cx + halfInner + outerFlare * 0.72 + 4, y: yBot + height * 0.24 },
      c2: { x: cx + halfOuter + 4, y: endOuterY - height * 0.26 },
      p3: pOuterR,
    },
    8,
  );
  // Concentric swept outer turn-down collar rim (right -> left)
  const outerEdge = sampleCubicBezier(
    {
      p0: pOuterR,
      c1: { x: cx + halfOuter * 0.48, y: outerCtrlY },
      c2: { x: cx - halfOuter * 0.48, y: outerCtrlY },
      p3: pOuterL,
    },
    18,
  );
  // Gently rounded left Barbour shawl tip
  const endLeft = sampleCubicBezier(
    {
      p0: pOuterL,
      c1: { x: cx - halfOuter - 4, y: endOuterY - height * 0.26 },
      c2: { x: cx - halfInner - outerFlare * 0.72 - 4, y: yBot + height * 0.24 },
      p3: pInnerL,
    },
    8,
  );

  const sewOutline = dedupeAdjacent([
    ...neckSeam,
    ...endRight.slice(1),
    ...outerEdge.slice(1),
    ...endLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width: width + outerFlare * 2,
    height: height + curveRise,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      neck_seam: neckSeam,
      bottom: neckSeam,
      end_right: endRight,
      outer_edge: outerEdge,
      top: outerEdge,
      end_left: endLeft,
    },
    metadata: {
      sloper: 'dog_collar',
      neckSpan: width,
      collarDepth: height,
      curveRise,
      outerFlare,
    },
  };
}

/**
 * Generates an authentic square neckerchief / dog bandana (`L x L` square cut flat in 2D)
 * designed to fold diagonally along `fold_line` (`(0, L) -> (L, 0)`) and stitch shut along its two
 * paired legs (`left <-> top` and `bottom <-> right`) into a double-ply triangular bandana bib!
 */
export function buildDogBandanaSquare(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const size = positiveLengthMm(props.width ?? props.size, `${panelName}.width`);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 8);

  const pBL: Point2D = { x, y };
  const pBR: Point2D = { x: x + size, y };
  const pTR: Point2D = { x: x + size, y: y + size };
  const pTL: Point2D = { x, y: y + size };

  const sewOutline: Point2D[] = [pBL, pBR, pTR, pTL];
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  // Named edges oriented so sewing `left <-> top` and `bottom <-> right` maps fold corner -> pointed tip 1:1!
  return {
    width: size,
    height: size,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      left: [pTL, pBL],
      top: [pTL, pTR],
      bottom: [pBR, pBL],
      right: [pBR, pTR],
      fold_line: [pTL, pBR],
    },
    metadata: {
      sloper: 'dog_bandana_square',
      squareSize: size,
      isDiagonalFoldSquare: 1,
      diagonalLength: size * Math.SQRT2,
    },
  };
}

/**
 * Generates a sleek woven dog bandana neck cord / collar strap (`width x height`) with gently
 * rounded clasp ends and an exact `bandana_attach` seam segment along its bottom edge matching
 * the folded bandana square's diagonal collar fold 1:1!
 */
export function buildDogNeckCord(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const width = positiveLengthMm(props.width, `${panelName}.width`);
  const height = positiveLengthMm(props.height, `${panelName}.height`);
  const r = Math.min(optLength(props, 'radius', 3, panelName), height * 0.45, width * 0.15);
  const attachStart = optLength(props, 'attach_start', width * 0.18, panelName);
  const attachLen = optLength(props, 'attach_len', width * 0.58, panelName);
  const seamAllowanceMm = optSeamAllowance(props, panelName, 6);

  const a0 = Math.max(r + 1, Math.min(width - r - 2, attachStart));
  const a1 = Math.max(a0 + 10, Math.min(width - r - 1, attachStart + attachLen));

  const arcCorner = (cx: number, cy: number, aStart: number, aEnd: number, segs = 4): Point2D[] => {
    const pts: Point2D[] = [];
    for (let i = 0; i <= segs; i += 1) {
      const a = aStart + (aEnd - aStart) * (i / segs);
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return pts;
  };

  const cBL = arcCorner(x + r, y + r, Math.PI, Math.PI * 1.5);
  const cBR = arcCorner(x + width - r, y + r, -Math.PI * 0.5, 0);
  const cTR = arcCorner(x + width - r, y + height - r, 0, Math.PI * 0.5);
  const cTL = arcCorner(x + r, y + height - r, Math.PI * 0.5, Math.PI);

  const pAttStart: Point2D = { x: x + a0, y };
  const pAttEnd: Point2D = { x: x + a1, y };

  const sewOutline = dedupeAdjacent([
    ...cBL,
    pAttStart,
    pAttEnd,
    ...cBR,
    ...cTR,
    ...cTL,
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      bottom: [{ x: x + r, y }, pAttStart, pAttEnd, { x: x + width - r, y }],
      bandana_attach: [pAttStart, pAttEnd],
      right: [{ x: x + width, y: y + r }, { x: x + width, y: y + height - r }],
      top: [{ x: x + width - r, y: y + height }, { x: x + r, y: y + height }],
      left: [{ x, y: y + height - r }, { x, y: y + r }],
    },
    metadata: {
      sloper: 'dog_neck_cord',
      cordLen: width,
      cordWidth: height,
      attachStart: a0,
      attachLen: a1 - a0,
    },
  };
}

/**
 * Generates an authentic tailored trouser front or back panel (`trouser_front` / `trouser_back`)
 * with curved J-crotch scoop, contoured hip-to-waist outseam, length-matched inseam/outseam pairs,
 * and wide-leg to straight-leg hem drape.
 *
 * Face-up 2D orientation (outward-facing right side up):
 * - `front` `side="left"`  & `back` `side="right"`: crotch/inseam on 2D left, outseam on 2D right.
 * - `front` `side="right"` & `back` `side="left"`:  outseam on 2D left, crotch/inseam on 2D right.
 */
export function buildTrouserPanel(
  kind: 'front' | 'back',
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const isBack = kind === 'back';
  const sideRaw = props.side !== undefined ? String(props.side).toLowerCase() : 'left';
  const side: 'left' | 'right' = sideRaw === 'right' ? 'right' : 'left';
  const inOnLeft = (kind === 'front' && side === 'left') || (kind === 'back' && side === 'right');

  const fallbackHeight =
    props.height !== undefined ? positiveLengthMm(props.height, `${panelName}.height`) : undefined;
  const waist = optLength(props, 'waist', 700, panelName);
  const hip = optLength(props, 'hip', 960, panelName);
  const ease =
    props.ease !== undefined ? nonNegativeLengthMm(props.ease, `${panelName}.ease`) : 60;
  const inseam = optLength(
    props,
    'inseam',
    fallbackHeight ? Math.max(350, fallbackHeight * 0.72) : 720,
    panelName,
  );
  const rise = optLength(
    props,
    'rise',
    fallbackHeight ? Math.max(180, fallbackHeight * 0.28) : 275,
    panelName,
  );
  const seamAllowanceMm = optSeamAllowance(props, panelName, 14);

  const hipQuarter = hip / 4 + ease * (isBack ? 0.27 : 0.23);
  const waistQuarter = optLength(
    props,
    'waist_width',
    waist / 4 + (isBack ? 7 : 5),
    panelName,
  );
  const defaultHemW = props.width !== undefined
    ? positiveLengthMm(props.width, `${panelName}.width`)
    : Math.max(240, hipQuarter * (isBack ? 1.18 : 1.12));
  const hemW = optLength(props, 'hem_width', defaultHemW, panelName);

  // Generous anatomical front & back crotch fork extensions (authentic stride depth with zero horizontal crotch tension!)
  const fork =
    hip * (isBack ? 0.126 : 0.078) + Math.max(0, ease - 40) * (isBack ? 0.24 : 0.18);
  const hipAboveCrotch = Math.min(rise * 0.36, 86);

  // Draft in canonical `inOnLeft` local coordinates (inner crotch/inseam on -X, outer outseam on +X)
  const innerRiseX = -hipQuarter * 0.5;
  const outerHipX = hipQuarter * 0.5;
  const crotchTipX = innerRiseX - fork;
  const crotchTipY = inseam - (isBack ? 3 : 0);

  const yWaistOut = inseam + rise;
  const yWaistCenter = inseam + rise + (isBack ? 18 : -8);
  const waistCenterX = innerRiseX + (isBack ? 22 : 12);
  const waistOutX = waistCenterX + waistQuarter;

  // Plumb leg centerline centered under thigh width so wide-leg trouser hangs cleanly straight
  const thighMidX = (crotchTipX + outerHipX) * 0.5;
  const hemInX = thighMidX - hemW * 0.5;
  const hemOutX = thighMidX + hemW * 0.5;

  const yHipLevel = inseam + hipAboveCrotch;
  const yKneeLevel = inseam * 0.52;
  const kneeOutX = hemOutX + (outerHipX - hemOutX) * 0.55;
  const kneeInX = hemInX + (crotchTipX - hemInX) * 0.45;

  const pHemIn: Point2D = { x: hemInX, y: 0 };
  const pHemOut: Point2D = { x: hemOutX, y: 0 };
  const pHipOut: Point2D = { x: outerHipX, y: yHipLevel };
  const pWaistOut: Point2D = { x: waistOutX, y: yWaistOut };
  const pWaistCenter: Point2D = { x: waistCenterX, y: yWaistCenter };
  const pCrotchTip: Point2D = { x: crotchTipX, y: crotchTipY };

  // Smooth lower outseam (hem -> hip) + upper hip curve (hip -> waist side)
  const outseamLower = sampleCubicBezier(
    {
      p0: pHemOut,
      c1: { x: hemOutX + (kneeOutX - hemOutX) * 0.5, y: yKneeLevel * 0.55 },
      c2: { x: outerHipX, y: inseam * 0.82 },
      p3: pHipOut,
    },
    12,
  );
  const outseamUpper = sampleCubicBezier(
    {
      p0: pHipOut,
      c1: { x: outerHipX, y: yHipLevel + (yWaistOut - yHipLevel) * 0.45 },
      c2: { x: waistOutX + (outerHipX - waistOutX) * 0.3, y: yWaistOut - (yWaistOut - yHipLevel) * 0.25 },
      p3: pWaistOut,
    },
    10,
  );
  const outseamCanon = dedupeAdjacent([...outseamLower, ...outseamUpper.slice(1)]);

  // Waistline (subtle anatomical dip on front, gentle rise on back)
  const waistCanon = sampleCubicBezier(
    {
      p0: pWaistOut,
      c1: { x: waistOutX - waistQuarter * 0.35, y: yWaistOut + (yWaistCenter - yWaistOut) * 0.25 },
      c2: { x: waistCenterX + waistQuarter * 0.35, y: yWaistCenter },
      p3: pWaistCenter,
    },
    10,
  );

  // Classic tailor's deep J-crotch scoop from center waist gracefully curving into relaxed crotch fork
  const crotchCanon = sampleCubicBezier(
    {
      p0: pWaistCenter,
      c1: { x: innerRiseX + (isBack ? 4 : 0), y: inseam + rise * 0.36 },
      c2: { x: innerRiseX - fork * (isBack ? 0.26 : 0.22), y: crotchTipY + (isBack ? 10 : 8) },
      p3: pCrotchTip,
    },
    16,
  );

  // Inner leg inseam from crotch fork smoothly down to inner hem
  const inseamCanon = sampleCubicBezier(
    {
      p0: pCrotchTip,
      c1: { x: crotchTipX + (kneeInX - crotchTipX) * 0.45, y: crotchTipY * 0.78 },
      c2: { x: hemInX + (kneeInX - hemInX) * 0.45, y: yKneeLevel * 0.55 },
      p3: pHemIn,
    },
    14,
  );

  const hemCanon: Point2D[] = [pHemIn, pHemOut];

  // Mirror horizontally if `!inOnLeft` and reverse each edge to preserve strict CCW winding
  const mapPt = (pt: Point2D): Point2D => ({ x: inOnLeft ? pt.x : -pt.x, y: pt.y });
  const mapEdge = (pts: Point2D[], reverse: boolean): Point2D[] => {
    const mapped = pts.map(mapPt);
    return reverse ? mapped.reverse() : mapped;
  };

  let hemEdge: Point2D[];
  let outseamEdge: Point2D[];
  let waistEdge: Point2D[];
  let crotchEdge: Point2D[];
  let inseamEdge: Point2D[];
  let rawOutline: Point2D[];

  if (inOnLeft) {
    hemEdge = mapEdge(hemCanon, false);
    outseamEdge = mapEdge(outseamCanon, false);
    waistEdge = mapEdge(waistCanon, false);
    crotchEdge = mapEdge(crotchCanon, false);
    inseamEdge = mapEdge(inseamCanon, false);
    rawOutline = dedupeAdjacent([
      ...hemEdge,
      ...outseamEdge.slice(1),
      ...waistEdge.slice(1),
      ...crotchEdge.slice(1),
      ...inseamEdge.slice(1, -1),
    ]);
  } else {
    hemEdge = mapEdge(hemCanon, true);
    inseamEdge = mapEdge(inseamCanon, true);
    crotchEdge = mapEdge(crotchCanon, true);
    waistEdge = mapEdge(waistCanon, true);
    outseamEdge = mapEdge(outseamCanon, true);
    rawOutline = dedupeAdjacent([
      ...hemEdge,
      ...inseamEdge.slice(1),
      ...crotchEdge.slice(1),
      ...waistEdge.slice(1),
      ...outseamEdge.slice(1, -1),
    ]);
  }

  // Shift so panel bounding box starts exactly at (x, y)
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of rawOutline) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const dx = x - minX;
  const dy = y - minY;
  const shift = (pts: Point2D[]): Point2D[] => pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));

  const sewOutline = shift(rawOutline);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;
  const shiftedHem = shift(hemEdge);
  const shiftedOutseam = shift(outseamEdge);
  const shiftedWaist = shift(waistEdge);
  const shiftedCrotch = shift(crotchEdge);
  const shiftedInseam = shift(inseamEdge);

  const namedEdges: Record<string, Point2D[]> = {
    hem: shiftedHem,
    outseam: shiftedOutseam,
    waist: shiftedWaist,
    crotch: shiftedCrotch,
    [isBack ? 'crotch_back' : 'crotch_front']: shiftedCrotch,
    inseam: shiftedInseam,
  };

  return {
    width: maxX - minX,
    height: maxY - minY,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges,
    metadata: {
      sloper: isBack ? 'trouser_back' : 'trouser_front',
      side,
      inOnLeft,
      inseamMm: inseam,
      riseMm: rise,
      waistWidth: waistQuarter,
      hipWidth: hipQuarter,
      hemWidth: hemW,
      forkMm: fork,
      crotchTipYLocalMm: crotchTipY - minY,
      waistOutYLocalMm: yWaistOut - minY,
    },
  };
}

/**
 * Generates a tailored straight trouser/skirt waistband strip (`waistband`)
 * with 4 named bottom seam segments (`bottom_back_right`, `bottom_front_right`,
 * `bottom_front_left`, `bottom_back_left`) that zip 1:1 onto all 4 trouser waist edges.
 */
export function buildWaistbandPanel(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const length =
    props.length !== undefined
      ? positiveLengthMm(props.length, `${panelName}.length`)
      : optLength(props, 'width', 724, panelName);
  const height = optLength(props, 'height', 42, panelName);
  const frontW = optLength(props, 'front_width', length * 0.25, panelName);
  const backW = optLength(
    props,
    'back_width',
    Math.max(40, (length - frontW * 2) * 0.5),
    panelName,
  );
  const seamAllowanceMm = optSeamAllowance(props, panelName, 10);

  // Normalize quarter breaks cleanly onto [0, length]
  const totalQ = Math.max(1, 2 * frontW + 2 * backW);
  const q1 = x + (backW / totalQ) * length;
  const q2 = x + ((backW + frontW) / totalQ) * length;
  const q3 = x + ((backW + 2 * frontW) / totalQ) * length;

  const p0: Point2D = { x, y };
  const pQ1: Point2D = { x: q1, y };
  const pQ2: Point2D = { x: q2, y };
  const pQ3: Point2D = { x: q3, y };
  const p1: Point2D = { x: x + length, y };
  const p2: Point2D = { x: x + length, y: y + height };
  const p3: Point2D = { x, y: y + height };

  const sewOutline = dedupeAdjacent([p0, pQ1, pQ2, pQ3, p1, p2, p3]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width: length,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      bottom: [p0, pQ1, pQ2, pQ3, p1],
      bottom_back_right: [p0, pQ1],
      bottom_front_right: [pQ1, pQ2],
      bottom_front_left: [pQ2, pQ3],
      bottom_back_left: [pQ3, p1],
      right: [p1, p2],
      top: [p2, p3],
      left: [p3, p0],
    },
    metadata: {
      sloper: 'waistband',
      lengthMm: length,
      heightMm: height,
      frontWidthMm: frontW,
      backWidthMm: backW,
    },
  };
}

/**
 * Generates a U-shaped rounded patch/trouser pocket panel (`pocket_bag`) with
 * straight top opening and smooth rounded lower corners.
 */
export function buildPocketBagPanel(
  panelName: string,
  props: Record<string, ResolvedPropertyValue>,
  x: number,
  y: number,
): ShapeCompileResult {
  const width = optLength(props, 'width', 145, panelName);
  const height =
    props.depth !== undefined
      ? positiveLengthMm(props.depth, `${panelName}.depth`)
      : optLength(props, 'height', 170, panelName);
  const defaultRadius = Math.min(width * 0.42, height * 0.36);
  const radius = Math.min(
    width * 0.48,
    height * 0.48,
    props.corner_radius !== undefined
      ? nonNegativeLengthMm(props.corner_radius, `${panelName}.corner_radius`)
      : defaultRadius,
  );
  const seamAllowanceMm = optSeamAllowance(props, panelName, 10);

  const arcPts = (cx: number, cy: number, a0: number, a1: number, steps = 10): Point2D[] => {
    const out: Point2D[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const a = a0 + (i / steps) * (a1 - a0);
      out.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
    }
    return out;
  };

  const pTL: Point2D = { x, y: y + height };
  const pTR: Point2D = { x: x + width, y: y + height };
  const cBL = arcPts(x + radius, y + radius, Math.PI, Math.PI * 1.5, 10);
  const cBR = arcPts(x + width - radius, y + radius, -Math.PI * 0.5, 0, 10);

  const bottomCurve = dedupeAdjacent([...cBL, ...cBR]);
  const sideRight: Point2D[] = [cBR[cBR.length - 1], pTR];
  const top: Point2D[] = [pTR, pTL];
  const sideLeft: Point2D[] = [pTL, cBL[0]];
  const outerStitch = dedupeAdjacent([...sideLeft, ...bottomCurve.slice(1), ...sideRight.slice(1)]);

  const sewOutline = dedupeAdjacent([
    ...bottomCurve,
    ...sideRight.slice(1),
    ...top.slice(1),
    ...sideLeft.slice(1, -1),
  ]);
  const outline = seamAllowanceMm > 0 ? offsetPolygon(sewOutline, seamAllowanceMm) : sewOutline;

  return {
    width,
    height,
    outline,
    sewOutline,
    seamAllowanceMm,
    namedEdges: {
      top,
      side_left: sideLeft,
      side_right: sideRight,
      bottom_curve: bottomCurve,
      curve: bottomCurve,
      outer_stitch: outerStitch,
    },
    metadata: {
      sloper: 'pocket_bag',
      widthMm: width,
      heightMm: height,
      cornerRadiusMm: radius,
    },
  };
}
