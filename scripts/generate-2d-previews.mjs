import fs from 'node:fs';
import path from 'node:path';
import { createLunarRuntime } from '@lunarstitch/plugin-dsh';

const ROOT = path.resolve(process.cwd());
const OUT_DIR = path.join(ROOT, 'apps/studio/public/previews');
fs.mkdirSync(OUT_DIR, { recursive: true });

const EXAMPLES = [
  { id: 'bodice', file: 'examples/apparel/tailored-bodice-block.lunar' },
  { id: 'short-sleeve-top', file: 'examples/apparel/tailored-short-sleeve-top.lunar' },
  { id: 'mens-work-shirt', file: 'examples/apparel/mens-short-sleeve-work-shirt.lunar' },
  { id: 'layered-ensemble', file: 'examples/apparel/layered-shirt-vest-ensemble.lunar' },
  { id: 'dis-vest', file: 'examples/apparel/dis-fit-study-vest.lunar' },
  { id: 'capelet', file: 'examples/apparel/draped-collar-capelet.lunar' },
  { id: 'skirt', file: 'examples/apparel/a-line-skirt.lunar' },
  { id: 'shiba-bandana', file: 'examples/apparel/atelier-shiba-bandana.lunar' },
  { id: 'shiba-dog-coat', file: 'examples/apparel/atelier-shiba-dog-coat.lunar' },
  { id: 'sleeve', file: 'examples/leather/macbook-13-sleeve.lunar' },
  { id: 'mini', file: 'examples/leather/lunar-mini-satchel-220.lunar' },
  { id: 'accordion-zip-bag', file: 'examples/leather/lunar-accordion-zip-bag.lunar' },
];

function styleBlueprintSvg(rawSvg) {
  const vbMatch = rawSvg.match(/viewBox="([^"]+)"/);
  if (!vbMatch) return rawSvg;
  const [vx, vy, vw, vh] = vbMatch[1].split(/\s+/).map(Number);
  const padX = Math.max(12, vw * 0.08);
  const padY = Math.max(12, vh * 0.1);
  const nx = vx - padX;
  const ny = vy - padY;
  const nw = vw + padX * 2;
  const nh = vh + padY * 2;
  const gridStep = Math.max(10, Math.round(Math.max(nw, nh) / 22 / 5) * 5);

  const inner = rawSvg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    // Hide tiny micro-labels that clutter thumbnail previews
    .replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, '');

  const fmt = (n) => Number(n.toFixed(2));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(nx)} ${fmt(ny)} ${fmt(nw)} ${fmt(nh)}" preserveAspectRatio="xMidYMid meet">
  <defs>
    <pattern id="ls-grid" width="${gridStep}" height="${gridStep}" patternUnits="userSpaceOnUse">
      <path d="M ${gridStep} 0 L 0 0 0 ${gridStep}" fill="none" stroke="#d8cfc0" stroke-width="0.6" vector-effect="non-scaling-stroke" opacity="0.55" />
    </pattern>
  </defs>
  <style>
    path, circle, line, polyline, polygon { vector-effect: non-scaling-stroke; }
    #CUT path { fill: #efe7d9; stroke: #1e2430; stroke-width: 1.5; stroke-linejoin: round; }
    #SEAM_ALLOWANCE path, #SEW path { fill: none; stroke: #64748b; stroke-width: 0.9; stroke-dasharray: 4 3; opacity: 0.72; }
    #STITCH_MARK path, #EDGE_FINISH path { fill: none; stroke: #8f4f28; stroke-width: 0.9; stroke-dasharray: 3 2; opacity: 0.78; }
    #FOLD_LINES path, #DART path { fill: none; stroke: #b45309; stroke-width: 1.1; stroke-dasharray: 5 3; opacity: 0.9; }
    #GRAINLINE path { fill: none; stroke: #0f766e; stroke-width: 0.95; opacity: 0.55; }
    #HARDWARE path, #HARDWARE circle, #ZIPPER path, #PUNCH circle, #NOTCH path { fill: none; stroke: #b45309; stroke-width: 1.1; opacity: 0.92; }
  </style>
  <rect x="${fmt(nx)}" y="${fmt(ny)}" width="${fmt(nw)}" height="${fmt(nh)}" fill="#f8f4ec" />
  <rect x="${fmt(nx)}" y="${fmt(ny)}" width="${fmt(nw)}" height="${fmt(nh)}" fill="url(#ls-grid)" />
${inner}
</svg>
`;
}

async function main() {
  for (const ex of EXAMPLES) {
    const src = fs.readFileSync(path.join(ROOT, ex.file), 'utf8');
    const runtime = createLunarRuntime({
      initialFiles: { '/src/project.lunar': src },
      autoCompile: false,
    });
    await runtime.ready;
    const compiled = await runtime.lunar.compileFromVfs('/src/project.lunar');
    if (!compiled.ok) {
      throw new Error(`Compile failed for ${ex.id}: ${JSON.stringify(compiled.diagnostics)}`);
    }
    const rawSvg = await runtime.vfs.readText('/out/project.svg');
    const styled = styleBlueprintSvg(rawSvg);
    const outPath = path.join(OUT_DIR, `${ex.id}-2d.svg`);
    fs.writeFileSync(outPath, styled, 'utf8');
    console.log(`✓ ${ex.id}-2d.svg (${(styled.length / 1024).toFixed(1)} KB)`);
    await runtime.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
