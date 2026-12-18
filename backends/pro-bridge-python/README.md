# LunarStitch `pro-bridge@1` Python Differentiable Backend Reference

This lightweight reference server implements the exact **`lunarstitch.pro-bridge@1`** HTTP contract consumed by `@lunarstitch/plugin-physics` (`solveViaProBridgeHttp`) and LunarStitch Studio.

## Features
- **Zero mandatory dependencies**: runs immediately on any Python 3 installation (`stdlib` fallback), and auto-detects `numpy` / NVIDIA `warp` when installed.
- **Endpoints**:
  - `GET /health` — reports protocol version and detected accelerators.
  - `POST /solve` — consumes a `ProBridgeJobManifest` with inline `SolverIR` (`/scene/solver-ir.json`), runs quasi-static orthotropic relaxation, and returns validated `positionsByPanel` plus differentiable sensitivity **`parameterGradients`** (`dEnergy_dRestScale`, `dEnergy_dWarpStiffness`, `dEnergy_dWeftStiffness`, `dEnergy_dArealDensity`).
- **CORS-enabled**: can be invoked directly from LunarStitch Studio (`Plugins → Pro Bridge HTTP`).

## Quick Start

```bash
python3 backends/pro-bridge-python/server.py --host 127.0.0.1 --port 8765
```

Then either:
1. Click **Run External Pro Bridge** in LunarStitch Studio (`Plugins` tab → `http://127.0.0.1:8765/solve`), or
2. Call from TypeScript / DSH:
   ```ts
   await rt.physics.solveViaProBridgeHttp('http://127.0.0.1:8765/solve');
   ```
