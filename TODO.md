# LunarStitch v2 TODO

> **Project Focus (ACM DIS)**: A craft-aware, plugin-extensible parametric prototyping studio for non-technical fashion and leather designers — combining tactile materiality (L1–L4 seam/stitch/hardware craft details), unified real-time + equilibrium thin-shell physics, and an agency-preserving cybernetic Human-AI Co-Design loop backed by Cordis + Plan-9 VFS.

---

## Phase 1 — Cordis + VFS + Multi-Domain Skeleton (Completed)
- [x] Cordis microkernel (`@lunarstitch/core`) with reversible effect registries
- [x] Plan-9-style VFS (`@lunarstitch/vfs`) with virtual mounts, CoW Overlays, stale-revision guard, Node FS mount, and DSH `ctx.fs` adapter
- [x] Extensible `.lunar` DSL compiler (`@lunarstitch/plugin-dsl-lunar`) mounted at `/compiled`
- [x] Legacy leathercraft extracted cleanly into `@lunarstitch/plugin-leather` (all 5 v1 examples passing)
- [x] Apparel pattern plugin (`@lunarstitch/plugin-apparel`) with curved slopers, darts, notches, grainlines, seam allowances, and fabric seams
- [x] Parametric Mannequin plugin (`@lunarstitch/plugin-mannequin`) with superellipse torso, ASTM `XS–XL` + `male-m` presets, landmarks, collider proxy, collision-free 3D pre-wrap, and external GLB VFS hook
- [x] Unified Support Forms (`form` blocks + `.STL` upload) for bag payloads & interior molds
- [x] Layered fabrication exporter (`@lunarstitch/plugin-fabrication`) mounted at `/out` (SVG, R12 DXF, BOM, job manifest)
- [x] Exact 3D collision & clearance oracle (`/scene/collision-audit.json` + CI `collisionFree === true`)
- [x] Exact 2D→3D continuum strain, fit, and seam oracles (`/scene/strain-audit.json`, `/scene/fit-audit.json`, `/scene/seam-audit.json`) + 3D **Strain Heatmap** mode
- [x] 3D ↔ Material correspondence: physical-mm UVs (`panelCoordsMm` + `grain_angle`), vendored Poly Haven CC0 leather PBR maps + procedural fabric weave PBR maps, live 2D↔3D point-to-point hover correspondence, and Panel/Material Inspector

## Phase 2 — Standalone 2D CDT Mesher & SIGGRAPH AVBD Physics Engine (Completed)
- [x] Standalone 2D Constrained Delaunay Triangulation plugin (`@lunarstitch/plugin-mesher`) with isotropic hex Steiner grid, physical dart V-slits, dihedral hinges, seam chain bindings, and `/mesher` VFS mount
- [x] Dual-domain Stage A arrangement (`MannequinWrap` + generic `SeamGraphFoldStrategy`) emitting canonical solver-agnostic `SolverIR` (`/scene/solver-ir.json`)
- [x] Unified SIGGRAPH 2024/2025 **AVBD Thin-Shell Continuum Solver** (`@lunarstitch/plugin-physics`):
  - [x] Orthotropic Baraff-Witkin 2D membrane + Bergou 2006 quadratic isometric bending + rigid-motion-invariant Rayleigh strain-rate damping
  - [x] **Interactive 60fps** mode + **Pro deterministic quasi-static equilibrium** mode with interaction-locked progress modal
  - [x] True-polar 3D Euclidean mannequin SDF with C∞ concave-corner Boltzmann normal smoothing + tight IPC Coulomb static friction
  - [x] **Topological Union-Find Seam & Dart Welding** (shared 3D simulation DOFs with preserved per-triangle 2D rest metrics → mathematically `0.00 mm` watertight seams & darts from `t = 0`)
  - [x] External research solver protocol `lunarstitch.pro-bridge@1` (`/physics/pro-bridge/job.json`)

## Phase 3 — Craft Materiality (L1–L4) & Cybernetic Human-AI Co-Design (DIS Milestone)
- [x] **L1 Craft Rendering**: Single-draw-call barycentric `InstancedMesh` 3D arched stitches (14° slanted waxed saddle stitch + 32° French pricking-iron slits, denim twin topstitch, apparel lockstitch & dart lines)
- [x] **L2 Craft Rendering**: Seam/dart crease normal perturbation + subtle micro-AO + solid true-thickness leather shells (grain + flesh + glossy burnished edge paint) + seam-valley bridge strips
- [x] **L3 Craft Rendering**: Seam puckering & leather stitch-tension dimpling, hand-creased leather edge groove (hot fileteuse crease line), and finished apparel hem/neckline turn-up fold + hem topstitch
- [x] **L4 Craft Rendering**: Craft hardware & stress-point reinforcements (antique-copper denim rivets & bar-tacks, leather saddle backtack double-stitches & structural corner rivets) + procedural 3-ply twisted/waxed thread normal & roughness micro-shading
- [x] **Cybernetic DSH Toolset (`@lunarstitch/plugin-dsh`, `/cybernetic` VFS mount)**:
  - [x] `lunar_diagnose_fit` (0–100 Fit Score, landmark-grounded hotspots, actionable parameter levers)
  - [x] `lunar_patch_param` (semantic syntax-validated parameter & block property actuator on CoW Overlay)
  - [x] `lunar_evaluate_proposal` (sandboxed What-If Pro AVBD physics evaluation with `Before → After` deltas)
  - [x] `lunar_render_views` (headless 3D Painter's-algorithm shaded/strain SVG + live WebGL capture hook)
  - [x] `lunar_grade_audit` (5-size ASTM grading `XS–XL` + dual-domain leather `paramSweep`)
  - [x] `lunar_auto_optimize` (autonomous multi-round sandboxed coordinate optimizer producing a single verified Guarded Proposal + `/cybernetic/decision-trace.json` reflective log for DIS studies)
- [x] **DIS Non-Technical Designer Studio Experience**: Zero-code `Design Assist` panel with interactive fit sliders, 1-click `Auto-Refine Fit`, inline 4-view visual strain gallery, plain-language `Before → After` evidence cards, and collapsed advanced source tools

## Phase 4 — Future Geometric Complexity & Research Extensions (Deferred Scope)
- [ ] **Set-in Sleeves & Sleeve-Cap Ease**: 3D armhole-to-sleeve-cap ease gathering, cylindrical arm collider, and curved ease-welded seam topology
- [ ] **Multi-Layer Garment Stacking & Self-Collision**: Layered shirt + jacket / outer shell + lining with strict inter-layer separation barriers
- [ ] **Complex Structured Leather Construction**: Accordion gussets, zipper gusset strips, magnetic clasps, D-ring hardware force anchors
- [ ] **External Differentiable Physics Backend**: Reference Python NVIDIA Warp / DiffCloth HTTP server implementing `lunarstitch.pro-bridge@1` with analytic `parameterGradients`
- [ ] **Formal `ArrangementStrategy` Registry**: Pluggable `ctx.lunar.registerArrangementStrategy(...)` + external `/scene/arrangement.json` imports
- [ ] **Industry Interop & Physical Cutting Table**: AAMA/ASTM DXF importer, GarmentCode bridge, WebXR cutting-table projection overlay, Browser OPFS persistent VFS + live DSH WebSocket bridge
