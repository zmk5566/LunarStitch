# LunarStitch v2

**Everything is a Plugin… including soft-structure, leathercraft, and apparel pattern authoring.**

LunarStitch v2 is a clean-slate architectural reboot built directly on **Cordis** (`@deepseek-ai/cordis`), a Plan-9-style **Virtual File System (VFS)**, and native **DeepSeek Harness (`dsh`)** loadability (inspired by [ShallowGroove](../ShallowGroove/README.md) and [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)).

## Architectural Highlights

1. **Domain-Neutral Cordis Microkernel (`@lunarstitch/core`)**
   - Zero hardcoded craft logic or per-artifact physics models.
   - Panel shapes, path kinds, material profiles, surface presets, custom `.lunar` blocks, seam planners, fixtures, fabrication layers, and physics solvers are all registered via Cordis `ctx.effect()` and unwind cleanly on unload.
2. **Unified VFS Backbone (`@lunarstitch/vfs`)**
   - Every project lives under one mountable POSIX namespace:
     - `/src/**` — editable `.lunar` sources & configs
     - `/compiled/**` — reactive read-only virtual mount (`ir.json`, `bom.json`, `diagnostics.json`, `panels/*.json`, `seams/*.json`)
     - `/out/**` — reactive read-only fabrication mount (`project.svg`, `project.dxf`, `fabrication/materials/<slug>/*`)
     - `/scene/**` — reactive read-only 3D scene mount (`mannequins/*.json`, `mannequins/*.landmarks.json`, `placements.json`, `physics-status.json`)
   - **Copy-on-Write VFS Overlay Branches** (`ctx.vfs.fork()`) natively implement Guarded Agent editing, unified diff inspection, stale-revision rejection, and explicit human Apply — eliminating v1's bespoke `candidate-workspace.js`.
3. **First-Class Craft & Body Plugins**
   - **`@lunarstitch/plugin-leather`**: Absorbs all v1 leathercraft capabilities (soft/medium/firm presets, Poly Haven leather surface, `hole` tools, `saddle` stitch planning, `turned_inside` intent, `PUNCH` SVG/DXF layer, `holes.json`) and compiles all 5 legacy `.lunar` leather examples.
   - **`@lunarstitch/plugin-apparel`**: Curved Bézier garment slopers (`bodice_front`, `bodice_back`, `skirt_panel`, `sleeve_panel`), automatic outward `seam_allowance` cut contours + inner `SEW_LINE`, `dart`, `notch`, `grainline`, woven/knit fabric presets, and `lockstitch` / `overlock` / `french` / `flat_felled` seams.
   - **`@lunarstitch/plugin-mannequin`**: Pure-code parametric dressmaker form (ASTM size presets + custom measurements in mm), anatomical landmarks (`cf_neck`, `bust_l/r`, `cf_waist`, `cf_hip`, `shoulder_l/r`, …), tailoring measurement rings, curved 3D panel wrap placement, collider proxy for Phase 2 physics, and VFS `.glb`/`.obj` import hooks.
   - **`@lunarstitch/plugin-dsh`**: Directly loadable into DeepSeek Harness (`dsh --patch packages/plugin-dsh/lunarstitch.patch.yml`), exposing VFS inspection & Guarded Overlay Proposal tools onto `ctx.tools`.
   - **`@lunarstitch/plugin-physics`**: Clean `SolverService` contract stub. **Physics engine rewrite is deferred to Phase 2** (see [`docs/physics-engine-todo.md`](docs/physics-engine-todo.md)).

## Quick Start

```sh
npm install
npm test
npm run typecheck
npm run dev       # Launch browser Studio (2D SVG + 3D Mannequin + VFS + Cordis Plugins)
npm run build     # Typecheck + production Studio bundle
```

### CLI

```sh
npm run cli -- capabilities
npm run cli -- vfs-tree examples/apparel/tailored-bodice-block.lunar
npm run cli -- compile examples/leather/macbook-13-sleeve.lunar --out dist/sleeve
```

### Load directly into DeepSeek Harness (`dsh`)

```sh
dsh --patch packages/plugin-dsh/lunarstitch.patch.yml
```
