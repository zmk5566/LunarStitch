# LunarStitch v2 TODO

> **Project Focus (ACM DIS)**: A craft-aware, plugin-extensible parametric prototyping studio for non-technical fashion and leather designers — combining tactile materiality (L1–L4 seam/stitch/edge-finish/hardware/closure/zipper craft details), unified real-time + off-thread Web Worker equilibrium thin-shell physics, 1:1 printable PDF/DXF fabrication, and an agency-preserving cybernetic Human-AI Co-Design loop backed by Cordis + Plan-9 VFS + Browser OPFS.

---

## Phase 1 — Cordis + VFS + Multi-Domain Skeleton (Completed)
- [x] Cordis microkernel (`@lunarstitch/core`) with reversible effect registries (`shape` including `polygon` with `seam_allowance`, `pathKind`, `materialProfile`, `surface`, `seamPlanner`, `blockCompiler`, `exportLayer`, `fixtureKind`, `mesher`, `arrangementStrategy`, `solver`)
- [x] Plan-9-style VFS (`@lunarstitch/vfs`) with virtual mounts, CoW Overlays, stale-revision guard, Node FS mount, **Browser OPFS persistent mount (`/workspace`)**, and DSH `ctx.fs` adapter
- [x] Extensible `.lunar` DSL compiler (`@lunarstitch/plugin-dsl-lunar`) mounted at `/compiled`, supporting first-class `hardware` (including `d_ring`), `closure`, `edge_finish`, `gusset_fold`, `form`, `layer_order`, and mass/force units (`g`, `kg`, `N`)
- [x] Leathercraft extracted cleanly into `@lunarstitch/plugin-leather` (active demos: MacBook 13 Sleeve, Lunar Mini Satchel 220, **Lunar Accordion Zip Camera Bag**)
- [x] Apparel pattern plugin (`@lunarstitch/plugin-apparel`) with curved slopers (`bodice_front`, split **`bodice_front_left` / `bodice_front_right`**, `bodice_back`, `skirt_panel`, `sleeve_panel` with split `cap_right`/`cap_left`), darts, notches, grainlines, seam allowances, first-class **`edge_finish`** (`rolled_hem`, `turned_hem`, `bias_bound`, `overlock_hem` → 2D `EDGE_FINISH` layer + 3D hem/binding stitches 1:1), and fabric seams (Tailored Linen Bodice Block, **Tailored Short-Sleeve Top**, **Men's Short-Sleeve Work Shirt**, **Layered Shirt & Vest Ensemble**, DIS Fit-Study Studio Vest, Draped Circular Capelet, A-Line Denim Skirt)
- [x] Parametric Mannequin plugin (`@lunarstitch/plugin-mannequin`) with superellipse torso, full ASTM **Female (`XS–XL`) & Male (`S–XL`)** anatomical sculpting, 3D **Body Type · Size · Arm Form (`No Arms` / `Half Arm` / `Full + Hand`) + default reset (`↺`)**, sculpted **Stockman Paris warm-wood articulated hands** (ball wrist joint + curved palm/fingers + opposing thumb), landmarks, collider proxy, collision-free 3D pre-wrap, and external GLB VFS hook
- [x] Unified Support Forms (`form` blocks + `.STL` upload) for bag payloads & interior molds (6-DOF gravity-coupled `Dynamic` + `Static` + `Empty` modes)
- [x] Layered fabrication exporter & importer (`@lunarstitch/plugin-fabrication`) mounted at `/out`:
  - [x] SVG (`/out/project.svg`), R12 DXF (`/out/project.dxf`), BOM, and per-material job bundle (with color-coded 2D layer chips: `CUT`, `SEW_LINE`, `STITCH_MARK`, `EDGE_FINISH`, `FOLD`, `ZIPPER`, `PUNCH`, `DART`, `NOTCH`, `GRAINLINE`, `HARDWARE`)
  - [x] **True 1:1 physical-mm tiled vector PDF exporter** (`/out/project-a4.pdf`, `/out/project-a0.pdf`) with `50mm × 50mm` calibration square and corner registration crosshairs
  - [x] **AAMA/ASTM & R12 DXF → `.lunar` importer** (`importDxfToLunar`) + Studio 1-click `Import DXF`
- [x] Exact 3D collision & clearance oracle (`/scene/collision-audit.json` + CI `collisionFree === true` across torso, arm capsules, and rigid payloads)
- [x] Exact 2D→3D continuum strain, fit, and seam oracles (`/scene/strain-audit.json`, `/scene/fit-audit.json`, `/scene/seam-audit.json`) + 3D **Strain Heatmap** mode
- [x] 3D ↔ Material correspondence: physical-mm UVs (`panelCoordsMm` + `grain_angle`), vendored Poly Haven CC0 leather PBR maps + procedural fabric weave PBR maps, live 2D↔3D point-to-point hover correspondence, and Panel/Material Inspector

## Phase 2 — Unified Single-Pipeline 2D CDT Mesher & SIGGRAPH AVBD Physics Engine (Completed)
- [x] Standalone 2D Constrained Delaunay Triangulation plugin (`@lunarstitch/plugin-mesher`) with isotropic hex Steiner grid, physical dart V-slits, dihedral hinges, seam chain bindings, and `/mesher` VFS mount (single authoritative pipeline shared by Pre-Wrap, Interactive, and Pro!)
- [x] **Formal Cordis `ArrangementStrategy` Registry** (`ctx.lunar.registerArrangementStrategy(...)`) + `/scene/arrangement.json` import/export (`capelet-shoulder-drape@1`, `mannequin-wrap@1`, `seam-graph-bag-fold@1`, `flat-tabletop@1`)
- [x] Unified SIGGRAPH 2024/2025 **AVBD Thin-Shell Continuum Solver** (`@lunarstitch/plugin-physics`):
  - [x] Orthotropic Baraff-Witkin 2D membrane + Bergou 2006 quadratic isometric bending + rigid-motion-invariant Rayleigh strain-rate damping
  - [x] **Interactive 60fps** mode + **Pro deterministic quasi-static equilibrium** mode with interaction-locked progress modal
  - [x] **Off-Main-Thread Web Worker Solver Channel** (`avbd-worker.ts` + `AvbdWorkerClient`) using zero-copy Transferable `Float32Array` frames with transparent Node fallback
  - [x] Coupled Vertex-Triangle (V-T) inter-panel & self-contact barriers with crease-aware multi-half-space retention and **layer-oriented C1-feathered sequential multi-layer stacking**
  - [x] True-polar 3D Euclidean mannequin SDF + exact tapered-capsule arm SDF with C∞ concave-corner/armpit Boltzmann normal smoothing + tight IPC Coulomb static friction
  - [x] **Topological Union-Find Seam & Dart Welding** + eased arc-length sleeve-cap zippers + `#5` metal zipper gauge constraints + 6-DOF dynamic rigid payload coupling + LRA inextensible hanging strap tethers
  - [x] **External Differentiable Physics Reference Backend** (`backends/pro-bridge-python/server.py`) implementing `lunarstitch.pro-bridge@1` HTTP solving with analytic `parameterGradients` + Studio connector UI

## Phase 3 — Craft Materiality (L1–L4) & DIS Cybernetic Human-AI Co-Design (Completed)
- [x] **L1–L4 Tactile Craft Rendering (Strict Single Source of Truth)**:
  - [x] 3D arched stitches (14° slanted waxed saddle stitch + 32° French pricking-iron slits, denim twin topstitch, lockstitch, backtack), solid true-thickness leather shells, seam puckering & hot fileteuse crease groove
  - [x] First-class **`edge_finish`** craft (`rolled_hem`, `turned_hem`, `bias_bound`, `overlock_hem`) matching 2D `EDGE_FINISH` layer & fold ticks 1:1 with 3D hem/binding stitches
  - [x] First-class hardware (`rivet`, `tack_button`, `grommet`, `buttonhole`, `bartack`, **`d_ring`**) and interactive paired closures (garment **`button`** through overlapping stitched keyhole placket with live `Buttons: Closed / Open` + bag hidden flat `magnetic_snap` & mechanical `tuck_lock`)
  - [x] First-class **`zipper`** craft (`#5` brass interlocking 3D metal teeth, dark woven tape bridge, and sculpted slider puller matching 2D `ZIPPER` layer 1:1)
- [x] **Cybernetic DSH Toolset & Live Bridge (`@lunarstitch/plugin-dsh`, `/cybernetic` VFS mount)**:
  - [x] `lunar_diagnose_fit`, `lunar_patch_param`, `lunar_evaluate_proposal`, `lunar_render_views`, `lunar_grade_audit`, `lunar_auto_optimize`
  - [x] **Live DSH HTTP + SSE Tool Bridge** (`@lunarstitch/plugin-dsh/bridge`) exposing `GET /tools`, `POST /tools/:name`, `GET/PUT /vfs/*`, and `GET /events`
- [x] **DIS Non-Technical Designer Studio Experience**:
  - [x] **Calm Designer-First Studio UI & Host-Aware DSH Embedding (`apps/studio/`)**: uncluttered default `Design` mode (zero technical overload; full `VFS / Plugins / Assist / Source / Physics Telemetry` on demand via `Tech` toggle), 1-click view switcher (`3D + 2D | 3D | 2D` + `⇅/⇄` split orientation), drag-to-resize splitters & individual pane collapse/expand with `localStorage` persistence, right-hand **multimodal Co-Designer LLM sidebar** (image & multi-file upload, drag-and-drop, clipboard paste, 1-click `📷 3D` snapshot, inline `Before → After` VFS CoW proposal cards, DeepSeek/OpenAI/Ollama + built-in local fallback), and automatic chat suppression when embedded inside **DeepSeek Harness** (`?host=dsh` / iframe / `dsh:host-ready` handshake)
  - [x] Zero-code `Design Assist` panel with interactive fit sliders, 1-click `Auto-Refine Fit`, inline **`Before → After` side-by-side strain visual diff** inside proposal cards, 4-view gallery, `Download Trace JSON`, Browser **OPFS auto-persistence**, and dedicated `DIS Fit-Study Studio Vest` + `Draped Circular Capelet` showcase demos

## Phase 4 — Geometric Complexity & Physical Cutting-Table Extensions
- [x] **Set-in Sleeves & Sleeve-Cap Ease**: Tapered anatomical mannequin arm colliders (`arms = true`), split `cap_right`/`cap_left` sleeve sloper edges, cylindrical arm-axis Stage A pre-wrap, curved ~9–13% sleeve-cap ease gathering into bodice armholes, and dedicated `Tailored Short-Sleeve Top` demo (`examples/apparel/tailored-short-sleeve-top.lunar`)
- [x] **Multi-Layer Garment Stacking**: Authoritative `layer_order` sequential settling + layer-oriented C1-feathered V-T inter-garment contact barriers, height-aware bodice mapping, and dedicated `Layered Shirt & Vest Ensemble` demo (`examples/apparel/layered-shirt-vest-ensemble.lunar`)
- [x] **Additional Structured Leather Craft**: Isometric inward V-pleat **accordion side gussets** (`gusset_fold = accordion` → 2D `FOLD` + 3D crease/pleat), **top recessed `#5` brass zipper gusset strips** (`seam { type = zipper }` → 2D `ZIPPER` + 3D interlocking teeth/slider/tape), **cast-brass `d_ring` hardware force anchors** carrying the hanging strap + 520g dynamic camera payload, and dedicated `Lunar Accordion Zip Camera Bag` demo (`examples/leather/lunar-accordion-zip-bag.lunar`)
- [ ] **Physical Cutting-Table Projection & Ecosystem**: `@lunarstitch/plugin-projector` (4-point homography desktop cutting-table projection & hide-aware leather nesting — see design & paper case memo in [docs/projector-cutting-table-case.md](docs/projector-cutting-table-case.md)) and GarmentCode parametric bridge
