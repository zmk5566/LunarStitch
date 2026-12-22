# LunarStitch (`v2.0.0-beta.1`)

**A community-oriented, plugin-extensible prototyping studio for fabrication-linked soft-structure authoring — unifying parametric 2D drafting, real-time 3D cloth & leather physics, tactile craft materiality, and 1:1 printable sewing layouts from a single source of truth.**

[![Version](https://img.shields.io/badge/release-v2.0.0--beta.1-d8a463?style=flat-square)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-34d399?style=flat-square)](LICENSE)
[![ACM SIGGRAPH Asia '26](https://img.shields.io/badge/ACM%20DL-10.1145%2F3829333.3847909-5b8def?style=flat-square)](https://dl.acm.org/doi/10.1145/3829333.3847909)
[![Docker Ready](https://img.shields.io/badge/docker-ready-2496ed?style=flat-square)](#run-with-docker-recommended)
[![Languages](https://img.shields.io/badge/i18n-EN%20%7C%20%E4%B8%AD%E6%96%87%20%7C%20%ED%95%9C%EA%B5%AD%EC%96%B4%20%7C%20BM-939ba8?style=flat-square)](#features)

<p align="center">
  <img src="docs/media/studio-apparel.webp" alt="LunarStitch Studio — 3D + 2D split workspace with Tailored Short-Sleeve Top, sculpted rosette ornament, and Atelier Co-Designer" width="100%" />
</p>

LunarStitch v2 is built on **Cordis** (`@deepseek-ai/cordis`), a Plan-9-style **Virtual File System (VFS)** with **Browser OPFS** persistence, a unified 2D CDT mesher & **SIGGRAPH AVBD thin-shell continuum solver**, and optional native **DeepSeek Harness (`dsh`)** AI co-design tooling.

---

## Demo Video (2:06 HD)

<p align="center">
  <a href="https://github.com/zmk5566/LunarStitch/blob/main/docs/media/LunarStitch_v2_Demo_EN.mp4">
    <img src="docs/media/demo-video-poster.webp" alt="Watch LunarStitch Full Demo Video (2:06 HD)" width="100%" />
  </a>
</p>

<p align="center">
  <em>Click the poster above to play <a href="docs/media/LunarStitch_v2_Demo_EN.mp4"><code>LunarStitch_v2_Demo_EN.mp4</code></a> (1280×720 HD, English narration &amp; subtitles) · <a href="https://github.com/zmk5566/LunarStitch/raw/main/docs/media/LunarStitch_v2_Demo_EN.mp4">Direct MP4 Download</a> · <a href="docs/media/LunarStitch_v2_Demo_EN.srt">SRT Captions</a></em>
</p>

---

## Visual Tour

| First-Time Visual Onboarding (`EN · 中文 · 한국어 · BM`) | Visual Project Showcase (3D Studio ↔ 2D Pattern) |
| :---: | :---: |
| ![Welcome Onboarding](docs/media/welcome-onboarding.webp) | ![Visual Project Showcase](docs/media/showcase-pets.webp) |
| *4-step interactive guide introducing 2D⇄3D sync, tactile drafting, AI setup, and starter selection.* | *Split showcase spotlighting 3D studio renders alongside swappable 2D architectural pattern blueprints.* |

| Unified 2D Millimeter Draft Table & Pet Apparel | Structured Leathercraft & Hardware Simulation |
| :---: | :---: |
| ![Unified Draft Table](docs/media/draft-shiba-bandana.webp) | ![Structured Leathercraft](docs/media/studio-leather.webp) |
| *All pieces on one drafting sheet with Bézier handles, live `Walk Seam` auditing, and 1:1 craft marks.* | *Accordion V-pleated gussets, `#5` antique-brass zipper, 6-DOF dynamic payload, and saddle-stitch layers.* |

| Docked Projector Panel + Live Draft & 3D | Decoupled 1:1 Projector Output & Scar Avoidance |
| :---: | :---: |
| ![Docked Projector Control Panel](docs/media/projector-calibrate.webp) | ![Projector 2nd Screen Output](docs/media/projector-output.webp) |
| *Dockable `⌖ Projector` panel right beside `Material` & `Draft` with inline `W×H` mat sizing and live overview.* | *Pure-black `?view=projector` dual-screen window synced live via `BroadcastChannel` with independent 4-pt calibration.* |

| Cross-Panel L/R Mirror Draft & `attach_to` Patchwork Trousers | Multimodal Sketch-to-Garment & Conversational Co-Design |
| :---: | :---: |
| ![Patchwork Trousers & Cross-Panel Mirror Draft](docs/media/patchwork-trousers-mirror.webp) | ![DSH Sketch to Trousers to Shorts](docs/media/dsh-sketch-to-shorts.webp) |
| *Colorblock wide-leg trousers on the Couture Half-Leg form with barycentric `attach_to` U-pocket & knee patch and live `⇄ Mirror / Split` cross-panel drafting.* | *Upload a rough paper sketch on the Blank Studio Canvas to generate a full 2D/3D garment, then shorten into relaxed shorts with What-If physics proposals.* |

---

## Publication & Citation

LunarStitch was presented at **SIGGRAPH Asia 2026 Posters**. If you use LunarStitch in your research, teaching, or studio workflow, please cite:

> Zhengyang Kenny Ma and Xuetong Wang. 2026. **LunarStitch: A Community-Oriented Prototyping System for Fabrication-Linked Soft-Structure Authoring.** In *SIGGRAPH Asia 2026 Posters (SA Posters '26)*. ACM, New York, NY, USA, 1–2. https://dl.acm.org/doi/10.1145/3829333.3847909

```bibtex
@inproceedings{ma2026lunarstitch,
  title     = {LunarStitch: A Community-Oriented Prototyping System for Fabrication-Linked Soft-Structure Authoring},
  author    = {Ma, Zhengyang Kenny and Wang, Xuetong},
  booktitle = {SIGGRAPH Asia 2026 Posters (SA Posters '26)},
  year      = {2026},
  pages     = {1--2},
  publisher = {ACM},
  doi       = {10.1145/3829333.3847909},
  url       = {https://dl.acm.org/doi/10.1145/3829333.3847909}
}
```

---

## Quick Start

> **No account or API key required.** All 2D pattern drafting, 3D cloth/leather physics, 3D ornaments, and 1:1 PDF/SVG/DXF exports run locally in your browser out of the box. DeepSeek API configuration is completely optional and only needed for the **AI Co-Designer** sidebar.

### Run with Docker (Recommended)

#### Option 1 — Docker Compose

```sh
git clone https://github.com/zmk5566/LunarStitch.git
cd LunarStitch

# Start Studio without an AI key (full 2D/3D studio + optional key setup inside the UI)
docker compose up -d --build

# Or pre-configure DeepSeek API + invite-link Cookie gate for private collaborator / classroom hosting:
DEEPSEEK_API_KEY=sk-your-key \
LUNARSTITCH_MODEL=deepseek-flash \
LUNAR_ACCESS_CODE=your-invite-code \
LUNAR_MAX_TURNS_PER_DAY=80 \
docker compose up -d --build
```

Open **http://localhost:4178/** in your browser (or share `https://your-domain/?invite=your-invite-code` to mint a 7-day `HttpOnly` signed cookie automatically without exposing your API key; set `LUNAR_ACCESS_MODE=site` to gate the entire site instead of AI-only).

#### Option 2 — Direct `docker run`

```sh
docker build -t lunarstitch:2.0.0-beta.1 .

docker run -d --name lunarstitch \
  -p 4178:4178 \
  -e DEEPSEEK_API_KEY="sk-your-key" \
  -v lunarstitch-data:/data \
  lunarstitch:2.0.0-beta.1
```

#### Configuring AI Co-Designer (DeepSeek, OpenAI-Compatible, Anthropic-Compatible & Ollama)

LunarStitch supports multiple LLM runtimes in **`✦ Co-Designer` → `⚙`**:
- **DeepSeek Harness (`DSH`, Full 31 Studio Tools)**: Server-proxied (no browser CORS), uses the **Anthropic-Messages** protocol with multimodal vision input, blank-canvas project generation (`write_lunar_project`), first-class `attach_patch` pockets/appliqués, cross-panel Mirror/Split Draft editing, and projector control. Works with DeepSeek (`https://api.deepseek.com/anthropic`), official Anthropic (`https://api.anthropic.com`), or any Anthropic-compatible gateway via `Base URL`.
- **OpenAI-Compatible**: `Direct DeepSeek API`, `OpenAI (Vision)`, `Local Ollama (Vision)`, or `Custom OpenAI-Compatible` (`/chat/completions` — OpenRouter, Qwen, SiliconFlow, vLLM, LM Studio).
- **Anthropic / Claude-Compatible**: Direct Messages API (`/v1/messages`) with vision attachment support.
- **Built-In Studio (Zero Key)**: Lightweight local pattern & color helper with no external API calls.

You can configure keys in **either** of two ways:
1. **In the browser UI**: click **`✦ Co-Designer` → `⚙`**, choose your runtime, and enter your endpoint/model/key.
2. **At container / server startup**: pass `-e DEEPSEEK_API_KEY=sk-...` (or `-e ANTHROPIC_API_KEY=sk-...` + `-e ANTHROPIC_BASE_URL=...`) in Docker, or copy [`apps/studio/.env.example`](apps/studio/.env.example) to `apps/studio/.env.local`.

---

### Run from Source (Node.js ≥ 22.12)

```sh
npm install
npm run dev         # Launch Studio at http://127.0.0.1:5178/
npm run build       # Typecheck + production Studio bundle
npm test            # Run full unit & physics integration test suite
```

---

## Features

- **Strict 2D ↔ 3D Single Source of Truth**: Every panel contour, dart, seam, `edge_finish`, `closure`, `zipper`, `hardware` mount, and 3D `.STL` ornament is compiled from one `.lunar` model and synchronized across 2D blueprints, 3D meshes, BOM, and fabrication files.
- **Unified Millimeter 2D Drafting Table (`Draft`) with `⇄ Mirror / Split`**: Edit all pattern pieces together on one drafting sheet — drag semantic anchor nodes, cubic Bézier curves, and darts across bodices, skirts, sleeves, trousers, waistbands, and pockets with automatic **intra-panel & cross-panel L/R Mirror syncing** (`front_left ↔ front_right`, `back_left ↔ back_right`, `sleeve_left ↔ sleeve_right`) or toggle **`⇄ Split`** for independent asymmetric edits, backed by real-time **`Walk Seam`** auditing and 1:1 craft overlays (`CUT`, `SEW_LINE`, `STITCH_MARK`, `EDGE_FINISH`, `FOLD_LINES`, `ZIPPER`, `PUNCH`, `NOTCH`, `GRAINLINE`, `HARDWARE`, `EMBELLISH`).
- **First-Class `attach_to` Surface-Mounted Pockets & Patches**: Declare `attach_to = <host_panel>` in `.lunar` (or via the DSH `attach_patch` tool) for barycentric 3D host projection, one-sided anti-clipping barriers (`attach_mode = drape` for open-mouth pockets, `attach_mode = bonded` for flush boro/reinforcement patches), and auto-synthesized 2D placement stitch guides & 3D lap topstitching.
- **Real-Time & Pro AVBD Thin-Shell Physics**: Off-main-thread Web Worker **Interactive (`Live`)** cloth grabbing and deterministic **Pro (`Settle`)** quasi-static equilibrium with strain **Fit Map**, sequential multi-layer garment stacking (`layer_order`), 6-DOF rigid bag payloads, and interactive toggleable fasteners (buttons, Tri-Glide sliders, magnetic snaps, tuck-locks).
- **True-Scale Parametric Forms**: Switch ASTM Female (`XS–XL`), Male (`S–XL`), sculpted Stockman Paris wooden arms (`No Arms / Half Arm / Full + Hand`), sculpted **Couture Bifurcated Half-Leg** dress form (`No Legs / Couture Legs`) with offset thigh stanchion & full-length invisible trouser leg colliders, or parametric **Shiba Inu** quadruped forms without distorting 2D pattern measurements — 3D honestly reveals fit ease and tension.
- **3D Surface Ornaments & Custom `.STL`**: Pin procedural 3D embellishments (Sculpted Rosette, Ribbon Bow, Wax Seal Star, Shiba Medallion) or upload custom `.STL` meshes with physical mass coupling and 2D placement registration marks.
- **Read-Only Templates & Guest Local Workspace**: Official Starter Examples stay pristine and never get overwritten; save editable copies into your browser's local OPFS workspace (no sign-in, optional 120-hour shared-lab auto-clean, `★` pin, one-click `.lunarproj` portable bundle export).
- **4-Language Interface (`i18n`)**: Live switching between **English**, **简体中文**, **한국어**, and **Bahasa Melayu** across onboarding, project showcase, and core Studio controls.
- **Paperless 1:1 Cutting-Table Projector (`⌖ Projector` Dock + DSH Native)**: Collapsible, resizable control & flat millimeter overview panel docked right beside `Material` while you edit `Draft` or `3D + 2D` live — with always-visible reference mat sizing (`A1/A2/A3/A4/Imperial/Custom W×H`), decoupled **`Calibrate ⌖`** (closeable once saved to OPFS) and **`Output ↗`** (`?view=projector`) pop-out windows synced via `BroadcastChannel`, **Hide-Aware Scar Avoidance Markers**, dark-room themes, per-project state persistence (`.lunarproj` & Guest workspace), and 4 native **DSH** tools (`inspect_projector`, `configure_projector`, `arrange_projector_piece`, `manage_projector_scars`).
- **1:1 Fabrication Exports & DXF Import**: Download tiled **A4 / A0 1:1 PDFs** with a `50mm × 50mm` calibration square, laser-ready layered **SVG**, and **AAMA / R12 DXF** (plus 1-click DXF → `.lunar` import).

---

## Built-In Starter Examples (14 Demos)

| Category | Example | Craft & Simulation Highlights |
| :--- | :--- | :--- |
| **Apparel (9)** | `Wide-Leg Tailored Trousers` | 7-panel colorblock boro-linen cropped wide-leg trousers on Couture Half-Leg form with `attach_to` U-pocket (`drape`) & knee patch (`bonded`) |
| | `Blank Studio Canvas` | Clean Couture Half-Leg workspace ready for hand-drawn sketch upload, DXF/SVG import, or conversational AI generation from scratch |
| | `Tailored Linen Bodice Block` | Two-piece curved sloper with twin waist darts & turned-hem topstitching |
| | `Tailored Short-Sleeve Top` | Eased set-in sleeves over sculpted half-arms + pre-styled 3D camellia rosette |
| | `Men's Short-Sleeve Work Shirt` | ASTM Male M split-front overlapping button placket, 5 toggleable buttons & flat-felled seams |
| | `Layered Shirt & Vest Ensemble` | Sequential two-garment stacking (`layer_order`) with ivory poplin & bias-bound twill vest |
| | `Tailored Studio Waistcoat` | Intentional negative-ease benchmark block for Fit Map strain inspection & refinement |
| | `Draped Circular Capelet` | Half-annulus circular silk-crepe capelet with baby rolled hems & shoulder drape |
| | `A-Line Denim Skirt` | 12oz indigo twill denim with shaped waist darts, hip notches & contrast topstitching |
| **Pets (2)** | `Atelier Shiba Bandana` | True 152×152mm 2D square folding along its diagonal into a 2-ply triangle on a single-clasp neck cord |
| | `Atelier Shiba Dog Coat` | Barbour-style waxed-twill saddle coat on parametric Shiba Inu form with dual Tri-Glide straps & badge |
| **Leathercraft (3)** | `MacBook 13 Leather Sleeve` | Vegetable-tanned envelope sleeve with slanted French saddle stitching around rigid laptop payload |
| | `Lunar Mini Satchel 220` | Six-panel structured crossbody satchel with salpa stiffeners, magnetic/tuck-lock clasp & hanging strap |
| | `Lunar Accordion Zip Camera Bag` | Inward V-pleated accordion side gussets, recessed `#5` brass zipper, cast D-rings & 520g camera insert |

---

## Architecture Overview

```text
LunarStitch
├── packages/
│   ├── core/                  # Domain-neutral Cordis microkernel & reversible plugin registries
│   ├── vfs/                   # Plan-9 VFS, CoW overlay branches, Browser OPFS & Node FS mounts
│   ├── plugin-dsl-lunar/      # Extensible .lunar DSL compiler (/compiled)
│   ├── plugin-apparel/        # Garment slopers, darts, edge finishes, woven/knit PBR fabrics
│   ├── plugin-leather/        # Veg-tan PBR maps, gussets, zippers, saddle stitches, hardware
│   ├── plugin-mannequin/      # ASTM Female/Male forms, sculpted wood hands, Shiba form, strategies
│   ├── plugin-mesher/         # Authoritative 2D CDT mesher with dart slits & seam chains (/mesher)
│   ├── plugin-pattern-editor/ # Unified 2D Draft table model, cubic Béziers, Walk Seam audit
│   ├── plugin-embellishment/  # Procedural 3D ornaments, binary/ASCII .STL import/export, anchoring
│   ├── plugin-fabrication/    # Layered SVG, AAMA/R12 DXF import/export, 1:1 tiled A4/A0 PDF (/out)
│   ├── plugin-projector/      # 4-pt DLT homography, cutting-mat calibration, nesting & scars (/projector)
│   ├── plugin-physics/        # Unified AVBD thin-shell solver + Web Worker client + pro-bridge
│   └── plugin-dsh/            # DeepSeek Harness (dsh) plugin, CLI & cybernetic fit/grading tools
├── apps/studio/               # React + Three.js Atelier Studio & DSH server middleware
├── backends/pro-bridge-python/# Optional external differentiable Python solver reference server
└── examples/                  # 14 canonical .lunar projects (Apparel, Pets, Leathercraft, Blank Canvas)
```

### CLI & Optional External Solvers

```sh
# Inspect registered plugin capabilities or compile a .lunar project from CLI
npm run cli -- capabilities
npm run cli -- compile examples/leather/lunar-accordion-zip-bag.lunar --out dist/camera-bag

# Optional external differentiable Python Pro Bridge
python3 backends/pro-bridge-python/server.py --host 127.0.0.1 --port 8765

# Load directly into DeepSeek Harness (dsh)
dsh --patch packages/plugin-dsh/lunarstitch.patch.yml
```

---

## Third-Party Assets & License

- Leather PBR textures (`brown_leather_*_1k.jpg`) are vendored from Poly Haven under **CC0** — see [THIRD_PARTY_ASSETS.md](THIRD_PARTY_ASSETS.md).
- LunarStitch source code is released under the **MIT License** — see [LICENSE](LICENSE).
