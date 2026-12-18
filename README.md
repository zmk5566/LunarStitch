# LunarStitch v2

**Everything is a Plugin… including soft-structure, leathercraft, apparel prototyping, 2D CDT meshing, thin-shell AVBD physics, and Cybernetic Human-AI Co-Design.**

LunarStitch v2 is a clean-slate architectural reboot built directly on **Cordis** (`@deepseek-ai/cordis`), a Plan-9-style **Virtual File System (VFS)** with **Browser OPFS** persistence, and native **DeepSeek Harness (`dsh`)** loadability (inspired by [ShallowGroove](../ShallowGroove/README.md) and [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)).

## Architectural Highlights

1. **Domain-Neutral Cordis Microkernel (`@lunarstitch/core`)**
   - Zero hardcoded craft logic or per-artifact physics hacks.
   - Panel shapes (including arbitrary CAD `polygon`), path kinds, material profiles, PBR surfaces, custom `.lunar` blocks, seam planners, fixtures, fabrication layers, 2D CDT meshers, **`ArrangementStrategy` plugins**, and physics solvers all register via Cordis `ctx.effect()` and unwind cleanly on hot-unload.
2. **Unified Plan-9 VFS + Browser OPFS Persistence (`@lunarstitch/vfs`)**
   - Every project lives under one mountable POSIX namespace:
     - `/src/**` — editable `.lunar` sources & configs
     - `/workspace/**` — persistent Browser OPFS mount (`BrowserOpfsMount`, with `localStorage` fallback) preserving designer edits and DIS decision traces across reloads
     - `/compiled/**` — reactive read-only virtual IR, BOM, panels, seams, and diagnostics
     - `/mesher/**` — authoritative 2D Constrained Delaunay Triangulation (`@lunarstitch/plugin-mesher`)
     - `/scene/**` — reactive 3D scene mount (`arrangement.json`, `placements.json`, `solver-ir.json`, `collision-audit.json`, `strain-audit.json`, `fit-audit.json`, `seam-audit.json`, `mannequins/*`, `forms/*`)
     - `/out/**` — reactive fabrication outputs (`project.svg`, `project.dxf`, **`project-a4.pdf`**, **`project-a0.pdf`**, `bom.json`, per-material job bundle)
     - `/physics/**` & `/cybernetic/**` — live AVBD solver telemetry, `pro-bridge/job.json`, multi-view renders, and reflective `decision-trace.json`
   - **Copy-on-Write VFS Overlay Branches** (`ctx.vfs.fork()`) natively implement Guarded Agent editing, unified diff inspection, What-If physics sandboxing, stale-revision rejection, and explicit human Apply.
3. **First-Class Craft, Fabrication & Physics Plugins**
   - **`@lunarstitch/plugin-leather`**: Leather profiles, vendored Poly Haven CC0 leather PBR textures, Salpa/Bontex reinforcements, hole planning, slanted saddle seams, `PUNCH`/`HARDWARE` layers, 6-DOF dynamic interior payloads, and first-class closures (hidden ultra-thin flat `magnetic_snap` + mechanical `tuck_lock`).
   - **`@lunarstitch/plugin-apparel`**: Curved Bézier garment slopers (`bodice_front`, `bodice_back`, `skirt_panel`, `sleeve_panel`), darts, notches, grainlines, seam allowance, woven/knit PBR fabrics, and apparel seams (`lockstitch`, `overlock`, `french`, `flat_felled`).
   - **`@lunarstitch/plugin-mannequin`**: Parametric dressform (ASTM `XS–XL` + `male-m`), landmarks, pluggable Cordis `ArrangementStrategy` registry (`capelet-shoulder-drape@1`, `mannequin-wrap@1`, `seam-graph-bag-fold@1`, `flat-tabletop@1`), `/scene/arrangement.json` import/export, and `.STL`/`.GLB` hooks.
   - **`@lunarstitch/plugin-fabrication`**: Layered SVG, R12 DXF, **true 1:1 physical-mm tiled vector PDF (A4/A0 + 50mm calibration square)**, and **AAMA/ASTM & R12 DXF → `.lunar` importer**.
   - **`@lunarstitch/plugin-physics`**: Unified SIGGRAPH 2024/2025 **AVBD Thin-Shell Continuum Solver** supporting 60fps Interactive, Pro deterministic equilibrium, **off-main-thread Web Worker streaming** (`AvbdWorkerClient`), coupled V-T self/inter-layer barriers, and external **`lunarstitch.pro-bridge@1`** HTTP solving (reference differentiable Python server in `backends/pro-bridge-python/server.py`).
   - **`@lunarstitch/plugin-dsh`**: Directly loadable into DeepSeek Harness (`dsh --patch packages/plugin-dsh/lunarstitch.patch.yml`), providing 6 cybernetic tools (`lunar_diagnose_fit`, `lunar_patch_param`, `lunar_evaluate_proposal`, `lunar_render_views`, `lunar_grade_audit`, `lunar_auto_optimize`) with `Before → After` visual strain diffs, plus a **Live DSH HTTP/SSE Bridge** (`@lunarstitch/plugin-dsh/bridge`).

## Showcase Projects

- **Apparel + Mannequin**: `Tailored Linen Bodice Block`, `DIS Fit-Study Studio Vest` (Cybernetic Co-Design & Before/After diff showcase), `Draped Circular Capelet` (pluggable `ArrangementStrategy` showcase), `A-Line Denim Skirt`
- **Leathercraft**: `MacBook 13 Leather Sleeve`, `Lunar Mini Satchel 220` (6-DOF dynamic payload + hidden centered flat magnetic disc / switchable mechanical `tuck_lock`)

## Quick Start

```sh
npm install
npm test            # Run all unit & integration tests (including Python pro-bridge & live DSH bridge)
npm run typecheck
npm run dev         # Launch Studio at http://127.0.0.1:5178/
npm run build       # Typecheck + production Studio bundle
```

### Optional External Differentiable Pro Bridge (Python)

```sh
python3 backends/pro-bridge-python/server.py --host 127.0.0.1 --port 8765
```

### CLI & DeepSeek Harness (`dsh`)

```sh
npm run cli -- capabilities
npm run cli -- vfs-tree examples/apparel/tailored-bodice-block.lunar
npm run cli -- compile examples/leather/lunar-mini-satchel-220.lunar --out dist/satchel
dsh --patch packages/plugin-dsh/lunarstitch.patch.yml
```
