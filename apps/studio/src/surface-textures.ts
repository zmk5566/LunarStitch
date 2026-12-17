import * as THREE from 'three';
import brownLeatherAlbedoUrl from './assets/materials/polyhaven/brown_leather/1k/brown_leather_albedo_1k.jpg?url';
import brownLeatherArmUrl from './assets/materials/polyhaven/brown_leather/1k/brown_leather_arm_1k.jpg?url';
import brownLeatherNormalUrl from './assets/materials/polyhaven/brown_leather/1k/brown_leather_nor_gl_1k.jpg?url';

export interface LoadedSurfaceTextures {
  ref: string;
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
}

const VENDORED_PBR_ASSETS: Record<
  string,
  { albedo: string; normal: string; arm: string }
> = {
  'polyhaven.brown-leather@1': {
    albedo: brownLeatherAlbedoUrl,
    normal: brownLeatherNormalUrl,
    arm: brownLeatherArmUrl,
  },
};

type ProceduralWeaveKind = 'plain' | 'linen' | 'twill' | 'knit' | 'satin';

const PROCEDURAL_WEAVE_BY_REF: Record<string, ProceduralWeaveKind> = {
  'procedural.cotton-poplin@1': 'plain',
  'procedural.linen-weave@1': 'linen',
  'procedural.denim-twill@1': 'twill',
  'procedural.jersey-knit@1': 'knit',
  'procedural.silk-crepe@1': 'satin',
};

function configureTexture(texture: THREE.Texture, { anisotropy = 4, color = false } = {}): THREE.Texture {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.max(1, Math.floor(anisotropy));
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates deterministic, seamlessly tileable 256x256 fabric weave albedo,
 * tangent-space OpenGL normal, and roughness maps for apparel presets so
 * `grain_angle` and `texture_scale` remain visibly tied to panel-mm UVs.
 */
function buildProceduralWeaveTextures(
  ref: string,
  kind: ProceduralWeaveKind,
  anisotropy: number,
): LoadedSurfaceTextures {
  const size = 256;
  const height = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);

  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      let h = 0.5;
      let shade = 0.96;
      let rough = 0.88;

      if (kind === 'twill') {
        // 3x1 diagonal twill ridges (45 deg) characteristic of denim
        const period = 16;
        const u = x / period;
        const v = y / period;
        const diag = ((x + y) % period) / period;
        const warp = Math.sin(u * Math.PI * 2);
        const weft = Math.sin(v * Math.PI * 2);
        const ridge = diag < 0.72 ? 0.68 + 0.18 * warp : 0.32 + 0.16 * weft;
        const slub = (hash(Math.floor(x / 2), Math.floor(y / 16)) - 0.5) * 0.08;
        h = ridge + slub;
        shade = diag < 0.72 ? 0.97 + slub * 0.4 : 0.82 + slub * 0.3;
        rough = diag < 0.72 ? 0.86 : 0.94;
      } else if (kind === 'linen') {
        // Plain weave with organic slub thickness variation
        const cell = 12;
        const gx = Math.floor(x / cell);
        const gy = Math.floor(y / cell);
        const fx = (x % cell) / cell;
        const fy = (y % cell) / cell;
        const warpTop = (gx + gy) % 2 === 0;
        const slubX = 0.88 + 0.24 * hash(gx, Math.floor(gy / 4));
        const slubY = 0.88 + 0.24 * hash(Math.floor(gx / 4), gy);
        const warpArch = Math.sin(fx * Math.PI) * slubX;
        const weftArch = Math.sin(fy * Math.PI) * slubY;
        h = warpTop ? 0.42 + 0.45 * warpArch : 0.38 + 0.42 * weftArch;
        shade = 0.89 + 0.14 * h;
        rough = 0.92 - 0.06 * h;
      } else if (kind === 'knit') {
        // Vertical jersey V-wale loops
        const colW = 14;
        const rowH = 12;
        const fx = (x % colW) / colW;
        const fy = (y % rowH) / rowH;
        const vShape = Math.sin(((fx < 0.5 ? fx * 2 : (1 - fx) * 2) + fy * 0.5) * Math.PI);
        const wale = Math.sin(fx * Math.PI);
        h = 0.35 + 0.48 * wale * (0.65 + 0.35 * vShape);
        shade = 0.9 + 0.12 * h;
        rough = 0.91;
      } else if (kind === 'satin') {
        // Fine satin/crepe directional micro-sheen
        const warp = Math.sin((x / 6) * Math.PI * 2);
        const weft = Math.sin((y / 14) * Math.PI * 2);
        const micro = (hash(x, y) - 0.5) * 0.06;
        h = 0.5 + 0.22 * warp + 0.12 * weft + micro;
        shade = 0.95 + 0.07 * h;
        rough = 0.52 + 0.1 * (1 - h);
      } else {
        // Tight crisp cotton poplin plain weave
        const cell = 8;
        const gx = Math.floor(x / cell);
        const gy = Math.floor(y / cell);
        const fx = (x % cell) / cell;
        const fy = (y % cell) / cell;
        const warpTop = (gx + gy) % 2 === 0;
        h = warpTop ? 0.44 + 0.36 * Math.sin(fx * Math.PI) : 0.42 + 0.34 * Math.sin(fy * Math.PI);
        shade = 0.93 + 0.09 * h;
        rough = 0.88;
      }

      height[idx] = Math.max(0, Math.min(1, h));
      const c = Math.max(0, Math.min(255, Math.round(shade * 255)));
      albedoData[idx * 4] = c;
      albedoData[idx * 4 + 1] = c;
      albedoData[idx * 4 + 2] = c;
      albedoData[idx * 4 + 3] = 255;

      const rByte = Math.max(0, Math.min(255, Math.round(rough * 255)));
      roughData[idx * 4] = rByte;
      roughData[idx * 4 + 1] = rByte;
      roughData[idx * 4 + 2] = rByte;
      roughData[idx * 4 + 3] = 255;
    }
  }

  // Convert tileable heightfield -> tangent-space OpenGL normal map
  const normalData = new Uint8Array(size * size * 4);
  const strength = kind === 'twill' ? 3.2 : kind === 'linen' ? 2.8 : kind === 'knit' ? 2.6 : 1.8;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dhdx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dhdy = (height[yp * size + x] - height[ym * size + x]) * strength;
      let nx = -dhdx;
      let ny = -dhdy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }

  const map = configureTexture(
    new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat),
    { anisotropy, color: true },
  );
  const normalMap = configureTexture(
    new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat),
    { anisotropy, color: false },
  );
  const roughnessMap = configureTexture(
    new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat),
    { anisotropy, color: false },
  );

  return { ref, map, normalMap, roughnessMap };
}

export class StudioSurfaceTextureLibrary {
  private readonly cache = new Map<string, Promise<LoadedSurfaceTextures | null>>();
  private readonly loader = new THREE.TextureLoader();
  private readonly anisotropy: number;

  constructor(anisotropy = 4) {
    this.anisotropy = anisotropy;
  }

  load(surfaceRef: string | null | undefined): Promise<LoadedSurfaceTextures | null> {
    if (!surfaceRef || surfaceRef === 'scalar-only@1') return Promise.resolve(null);
    const existing = this.cache.get(surfaceRef);
    if (existing) return existing;

    const vendored = VENDORED_PBR_ASSETS[surfaceRef];
    if (vendored) {
      const promise = Promise.all([
        this.loader.loadAsync(vendored.albedo),
        this.loader.loadAsync(vendored.normal),
        this.loader.loadAsync(vendored.arm),
      ])
        .then(([map, normalMap, armMap]) => ({
          ref: surfaceRef,
          map: configureTexture(map, { anisotropy: this.anisotropy, color: true }),
          normalMap: configureTexture(normalMap, { anisotropy: this.anisotropy, color: false }),
          armMap: configureTexture(armMap, { anisotropy: this.anisotropy, color: false }),
        }))
        .catch(() => {
          this.cache.delete(surfaceRef);
          return null;
        });
      this.cache.set(surfaceRef, promise);
      return promise;
    }

    const weaveKind = PROCEDURAL_WEAVE_BY_REF[surfaceRef];
    if (weaveKind) {
      const promise = Promise.resolve(
        buildProceduralWeaveTextures(surfaceRef, weaveKind, this.anisotropy),
      );
      this.cache.set(surfaceRef, promise);
      return promise;
    }

    return Promise.resolve(null);
  }

  async dispose(): Promise<void> {
    const entries = await Promise.allSettled(this.cache.values());
    for (const res of entries) {
      if (res.status !== 'fulfilled' || !res.value) continue;
      res.value.map.dispose();
      res.value.normalMap.dispose();
      res.value.armMap?.dispose();
      res.value.roughnessMap?.dispose();
    }
    this.cache.clear();
  }
}
