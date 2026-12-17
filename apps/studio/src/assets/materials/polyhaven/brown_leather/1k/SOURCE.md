# Brown Leather — 1K Texture Source

## Provenance

- Asset: `Brown Leather` (`brown_leather`)
- Author: Rob Tuytel
- Provider: Poly Haven
- Asset page: https://polyhaven.com/a/brown_leather
- License: CC0 1.0 Universal (`CC0-1.0`)
- License page: https://polyhaven.com/license
- Physical tile size: 40 × 40 cm
- Retrieved: 2026-07-16
- Resolution: 1024 × 1024 pixels per texture

## Vendored runtime textures

| Local file | Map | Upstream URL | Size (bytes) | MD5 |
| --- | --- | --- | ---: | --- |
| `brown_leather_albedo_1k.jpg` | Base color / albedo | https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_leather/brown_leather_albedo_1k.jpg | 503348 | `080b3bf1372766ff2c7ff121ed07b5e8` |
| `brown_leather_nor_gl_1k.jpg` | OpenGL normal | https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_leather/brown_leather_nor_gl_1k.jpg | 863280 | `b63ae0121a415c23d74eed0b07fc6065` |
| `brown_leather_arm_1k.jpg` | Packed ARM (R: ambient occlusion, G: roughness, B: metallic) | https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_leather/brown_leather_arm_1k.jpg | 436931 | `40778465932d0a0816a9fbdab00e2a5d` |

Only the texture files actually committed under this directory are vendored
as CC0 assets. Poly Haven page content, metadata, preview renders, and
thumbnail images are not part of this archive.

The upstream height/displacement map is intentionally not committed and is
not used at runtime. LunarStitch uses the normal texture for surface relief so
the rendered surface does not diverge from the simulated and collision
geometry.
