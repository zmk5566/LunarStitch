# LunarStitch v2 TODO

> **Project Focus (ACM DIS)**: A craft-aware, plugin-extensible parametric prototyping studio for non-technical fashion and leather designers — combining tactile materiality (L1–L4 seam/stitch/hardware/closure craft details), unified real-time + off-thread Web Worker equilibrium thin-shell physics, 1:1 printable PDF/DXF fabrication, and an agency-preserving cybernetic Human-AI Co-Design loop backed by Cordis + Plan-9 VFS + Browser OPFS.

---

## Phase 1 — Cordis + VFS + Multi-Domain Skeleton (Completed)
- [x] Cordis microkernel (`@lunarstitch/core`) with reversible effect registries (`shape` including `polygon`, `pathKind`, `materialProfile`, `surface`, `seamPlanner`, `blockCompiler`, `exportLayer`, `fixtureKind`, `mesher`, `arrangementStrategy`, `solver`)
- [x] Plan-9-style VFS (`@lunarstitch/vfs`) with virtual mounts, CoW Overlays, stale-revision guard, Node FS mount, **Browser OPFS persistent mount (`/workspace`)**, and DSH `ctx.fs` adapter
- [x] Extensible `.lunar` DSL compiler (`@lunarstitch/plugin-dsl-lunar`) mounted at `/compiled`, supporting first-class `hardware`, `closure`, `form`, and mass/force units (`g`, `kg`, `N`)
- [x] Leathercraft extracted cleanly into `@lunarstitch/plugin-leather` (active demos: MacBook 13 Sleeve, Lunar Mini Satchel 220)
- [x] Apparel pattern plugin (`@lunarstitch/plugin-apparel`) with curved slopers, darts, notches, grainlines, seam allowances, and fabric seams (Tailored Linen Bodice Block, A-Line Denim Skirt, DIS Fit-Study Studio Vest, Draped Circular Capelet)
- [x] Parametric Mannequin plugin (`@lunarstitch/plugin-mannequin`) with superellipse torso, ASTM `XS–XL` + `male-m` presets, landmarks, collider proxy, collision-free 3D pre-wrap, and external GLB VFS hook
- [x] Unified Support Forms (`form` blocks + `.STL` upload) for bag payloads & interior molds (6-DOF gravity-coupled `Dynamic` + `Static` + `Empty` modes)
- [x] Layered fabrication exporter & importer (`@lunarstitch/plugin-fabrication`) mounted at `/out`:
  - [x] SVG (`/out/project.svg`), R12 DXF (`/out/project.dxf`), BOM, and per-material job bundle
  - [x] **True 1:1 physical-mm tiled vector PDF exporter** (`/out/project-a4.pdf`, `/out/project-a0.pdf`) with `50mm × 50mm` calibration square and corner registration crosshairs
  - [x] **AAMA/ASTM & R12 DXF → `.lunar` importer** (`importDxfToLunar`) + Studio 1-click `Import DXF`
- [x] Exact 3D collision & clearance oracle (`/scene/collision-audit.json` + CI `collisionFree === true`)
- [x] Exact 2D→3D continuum strain, fit, and seam oracles (`/scene/strain-audit.json`, `/scene/fit-audit.json`, `/scene/seam-audit.json`) + 3D **Strain Heatmap** mode
- [x] 3D ↔ Material correspondence: physical-mm UVs (`panelCoordsMm` + `grain_angle`), vendored Poly Haven CC0 leather PBR maps + procedural fabric weave PBR maps, live 2D↔3D point-to-point hover correspondence, and Panel/Material Inspector

## Phase 2 — Unified Single-Pipeline 2D CDT Mesher & SIGGRAPH AVBD Physics Engine (Completed)
- [x] Standalone 2D Constrained Delaunay Triangulation plugin (`@lunarstitch/plugin-mesher`) with isotropic hex Steiner grid, physical dart V-slits, dihedral hinges, seam chain bindings, and `/mesher` VFS mount (single authoritative pipeline shared by Pre-Wrap, Interactive, and Pro!)
- [x] **Formal Cordis `ArrangementStrategy` Registry** (`ctx.lunar.registerArrangementStrategy(...)`) + `/scene/arrangement.json` import/export (`capelet-shoulder-drape@1`, `mannequin-wrap@1`, `seam-graph-bag-fold@1`, `flat-tabletop@1`)
- [x] Unified SIGGRAPH 2024/2025 **AVBD Thin-Shell Continuum Solver** (`@lunarstitch/plugin-physics`):
  - [x] Orthotropic Baraff-Witkin 2D membrane + Bergou 2006 quadratic isometric bending + rigid-motion-invariant Rayleigh strain-rate damping
  - [x] **Interactive 60fps** mode + **Pro deterministic quasi-static equilibrium** mode with interaction-locked progress modal
  - [x] **Off-Main-Thread Web Worker Solver Channel** (`avbd-worker.ts` + `AvbdWorkerClient`) using zero-copy Transferable `Float32Array` frames with transparent Node fallback
  - [x] Coupled Vertex-Triangle (V-T) inter-panel & self-contact barriers with crease-aware multi-half-space retention
  - [x] True-polar 3D Euclidean mannequin SDF with C∞ concave-corner Boltzmann normal smoothing + tight IPC Coulomb static friction
  - [x] **Topological Union-Find Seam & Dart Welding** + 6-DOF dynamic rigid payload coupling + LRA inextensible hanging strap tethers
  - [x] **External Differentiable Physics Reference Backend** (`backends/pro-bridge-python/server.py`) implementing `lunarstitch.pro-bridge@1` HTTP solving with analytic `parameterGradients` + Studio connector UI

## Phase 3 — Craft Materiality (L1–L4) & DIS Cybernetic Human-AI Co-Design (Completed)
- [x] **L1–L4 Tactile Craft Rendering**: 3D arched stitches (14° slanted waxed saddle stitch + 32° French pricking-iron slits, denim twin topstitch, lockstitch, backtack), solid true-thickness leather shells, seam puckering & hot fileteuse crease groove, first-class single-source-of-truth hardware (`rivet`, `tack_button`, `grommet`, `buttonhole`, `bartack`), and first-class bag closures (hidden ultra-thin centered flat `magnetic_snap` disc with pull-open & auto-snap + mechanical `tuck_lock` craft)
- [x] **Cybernetic DSH Toolset & Live Bridge (`@lunarstitch/plugin-dsh`, `/cybernetic` VFS mount)**:
  - [x] `lunar_diagnose_fit`, `lunar_patch_param`, `lunar_evaluate_proposal`, `lunar_render_views`, `lunar_grade_audit`, `lunar_auto_optimize`
  - [x] **Live DSH HTTP + SSE Tool Bridge** (`@lunarstitch/plugin-dsh/bridge`) exposing `GET /tools`, `POST /tools/:name`, `GET/PUT /vfs/*`, and `GET /events`
- [x] **DIS Non-Technical Designer Studio Experience**:
  - [x] Zero-code `Design Assist` panel with interactive fit sliders, 1-click `Auto-Refine Fit`, inline **`Before → After` side-by-side strain visual diff** inside proposal cards, 4-view gallery, `Download Trace JSON`, Browser **OPFS auto-persistence**, and dedicated `DIS Fit-Study Studio Vest` + `Draped Circular Capelet` showcase demos

## Phase 4 — Future Geometric Complexity & Physical Cutting-Table Extensions
- [ ] **Set-in Sleeves & Sleeve-Cap Ease**: 3D armhole-to-sleeve-cap ease gathering, cylindrical arm collider, and curved ease-welded seam topology (dedicated sleeved garment demo)
- [ ] **Multi-Layer Garment Stacking**: Layered shirt + jacket / outer shell + lining sequential solving on top of the V-T inter-layer barrier
- [ ] **Additional Structured Leather Craft**: Accordion gussets, zipper gusset strips, and D-ring hardware force anchors (dedicated bag demo)
- [ ] **Physical Cutting-Table Projection & Ecosystem**: WebXR cutting-table projection overlay and GarmentCode parametric bridge
