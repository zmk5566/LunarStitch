# LunarStitch DeepSeek Harness (`dsh`) Plugin Guide

`@lunarstitch/plugin-dsh` exposes LunarStitch v2 as a first-class Cordis + VFS plugin for **DeepSeek Harness (`dsh`)** across three modes:

## 1. Standalone Headless / TUI DSH Plugin (`31 Tools`)
Boot directly with `dsh`:
```sh
npm run dsh:check   # Validate patch composition via `dsh --dump-config`
npm run dsh:tui     # Launch interactive DSH TUI with LunarStitch mounted
dsh headless --patch packages/plugin-dsh/lunarstitch.patch.yml \
  "Load lunar-mini-satchel-220, switch projector to solo flap view, and export 1:1 SVG + A4 PDF to ./out"
```

Registered Cordis services & hooks:
- `inject = { optional: ['tools', 'systemPrompt'] }`
- `ctx.systemPrompt.section('lunarstitch:atelier-guide')` — domain workflow & Walk-Seam discipline
- `ctx.systemPrompt.context('lunarstitch:workspace-state')` — live active project, panels, mannequin, Walk-Seam mismatches, projector focus & scar overlaps
- **31 VFS-backed tools** (`lunar_*`):
  - **Project & VFS**: `lunar_load_project`, `lunar_export_fabrication`, `lunar_vfs_list`, `lunar_vfs_read`, `lunar_inspect_capabilities`
  - **Fit, Physics & Guarded Sandbox**: `lunar_inspect_mannequin`, `lunar_set_mannequin`, `lunar_set_material`, `lunar_simulate`, `lunar_diagnose_fit`, `lunar_patch_param`, `lunar_propose_edit`, `lunar_evaluate_proposal`, `lunar_apply_proposal`, `lunar_discard_proposal`, `lunar_render_views`, `lunar_grade_audit`, `lunar_auto_optimize`
  - **2D Pattern Draft**: `lunar_inspect_draft`, `lunar_edit_draft_node`, `lunar_edit_draft_curve`, `lunar_edit_draft_dart`, `lunar_reset_draft`
  - **3D Surface Ornaments**: `lunar_list_ornaments`, `lunar_place_ornament`, `lunar_update_ornament`, `lunar_remove_ornament`
  - **1:1 Cutting-Table Projector**: `lunar_inspect_projector`, `lunar_configure_projector` (supports `focusPiece`, `stepPiece`, `panXMm`, `panYMm`), `lunar_arrange_projector_piece`, `lunar_manage_projector_scars`

## 2. Studio Embedded DSH Co-Designer (`29 Live Browser Tools`)
When running `npm run dev` (or Docker), [`apps/studio/server/assistant.mjs`](../../apps/studio/server/assistant.mjs) spawns DSH sessions with [`apps/studio/server/lunar-studio-plugin/index.mjs`](../../apps/studio/server/lunar-studio-plugin/index.mjs) and streams live tool calls directly into the browser engine + 2nd-screen cutting-table projector.

## 3. External DSH Host Shell / Iframe Embedding (`?host=dsh`)
Open Studio inside an external DSH Web App or Electron host with `?host=dsh`:
- Built-in right-hand `✦ Co-Designer` sidebar automatically hides so the host shell owns chat.
- Studio posts `{ type: 'lunarstitch:studio-ready', protocol: 'lunarstitch-studio/1' }` to `window.parent` and emits `{ type: 'lunarstitch:state-changed', state }` on updates.
- Send `{ type: 'lunarstitch:command', id: 'req-1', command: { action: 'configure_projector', focusPiece: 'flap', openPanel: true } }` to execute any of the 29 live Studio tools; Studio responds with `{ type: 'lunarstitch:command-result', id: 'req-1', ok: true, result }`.
- Same-origin hosts can also call `window.__LUNARSTITCH_STUDIO_BRIDGE__.executeTool(command)` directly.
