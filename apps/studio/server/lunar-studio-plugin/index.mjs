import { defineTool } from '@deepseek-ai/dsh-tools';

export const name = 'lunar-studio-tools';
export const inject = ['tools'];

export const definitions = [
  {
    name: 'inspect_studio',
    action: 'inspect_studio',
    description:
      'Inspect the live LunarStitch Studio project state: project name, active view (split/3d/2d/draft), selected panel, all panels (dimensions, mirrorPartnerPanel, and attach_to surfaceAttachment pocket/patch metadata), materials, editable .lunar params, mannequin preset/measurements/arms/legs, closures, fit/strain summary, Walk-Seam summary, pending proposals, and undo/redo availability. Call this before editing whenever current values are uncertain.',
    parameters: {},
  },
  {
    name: 'inspect_draft',
    action: 'inspect_draft',
    description:
      'Inspect the 2D Pattern Draft geometry (anchor nodes with IDs/labels/mm coordinates + intra-panel mirrorNodeId and cross-panel crossMirrorNodeId, cubic Bézier curve segments with c1/c2 handles & arc lengths, mirrorPartnerPanel, darts with base/apex/width, and full Walk-Seam length comparison across joined seams). Always call this before editing nodes, curves, or darts.',
    parameters: {
      panel: {
        type: 'string',
        description: 'Optional panel name (e.g. front_bodice, front_left, skirt_front, hip_pocket, flap). Omit to inspect all panels.',
      },
    },
  },
  {
    name: 'read_vfs_file',
    action: 'read_vfs_file',
    description:
      'Read a file from the live LunarStitch Virtual File System (e.g. /src/project.lunar, /draft/seam-walk.json, /draft/overrides.json, /out/bom.json, /cybernetic/decision-trace.json).',
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute VFS path starting with /.' },
    },
  },
  {
    name: 'diagnose_fit',
    action: 'diagnose_fit',
    description:
      'Run physical fit & strain diagnosis on the active garment or bag (ensuring simulation is up to date), returning fit score (0-100), bust/waist/hip ease, peak stretch hotspots, and recommended control levers.',
    parameters: {},
  },
  {
    name: 'propose_param_patch',
    action: 'propose_param_patch',
    description:
      'Test a parametric .lunar edit in an isolated Copy-on-Write VFS sandbox with optional What-If Pro AVBD physics before/after comparison, creating a Guarded Proposal card for the designer to review and Apply. Use when exploring or verifying fit changes safely.',
    parameters: {
      paramName: { type: 'string', required: true, description: 'Exact .lunar parameter name (e.g. bust_ease, waist_ease, skirt_length, hem_sweep, finished_width).' },
      value: { type: 'string', required: true, description: 'Valid value literal with unit (e.g. "68mm", "620mm").' },
      summary: { type: 'string', description: 'Short designer-facing explanation of this proposed change.' },
      evaluatePhysics: { type: 'boolean', description: 'Run isolated Pro AVBD What-If physics diff (default true).' },
    },
  },
  {
    name: 'patch_param',
    action: 'patch_param',
    description:
      'Directly apply an explicit parametric edit to /src/project.lunar (immediately updating 2D pattern & 3D wrap and recording one undoable History entry). Use when the designer explicitly asks to change a specific dimension or ease value.',
    parameters: {
      paramName: { type: 'string', required: true, description: 'Exact .lunar parameter name from inspect_studio.' },
      value: { type: 'string', required: true, description: 'Value literal with unit (e.g. "72mm", "580mm").' },
    },
  },
  {
    name: 'auto_refine_fit',
    action: 'auto_refine_fit',
    description:
      'Run the autonomous multi-round cybernetic fit optimizer in isolated Pro AVBD sandboxes to relieve high-strain hotspots and generate one verified Guarded Proposal for designer review.',
    parameters: {},
  },
  {
    name: 'apply_proposal',
    action: 'apply_proposal',
    description: 'Commit a pending sandbox Guarded Proposal to the active pattern (undoable).',
    parameters: {
      proposalId: { type: 'string', required: true, description: 'Proposal ID returned by propose_param_patch or auto_refine_fit.' },
    },
  },
  {
    name: 'grade_pattern_to_body',
    action: 'grade_pattern_to_body',
    description:
      'Grade the active garment .lunar body measurements to match the currently selected dressform/mannequin size while preserving design ease (undoable).',
    parameters: {},
  },
  {
    name: 'edit_draft_node',
    action: 'edit_draft_node',
    description:
      'Move an anchor vertex on a pattern piece in the non-destructive 2D Pattern Draft layer (updates 2D sew/cut outlines, seam allowance, CDT mesh, 3D drape, SVG/DXF/PDF, and Walk Seam). Supports both intra-panel symmetry AND cross-panel left/right mirror sync (e.g. front_left <-> front_right, back_left <-> back_right, sleeve_left <-> sleeve_right) when mirror=true, or independent Split/asymmetric editing when mirror=false. Undoable. Call inspect_draft first to obtain exact nodeId.',
    parameters: {
      panel: { type: 'string', required: true, description: 'Panel name (e.g. front_bodice, front_left, skirt_front, hip_pocket, flap).' },
      nodeId: { type: 'string', required: true, description: 'Anchor node ID from inspect_draft (e.g. n0, n1, n2).' },
      dxMm: { type: 'number', required: true, description: 'Horizontal shift in mm (positive = right, negative = left).' },
      dyMm: { type: 'number', required: true, description: 'Vertical shift in mm (positive = up, negative = down).' },
      mirror: { type: 'boolean', description: 'true (default) = Mirror ON (syncs intra-panel L/R and cross-panel mirrorPartnerPanel); false = Split mode (edits only this panel independently for asymmetric designs).' },
    },
  },
  {
    name: 'edit_draft_curve',
    action: 'edit_draft_curve',
    description:
      'Sculpt a cubic Bézier curve edge on a pattern piece (e.g. neckline, armhole, trouser outseam/inseam/crotch, hem, sleeve cap, pocket curve, or leather flap) by moving its c1/c2 tangent handles in mm. Supports intra-panel and cross-panel L/R Mirror (mirror=true) vs Split/asymmetric editing (mirror=false). Undoable. Call inspect_draft first to get exact segmentId.',
    parameters: {
      panel: { type: 'string', required: true, description: 'Panel name.' },
      segmentId: { type: 'string', required: true, description: 'Segment ID from inspect_draft (e.g. neckline, outseam_lower, crotch, inseam, hem, cap_right, top).' },
      slot: {
        type: 'string',
        enum: ['c1', 'c2', 'both'],
        description: 'Which Bézier handle to shift. Use "c1" with mirror=true (default) for symmetric centered curves like neckline/hem, or "both" to push both handles symmetrically.',
      },
      dxMm: { type: 'number', required: true, description: 'Horizontal shift in mm.' },
      dyMm: { type: 'number', required: true, description: 'Vertical shift in mm (negative = scoop deeper downward).' },
      mirror: { type: 'boolean', description: 'true (default) = Mirror ON across L/R symmetry & mirrorPartnerPanel; false = Split mode (independent asymmetric curve).' },
    },
  },
  {
    name: 'edit_draft_dart',
    action: 'edit_draft_dart',
    description:
      'Reshape a garment dart in the 2D Pattern Draft layer by shifting its apex or changing its base intake width in mm (mirrors L/R paired darts when mirror=true). Undoable.',
    parameters: {
      panel: { type: 'string', required: true, description: 'Panel name.' },
      dartName: { type: 'string', required: true, description: 'Dart name from inspect_draft (e.g. front_waist_left).' },
      dApexXMm: { type: 'number', description: 'Relative horizontal shift of dart apex in mm.' },
      dApexYMm: { type: 'number', description: 'Relative vertical shift of dart apex in mm (positive = longer dart upward).' },
      widthMm: { type: 'number', description: 'New dart base intake width in mm (6..72).' },
      mirror: { type: 'boolean', description: 'Mirror paired L/R dart symmetrically (default true).' },
    },
  },
  {
    name: 'reset_draft',
    action: 'reset_draft',
    description: 'Reset non-destructive Pattern Draft geometric edits on one panel or all panels back to their parametric base (undoable).',
    parameters: {
      panel: { type: 'string', description: 'Panel name to reset, or omit to reset all drafted panels.' },
    },
  },
  {
    name: 'set_material_preset',
    action: 'set_material_preset',
    description:
      'Apply an atelier fabric or leather material preset to one specific piece (automatically isolating it from shared pieces) or to a shared material group. Undoable.',
    parameters: {
      presetId: {
        type: 'string',
        required: true,
        enum: [
          'linen',
          'poplin',
          'twill',
          'denim',
          'jersey',
          'silk',
          'bridle',
          'veg_calf',
          'nappa',
          'matte_grain',
          'canvas',
          'suede',
        ],
        description: 'Material preset ID.',
      },
      panel: {
        type: 'string',
        description: 'Specific panel name to isolate and style, or omit to apply to the primary/shared material.',
      },
      keepColor: {
        type: 'boolean',
        description: 'If true, preserve the existing color instead of applying the preset signature swatch (default false).',
      },
    },
  },
  {
    name: 'set_material_color',
    action: 'set_material_color',
    description:
      'Set the base color (#RRGGBB hex) on a specific panel (auto-forking its material if shared) or on a named/shared material. Undoable.',
    parameters: {
      hex: { type: 'string', required: true, description: 'Hex color string such as "#7C8F7B" or "#2C4268".' },
      panel: { type: 'string', description: 'Optional panel name to tint individually.' },
      material: { type: 'string', description: 'Optional material block name when tinting a shared material.' },
    },
  },
  {
    name: 'patch_material_property',
    action: 'patch_material_property',
    description:
      'Adjust surface finish or fabric grain on a material or single panel (roughness 15%..100%, clearcoat 0%..60%, grain_angle 0deg/45deg/90deg). Undoable.',
    parameters: {
      prop: {
        type: 'string',
        required: true,
        enum: ['roughness', 'clearcoat', 'grain_angle'],
      },
      value: { type: 'string', required: true, description: 'Value with unit (e.g. "80%", "12%", "45deg").' },
      panel: { type: 'string', description: 'Optional panel name to isolate.' },
      material: { type: 'string', description: 'Optional material block name.' },
    },
  },
  {
    name: 'set_mannequin',
    action: 'set_mannequin',
    description:
      'Change the 3D dressform ASTM size preset, custom body measurements (mm), or Stockman arm display mode (off/half/full) to test fit without altering the 2D pattern. Undoable.',
    parameters: {
      preset: {
        type: 'string',
        enum: ['female-xs', 'female-s', 'female-m', 'female-l', 'female-xl', 'male-s', 'male-m', 'male-l', 'male-xl', 'dog-s', 'dog-m', 'dog-l'],
      },
      bustMm: { type: 'number', description: 'Custom bust/chest circumference in mm (740..1180).' },
      waistMm: { type: 'number', description: 'Custom waist circumference in mm (560..1020).' },
      hipMm: { type: 'number', description: 'Custom hip circumference in mm (800..1220).' },
      shoulderWidthMm: { type: 'number', description: 'Custom shoulder width in mm (340..520).' },
      heightMm: { type: 'number', description: 'Custom stature height in mm (1520..1940).' },
      arms: { type: 'string', enum: ['off', 'half', 'full'], description: 'Sculpted Stockman arms display mode.' },
      legs: { type: 'string', enum: ['off', 'half', 'full', 'trouser'], description: 'Couture bifurcated half-leg dress-form display mode (off / half).' },
    },
  },
  {
    name: 'attach_patch',
    action: 'attach_patch',
    description:
      'Add, update, or remove a first-class `attach_to` surface-mounted patch pocket (`pocket_bag`, `drape` mode with open mouth) or sewn appliqué/reinforcement patch (`rounded_rect`/`rect`, `bonded` mode) directly on any existing garment or leather bag panel with barycentric anti-clipping protection and automatic 2D stitch guides & 3D topstitching. Preserves existing panels, Draft edits, and ornaments. Undoable.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        enum: ['add', 'update', 'remove'],
        description: 'Operation: add a new attached pocket/patch, update an existing one, or remove it.',
      },
      name: {
        type: 'string',
        required: true,
        description: 'Snake_case panel identifier for the pocket/patch (e.g. "hip_pocket", "knee_patch", "chest_pocket").',
      },
      hostPanel: {
        type: 'string',
        description: 'Host panel name to attach onto (required for op="add", e.g. "front_left", "front_right", "front_bodice").',
      },
      shape: {
        type: 'string',
        enum: ['pocket_bag', 'rounded_rect', 'rect'],
        description: 'Pocket or patch shape (default "pocket_bag" for pockets, "rounded_rect" for patches).',
      },
      widthMm: { type: 'number', description: 'Width in mm (40..320, default 124).' },
      heightMm: { type: 'number', description: 'Height / pocket depth in mm (40..360, default 142).' },
      cornerRadiusMm: { type: 'number', description: 'Corner radius in mm (0..60).' },
      attachXMm: { type: 'number', description: 'Host panel-local center X in mm (defaults to host center).' },
      attachYMm: { type: 'number', description: 'Host panel-local center Y in mm (defaults to upper hip/chest on host).' },
      attachSide: { type: 'string', enum: ['outer', 'inner'], description: 'Mount on outer or inner face (default "outer").' },
      attachMode: {
        type: 'string',
        enum: ['drape', 'bonded'],
        description: '"drape" = physical open-mouth pocket with one-sided barrier; "bonded" = flush sewn reinforcement/boro appliqué patch.',
      },
      clearanceMm: { type: 'number', description: 'Optional outward surface clearance in mm (1.6..6.0).' },
      attachEdges: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional list of sewn edges (e.g. ["side_left","bottom_curve","side_right"] for open-top pocket, or ["left","bottom","right","top"] for closed patch).',
      },
      colorHex: { type: 'string', description: 'Optional contrast hex color (e.g. "#C69854") to style this pocket/patch independently.' },
    },
  },
  {
    name: 'write_lunar_project',
    action: 'write_lunar_project',
    description:
      'Create a brand-new 2D/3D garment or leathercraft project by replacing the entire active /src/project.lunar source, clearing stale draft overrides/ornaments, compiling & validating immediately, switching arm/leg dressform modes, and starting live 3D drape. If compilation fails, the previous workspace is preserved and exact diagnostics are returned so you can fix and retry. Undoable via Studio History. Use whenever starting from a Blank Studio canvas, converting an attached hand-drawn sketch or .svg into a new garment/bag, or when the designer asks to build/replace the whole project.',
    parameters: {
      projectLabel: {
        type: 'string',
        required: true,
        description: 'Short designer-facing title for the new project (e.g. "Wide-Leg Linen Trousers").',
      },
      source: {
        type: 'string',
        required: true,
        description: 'Complete valid lunarstitch 0.2 .lunar DSL source code.',
      },
      legs: {
        type: 'string',
        enum: ['off', 'half', 'full', 'trouser'],
        description: 'Optional bifurcated couture leg display mode (defaults to "half" Couture Legs if mannequin has legs = true).',
      },
      arms: {
        type: 'string',
        enum: ['off', 'half', 'full'],
        description: 'Optional sculpted atelier arm display mode (defaults to "half" if mannequin has arms = true).',
      },
      simulate: {
        type: 'string',
        enum: ['live', 'pro', 'none'],
        description: 'Optional post-compile 3D simulation trigger (default "live").',
      },
    },
  },
  {
    name: 'set_hardware',
    action: 'set_hardware',
    description:
      'Engage/open closures (buttons/clasp) or switch leather bag clasp hardware style (magnetic_snap vs tuck_lock).',
    parameters: {
      toggleClosures: { type: 'boolean', description: 'Toggle closures open/closed.' },
      closureKind: { type: 'string', enum: ['magnetic_snap', 'tuck_lock'], description: 'Switch leather clasp craft style.' },
    },
  },
  {
    name: 'set_studio_view',
    action: 'set_studio_view',
    description:
      'Switch the active Studio center view (split, 3d, 2d, or draft), open/close the docked Cutting-Table Projector panel, select a pattern piece, or trigger 3D cloth drape simulation (live / pro / reset).',
    parameters: {
      view: { type: 'string', enum: ['split', '3d', '2d', 'draft'], description: 'Workspace center view mode.' },
      projectorPanel: { type: 'boolean', description: 'Open (true) or collapse (false) the docked Cutting-Table Projector control & overview panel.' },
      selectPanel: { type: 'string', description: 'Optional panel name to highlight/focus.' },
      simulate: { type: 'string', enum: ['live', 'pro', 'reset'], description: 'Start Live drape, deterministic Pro settle, or Reset drape.' },
    },
  },
  {
    name: 'list_ornaments',
    action: 'list_ornaments',
    description:
      'List all placed 3D surface ornaments/badges/flowers on the garment or bag, available built-in procedural presets (shiba_badge, sculpted_rosette, atelier_bow, seal_charm), and uploaded custom .stl ornament assets.',
    parameters: {},
  },
  {
    name: 'place_ornament',
    action: 'place_ornament',
    description:
      'Pin or sew a 3D surface ornament onto a garment/bag panel (built-in LunarStitch badge, parametric sculpted rosette flower, atelier ribbon bow, wax seal charm, or an uploaded .stl asset). Emits 2D registration marks and couples physical weight into cloth drape. Undoable.',
    parameters: {
      panel: {
        type: 'string',
        required: true,
        description: 'Target panel name (e.g. "front_bodice", "front_left", "flap").',
      },
      presetId: {
        type: 'string',
        enum: ['shiba_badge', 'sculpted_rosette', 'atelier_bow', 'seal_charm'],
        description: 'Built-in procedural ornament preset (omit if placing a custom assetId).',
      },
      assetId: {
        type: 'string',
        description: 'Custom uploaded .stl ornament asset ID (from list_ornaments).',
      },
      name: { type: 'string', description: 'Optional display label for this placement.' },
      localXMm: {
        type: 'number',
        description: 'Optional panel-local X coordinate in mm (defaults to upper-left chest / panel center).',
      },
      localYMm: {
        type: 'number',
        description: 'Optional panel-local Y coordinate in mm (defaults to upper-left chest / panel center).',
      },
      sizeMm: { type: 'number', description: 'Face diameter in mm (8..160).' },
      rotationDeg: { type: 'number', description: 'In-plane rotation in degrees.' },
      finish: {
        type: 'string',
        enum: ['antique_brass', 'silver_nickel', 'matte_black', 'enamel', 'porcelain', 'fabric_matte'],
        description: 'Surface finish material.',
      },
      colorHex: { type: 'string', description: 'Hex color such as "#c8a055" or "#c97b84".' },
      massGrams: { type: 'number', description: 'Physical mass in grams (0..250) coupled into AVBD cloth physics.' },
      mountKind: {
        type: 'string',
        enum: ['pin', 'sew', 'rivet'],
        description: '2D fabrication registration mark style.',
      },
      petals: { type: 'number', description: 'For sculpted_rosette only: petal count (5..12).' },
      layers: { type: 'number', description: 'For sculpted_rosette only: petal tiers (2..5).' },
      bloom: { type: 'number', description: 'For sculpted_rosette only: bloom openness (0.3..1.0).' },
    },
  },
  {
    name: 'update_ornament',
    action: 'update_ornament',
    description:
      'Modify an existing placed 3D ornament (position, sizeMm, rotationDeg, finish, colorHex, massGrams, mountKind, or rosette petals/layers/bloom). Undoable.',
    parameters: {
      id: { type: 'string', required: true, description: 'Placement ID (from list_ornaments).' },
      panel: { type: 'string', description: 'Optional new target panel.' },
      localXMm: { type: 'number', description: 'New panel-local X in mm.' },
      localYMm: { type: 'number', description: 'New panel-local Y in mm.' },
      sizeMm: { type: 'number', description: 'New diameter in mm (8..160).' },
      rotationDeg: { type: 'number', description: 'New in-plane rotation in degrees.' },
      finish: {
        type: 'string',
        enum: ['antique_brass', 'silver_nickel', 'matte_black', 'enamel', 'porcelain', 'fabric_matte'],
      },
      colorHex: { type: 'string', description: 'New hex color.' },
      massGrams: { type: 'number', description: 'New physical weight in grams (0..250).' },
      mountKind: { type: 'string', enum: ['pin', 'sew', 'rivet'] },
      petals: { type: 'number', description: 'Rosette petal count (5..12).' },
      layers: { type: 'number', description: 'Rosette tiers (2..5).' },
      bloom: { type: 'number', description: 'Rosette bloom openness (0.3..1.0).' },
    },
  },
  {
    name: 'remove_ornament',
    action: 'remove_ornament',
    description: 'Remove a placed ornament by ID, or clear all ornaments when clearAll=true. Undoable.',
    parameters: {
      id: { type: 'string', description: 'Placement ID to remove.' },
      clearAll: { type: 'boolean', description: 'If true, remove all placed ornaments.' },
    },
  },
  {
    name: 'inspect_projector',
    action: 'inspect_projector',
    description:
      'Inspect the live Cutting-Table Projector state: reference cutting-mat preset & mm dimensions, 4-point calibration status, all nested piece positions/rotations/mirrors/visibility, leather hide scar avoidance markers, any piece-scar overlap warnings, active contrast theme/layers, panel open state, and external 2nd-screen connection.',
    parameters: {},
  },
  {
    name: 'configure_projector',
    action: 'configure_projector',
    description:
      'Configure the Cutting-Table Projector live (streams immediately to any open 2nd-screen projector output): switch solo piece view (`focusPiece` = panelName or "all", or `stepPiece` = "next"/"prev"), pan oversized pieces (`panXMm`/`panYMm`), change reference mat preset or custom W×H (mm/in), switch contrast theme (dark-fabric / light-fabric / blueprint-cyan), adjust line width (1..6px), toggle ruler grid / seam match colors / 90° grain lock / individual craft layers (CUT, PUNCH, SEW_LINE, HARDWARE, etc.), or open/close the docked Projector panel.',
    parameters: {
      focusPiece: {
        type: 'string',
        description: 'Solo-center one pattern piece on the cutting mat (exact panel name), or "all" to show all nested pieces.',
      },
      stepPiece: {
        type: 'string',
        enum: ['next', 'prev'],
        description: 'Step to the next or previous pattern piece view.',
      },
      panXMm: { type: 'number', description: 'Horizontal mat viewport pan offset in mm.' },
      panYMm: { type: 'number', description: 'Vertical mat viewport pan offset in mm.' },
      presetId: {
        type: 'string',
        enum: ['a1-metric', 'a2-metric', 'a3-metric', 'us-24x36', 'us-18x24', 'a4-desk'],
        description: 'Reference cutting-mat size preset.',
      },
      matWidthMm: { type: 'number', description: 'Custom reference mat width in mm (80..3000).' },
      matHeightMm: { type: 'number', description: 'Custom reference mat height in mm (80..3000).' },
      unit: { type: 'string', enum: ['mm', 'in'], description: 'Display unit.' },
      theme: {
        type: 'string',
        enum: ['dark-fabric', 'light-fabric', 'blueprint-cyan'],
        description: 'Dark-room projection contrast theme.',
      },
      lineWidthPx: { type: 'number', description: 'Projected vector line thickness (1.0..6.0).' },
      showRulerGrid: { type: 'boolean', description: 'Show physical ruler grid.' },
      seamMatchColors: { type: 'boolean', description: 'Color-code paired seam edges.' },
      grainLock: { type: 'boolean', description: 'Lock rotation to 90° grainline steps.' },
      layerToggles: {
        type: 'object',
        additionalProperties: true,
        description: 'Map of craft layer name to boolean visibility (e.g. { "PUNCH": true, "CUT": true }).',
      },
      openPanel: { type: 'boolean', description: 'Open or close the docked Projector control & overview panel in Studio.' },
    },
  },
  {
    name: 'arrange_projector_piece',
    action: 'arrange_projector_piece',
    description:
      'Arrange pattern pieces on the Cutting-Table Projector mat (streams live to the physical cutting table): move (xMm/yMm or dxMm/dyMm), rotate, mirror H/V, hide/show a specific piece, run autoNest, or auto-shift pieces clear of marked leather scars (avoidScars=true).',
    parameters: {
      panel: { type: 'string', description: 'Panel name (e.g. front, flap, front_bodice). Omit when autoNest=true or avoidScars=true.' },
      xMm: { type: 'number', description: 'Absolute center X coordinate on cutting mat (mm).' },
      yMm: { type: 'number', description: 'Absolute center Y coordinate on cutting mat (mm).' },
      dxMm: { type: 'number', description: 'Relative X shift in mm.' },
      dyMm: { type: 'number', description: 'Relative Y shift in mm.' },
      rotationDeg: { type: 'number', description: 'Piece rotation in degrees (0..359).' },
      mirrorX: { type: 'boolean', description: 'Mirror horizontally.' },
      mirrorY: { type: 'boolean', description: 'Mirror vertically.' },
      hidden: { type: 'boolean', description: 'Hide or show this piece.' },
      autoNest: { type: 'boolean', description: 'Re-pack all pieces cleanly inside the cutting mat.' },
      avoidScars: { type: 'boolean', description: 'Automatically nudge overlapping pieces clear of marked leather scar circles.' },
    },
  },
  {
    name: 'manage_projector_scars',
    action: 'manage_projector_scars',
    description:
      'Add, update, remove, or clear Hide-Aware Leather Scar / Fabric Defect avoidance markers on the Cutting-Table Projector mat (updates live on the physical table).',
    parameters: {
      op: { type: 'string', required: true, enum: ['add', 'update', 'remove', 'clear'], description: 'Operation to perform.' },
      id: { type: 'string', description: 'Scar ID (required for update/remove).' },
      xMm: { type: 'number', description: 'Scar center X on cutting mat (mm).' },
      yMm: { type: 'number', description: 'Scar center Y on cutting mat (mm).' },
      radiusMm: { type: 'number', description: 'Avoidance circle radius in mm (8..250, default 28).' },
      label: { type: 'string', description: 'Optional scar label (e.g. "Hide Scar 1", "Brand Mark").' },
    },
  },
  {
    name: 'undo_edit',
    action: 'undo_edit',
    description: 'Undo the latest edit in Studio History (including material, param, body, or Draft edits).',
    parameters: {},
  },
  {
    name: 'redo_edit',
    action: 'redo_edit',
    description: 'Redo the next undone edit in Studio History.',
    parameters: {},
  },
];

const allowedActions = new Set(definitions.map((d) => d.action));
export function allowsStudioCommand(action) {
  return allowedActions.has(action);
}

export function buildStudioTools() {
  return definitions.map((definition) =>
    defineTool({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        const bridgeUrl = process.env.LUNAR_BRIDGE_URL;
        const bridgeToken = process.env.LUNAR_BRIDGE_TOKEN;
        if (!bridgeUrl || !bridgeToken) {
          throw new Error('LunarStitch DSH bridge URL/token not configured.');
        }
        const response = await fetch(bridgeUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bridgeToken}`,
          },
          body: JSON.stringify({
            ...(args ?? {}),
            action: definition.action,
          }),
          signal: exec?.signal,
        });
        const data = await response.json();
        if (!response.ok || data.error) {
          throw new Error(data.error ?? `LunarStitch Bridge HTTP ${response.status}`);
        }
        return JSON.stringify(data.result ?? { ok: true });
      },
    }),
  );
}

export function apply(ctx) {
  for (const tool of buildStudioTools()) {
    ctx.tools.register(tool);
  }
}
