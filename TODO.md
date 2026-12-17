# LunarStitch v2 TODO

## Phase 1 — Cordis + VFS + Multi-Domain Skeleton (Completed / Finalizing)
- [x] Cordis microkernel (`@lunarstitch/core`) with reversible effect registries
- [x] Plan-9-style VFS (`@lunarstitch/vfs`) with virtual mounts, CoW Overlays, stale-revision guard, Node FS mount, and DSH `ctx.fs` adapter
- [x] Extensible `.lunar` DSL compiler (`@lunarstitch/plugin-dsl-lunar`) mounted at `/compiled`
- [x] Legacy leathercraft extracted cleanly into `@lunarstitch/plugin-leather` (all 5 v1 examples passing)
- [x] Apparel pattern plugin (`@lunarstitch/plugin-apparel`) with curved slopers, darts, notches, grainlines, seam allowances, and fabric seams
- [x] Parametric Mannequin plugin (`@lunarstitch/plugin-mannequin`) with superellipse torso, landmarks, collider proxy, collision-free 3D pre-wrap, and external GLB VFS hook
- [x] Layered fabrication exporter (`@lunarstitch/plugin-fabrication`) mounted at `/out`
- [x] Direct DeepSeek Harness plugin (`@lunarstitch/plugin-dsh`) + `lunarstitch.patch.yml` + CLI
- [x] Minimal browser Studio (`@lunarstitch/studio`) with 2D SVG, 3D Mannequin viewport, VFS tree, Cordis plugin toggles, and DSH Overlay sandbox
- [x] Exact 3D collision & clearance oracle (`/scene/collision-audit.json` + CI `collisionFree === true`)
- [x] Exact 2D→3D continuum strain & fit oracles (`/scene/strain-audit.json`, `/scene/fit-audit.json`) + 3D **Strain Heatmap** mode in Studio
- [x] 3D ↔ Material correspondence: deformation-invariant physical-mm UVs (`panelCoordsMm` + `grain_angle`), vendored Poly Haven CC0 leather PBR maps + procedural fabric weave PBR maps, `MeshPhysicalMaterial`, and live Panel/Material Inspector

## Architectural Principles Locked From Phase 1 Evaluation
1. **Multi-Channel VFS Audit Oracles (Never Trust Single-View Visuals or Scalar Collision Alone)**
   - Both human designers and DeepSeek Harness / VLM agents read the exact same structured virtual files under `/scene/`:
     - `/scene/collision-audit.json` (signed vertex clearance + triangle-triangle intersection count)
     - `/scene/strain-audit.json` (triangle deformation gradient $F$ principal stretches $\sigma_{\max}, \sigma_{\min}$, flagging non-physical distortion automatically)
     - `/scene/fit-audit.json` (pattern circumference minus dart intake vs. mannequin bust/waist/hip measurements → real wearing ease in mm)
     - [ ] `/scene/seam-audit.json` (paired `path_a` / `path_b` 3D gap & left-right symmetry error)
     - [ ] Canonical multi-view camera rig (front, back, left/right side, top-down collar) for repeatable visual evaluation & VLM agent inspection
2. **Honest Evidence Boundaries (Preventing Visual Deception)**
   - Explicitly distinguish **`Pre-Wrap (Non-Physical)`** arrangement from **`Physical Drape`** once `plugin-physics` runs.
   - Keep **Strain Heatmap** one click away so any non-isometric stretch hidden by smooth shading is immediately visible instead of masquerading as real tailoring fit.
3. **Clean Two-Stage Separation: Pluggable Arrangement → Generic Physics**
   - **Stage A (`ArrangementStrategy` plugin)**: responsible *only* for producing a `Collision: 0`, topologically valid initial 3D placement around mannequins/fixtures (never faking physical drape).
   - **Stage B (`@lunarstitch/plugin-physics`)**: consumes the collision-free initial 3D mesh + authoritative 2D `panelCoordsMm` rest state + `material.mechanics` + `PhysicsColliderProxy[]` to relax stretch back to real cloth/leather mechanics, close darts & seams, and settle under gravity.
   - [ ] Formalize `ctx.lunar.registerArrangementStrategy(...)` so mannequin wrap, leather box-fold assembly, and external `/scene/arrangement.json` imports are interchangeable Cordis plugins.

## Phase 2 — Physics Engine Rewrite (`@lunarstitch/plugin-physics`)
See [`docs/physics-engine-todo.md`](docs/physics-engine-todo.md) for the full design checklist:
- [ ] Domain-neutral constrained isotropic triangulation (respecting curved armholes, darts, and stitch routes)
- [ ] Rest-metric membrane + orthotropic warp/weft + shear + bending constitutive solver (zero per-artifact JS hacks)
- [ ] Progressive dart closure (`dart` leg-to-leg constraints) and seam contraction (`saddle`, `lockstitch`, `overlock`, `french`)
- [ ] Mannequin analytical/mesh SDF contact + multi-layer self-contact (XPBD vs. implicit/IPC WASM backend)
- [ ] Execution worker architecture (TS Web Worker vs. Rust/C++ WASM vs. external Warp/Taichi VFS bridge)

## Phase 3 — Research & Collaboration Extensions
- [ ] Grading plugin (`@lunarstitch/plugin-grading`) driven by mannequin size tables
- [ ] AAMA/ASTM DXF importer & GarmentCode bridge plugin
- [ ] WebXR / AR pattern-making overlay plugin for cutting table / mannequin projection
- [ ] Browser OPFS persistent VFS mount + live `DeepSeekHarness` WebSocket bridge in Studio
