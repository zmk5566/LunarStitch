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
  { id: 'wide-leg-trousers', file: 'examples/apparel/wide-leg-trousers.lunar' },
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

function buildBlankCanvasBlueprintSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 585" preserveAspectRatio="xMidYMid meet">
  <defs>
    <pattern id="ls-grid-minor" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#dfd7c8" stroke-width="0.6" vector-effect="non-scaling-stroke" opacity="0.55" />
    </pattern>
    <pattern id="ls-grid-major" width="96" height="96" patternUnits="userSpaceOnUse">
      <rect width="96" height="96" fill="url(#ls-grid-minor)" />
      <path d="M 96 0 L 0 0 0 96" fill="none" stroke="#cfc5b3" stroke-width="0.9" vector-effect="non-scaling-stroke" opacity="0.7" />
    </pattern>
  </defs>
  <title>Blank Studio Canvas</title>
  <desc>Empty LunarStitch 2D drafting sheet ready for sketch-to-pattern, DXF import, or parametric authoring.</desc>
  <rect x="0" y="0" width="960" height="585" fill="#f8f4ec" />
  <rect x="0" y="0" width="960" height="585" fill="url(#ls-grid-major)" />
  <rect x="96" y="72" width="768" height="441" rx="8" fill="#efe7d9" fill-opacity="0.38" stroke="#8c7d6b" stroke-width="1.4" stroke-dasharray="8 6" vector-effect="non-scaling-stroke" />
  <line x1="480" y1="96" x2="480" y2="489" stroke="#0f766e" stroke-width="0.9" stroke-dasharray="4 4" opacity="0.45" vector-effect="non-scaling-stroke" />
  <line x1="128" y1="292.5" x2="832" y2="292.5" stroke="#0f766e" stroke-width="0.9" stroke-dasharray="4 4" opacity="0.45" vector-effect="non-scaling-stroke" />
  <g stroke="#b45309" stroke-width="1.2" opacity="0.75" fill="none" vector-effect="non-scaling-stroke">
    <path d="M 96 96 L 96 72 L 120 72" />
    <path d="M 840 72 L 864 72 L 864 96" />
    <path d="M 96 489 L 96 513 L 120 513" />
    <path d="M 840 513 L 864 513 L 864 489" />
  </g>
  <g fill="#57534e" font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" text-anchor="middle">
    <circle cx="480" cy="292.5" r="24" fill="#f8f4ec" stroke="#b45309" stroke-width="1.2" opacity="0.9" />
    <line x1="468" y1="292.5" x2="492" y2="292.5" stroke="#b45309" stroke-width="1.4" />
    <line x1="480" y1="280.5" x2="480" y2="304.5" stroke="#b45309" stroke-width="1.4" />
    <text x="480" y="346" font-size="16" font-weight="600" letter-spacing="0.06em" fill="#1e2430">BLANK PATTERN SHEET</text>
    <text x="480" y="370" font-size="12" letter-spacing="0.03em" fill="#64748b">UPLOAD SKETCH · IMPORT DXF · OR ASK CO-DESIGNER</text>
  </g>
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
  const blankSvg = buildBlankCanvasBlueprintSvg();
  fs.writeFileSync(path.join(OUT_DIR, 'blank-2d.svg'), blankSvg, 'utf8');
  console.log(`✓ blank-2d.svg (${(blankSvg.length / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
