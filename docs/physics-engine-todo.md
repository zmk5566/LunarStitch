# Phase 2 TODO: Physics Engine Rewrite

This document captures the clean boundary and lessons learned from both v1
(`LunarStitch`) and Phase 1 multi-view/collision/strain auditing before writing
the new `@lunarstitch/plugin-physics` solver.

## 1. Why v1 simulation was deliberately NOT ported

In v1, physics accumulated per-artifact special cases:
- Separate hardcoded runtime models per bag (`sleeve-model.js`, `bag-model.js`,
  `courier-model.js`, `mini-satchel-model.js`, `runtime-model-registry.js`).
- Mixing initial 3D arrangement hacks with dynamic solver constraints.
- Ad-hoc seam-core contact deletion heuristics and example-specific cage spacing.

None of that belongs in the core kernel or in craft plugins.

## 2. Core Design Insights Locked From Phase 1

1. **Strict Two-Stage Pipeline: `ArrangementStrategy` → `PhysicsSolver`**
   - **Stage A (Arrangement Plugin)**: Produces a **collision-free (`Collision: 0`)**,
     topologically valid initial 3D embedding (e.g., front bodice in front of chest,
     back behind back, shoulder straps above the shoulder cap, leather gusset folded
     around body) while preserving exact authoritative 2D rest coordinates
     (`panelCoordsMm`) on every vertex.
   - **Stage B (Physics Solver Plugin)**: Never hardcodes bag or garment names.
     Consumes:
     - Authoritative 2D rest triangles (`panelCoordsMm`) from `PanelMesh3D`
     - Collision-free initial 3D vertex positions from Stage A
     - Material mechanics (`thicknessM`, `arealDensityKgM2`, `workingStrainX/Y`,
       `complianceScale.{stretch,shear,bend}`, `frictionCoefficient`, `grainAngleRad`)
     - Explicit seams (`pathA`/`pathB` paired correspondence) & apparel `dart` legs
     - `PhysicsColliderProxy[]` (mannequin superellipse slices / mesh SDF / table / rod)
   - Because Stage A guarantees a collision-free homotopy class, Stage B focuses
     100% on real mechanics: relaxing the pre-wrap's non-physical `~2.3×` shoulder
     stretch back to `~1.00–1.05×`, sewing darts into real bust shaping, and letting
     gravity drape the neckline onto the collarbone.

2. **Multi-Channel VFS Audit Oracles (Shared by Humans, CI, and DSH Agents)**
   Every simulation tick / checkpoint emits structured, inspectable VFS artifacts:
   - `/scene/collision-audit.json` — signed clearance (mm), penetrating vertex count,
     triangle-triangle intersection count.
   - `/scene/strain-audit.json` — exact triangle deformation gradient $F$ principal
     stretches ($\sigma_{\max}, \sigma_{\min}$) so solver instability or artificial
     over-stretching is caught immediately.
   - `/scene/fit-audit.json` — real ease (pattern width minus dart intake vs.
     mannequin circumference) so fit errors are never disguised by visual smoothing.
   - `/scene/seam-audit.json` (planned) — 3D residual gap across every compiled seam
     and left-right symmetry deviation.

3. **Honest Evidence Boundaries in UI**
   - Always distinguish **`Pre-Wrap (Non-Physical)`** from **`Physical Drape`**.
   - Keep **Strain Heatmap** available in BOTH modes so designers can directly compare
     pre-wrap distortion against post-physics relaxed strain.
   - Authoritative fabrication outputs (`/out/**`) remain strictly independent of
     simulation mesh discretization.

## 3. Target Solver Architecture & Open Decisions for Phase 2 Discussion

- [ ] **Meshing**: Constrained isotropic Delaunay triangulation in 2D `panel-mm` space
      respecting curved armholes, `dart` cut/fold lines, and `STITCH_MARK` routes
      (replacing scanline strips for dynamic simulation while keeping scanline strips
      as an ultra-fast static preview option).
- [ ] **Constitutive model**: Orthotropic StVK / Baraff-Witkin stretch-shear-bend
      aligned with `material.fabrication.grainAngleRad` (warp vs. weft vs. bias shear)
      covering both soft woven/knit fabrics and high-bending vegetable-tanned leather.
- [ ] **Constraint assembly**: Progressive unilateral seam contraction + dart closure
      with strain-capped continuation (no infinite rubber-band explosion).
- [ ] **Contact backend**:
  - Fast interactive path: analytical mannequin SDF + spatial-hash broad phase +
    CCD topology guards.
  - High-accuracy path: optional Rust/C++ WASM IPC / Tight Inclusion backend or
    external VFS/WebSocket bridge (Warp / Taichi / DiffCloth).
- [ ] **Execution**: Dedicated Web Worker (`SharedArrayBuffer` / transferable typed
      arrays) so UI stays locked at 60 fps and solver crashes never corrupt `/src`.
