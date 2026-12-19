import type { ColorSwatch } from './ColorWheelPicker.tsx';

export type MaterialTextureClass =
  | 'linen'
  | 'poplin'
  | 'twill'
  | 'denim'
  | 'knit'
  | 'silk'
  | 'bridle'
  | 'calf'
  | 'nappa'
  | 'matte'
  | 'canvas'
  | 'suede';

export interface AtelierMaterialPreset {
  id: string;
  label: string;
  feel: string;
  domain: 'apparel' | 'leather';
  textureClass: MaterialTextureClass;
  profileRef: string;
  surfaceRef: string;
  roughnessPct: number;
  clearcoatPct: number;
  swatchHex: string;
}

export const APPAREL_MATERIAL_PRESETS: AtelierMaterialPreset[] = [
  {
    id: 'linen',
    label: 'Linen',
    feel: '195g · Crisp',
    domain: 'apparel',
    textureClass: 'linen',
    profileRef: 'fabric.linen-medium@1',
    surfaceRef: 'procedural.linen-weave@1',
    roughnessPct: 93,
    clearcoatPct: 0,
    swatchHex: '#A7B5A5',
  },
  {
    id: 'poplin',
    label: 'Poplin',
    feel: '130g · Light',
    domain: 'apparel',
    textureClass: 'poplin',
    profileRef: 'fabric.cotton-poplin@1',
    surfaceRef: 'procedural.cotton-poplin@1',
    roughnessPct: 88,
    clearcoatPct: 0,
    swatchHex: '#E0DACF',
  },
  {
    id: 'twill',
    label: 'Work Twill',
    feel: '210g · Twill',
    domain: 'apparel',
    textureClass: 'twill',
    profileRef: 'fabric.cotton-poplin@1',
    surfaceRef: 'procedural.denim-twill@1',
    roughnessPct: 85,
    clearcoatPct: 0,
    swatchHex: '#5A6751',
  },
  {
    id: 'denim',
    label: '12oz Denim',
    feel: '405g · Firm',
    domain: 'apparel',
    textureClass: 'denim',
    profileRef: 'fabric.denim-12oz@1',
    surfaceRef: 'procedural.denim-twill@1',
    roughnessPct: 86,
    clearcoatPct: 0,
    swatchHex: '#2C4263',
  },
  {
    id: 'jersey',
    label: 'Jersey Knit',
    feel: '185g · Stretch',
    domain: 'apparel',
    textureClass: 'knit',
    profileRef: 'fabric.jersey-knit@1',
    surfaceRef: 'procedural.jersey-knit@1',
    roughnessPct: 91,
    clearcoatPct: 0,
    swatchHex: '#505866',
  },
  {
    id: 'silk',
    label: 'Silk Crepe',
    feel: '95g · Fluid',
    domain: 'apparel',
    textureClass: 'silk',
    profileRef: 'fabric.silk-crepe@1',
    surfaceRef: 'procedural.silk-crepe@1',
    roughnessPct: 38,
    clearcoatPct: 22,
    swatchHex: '#CFA39D',
  },
];

export const LEATHER_MATERIAL_PRESETS: AtelierMaterialPreset[] = [
  {
    id: 'bridle-firm',
    label: 'Bridle',
    feel: '2.2mm · Firm',
    domain: 'leather',
    textureClass: 'bridle',
    profileRef: 'leather.firm@1',
    surfaceRef: 'polyhaven.brown-leather@1',
    roughnessPct: 52,
    clearcoatPct: 14,
    swatchHex: '#7A4626',
  },
  {
    id: 'calf-medium',
    label: 'Veg-Tan Calf',
    feel: '1.8mm · Balanced',
    domain: 'leather',
    textureClass: 'calf',
    profileRef: 'leather.medium@1',
    surfaceRef: 'polyhaven.brown-leather@1',
    roughnessPct: 68,
    clearcoatPct: 5,
    swatchHex: '#A06238',
  },
  {
    id: 'soft-nappa',
    label: 'Soft Nappa',
    feel: '1.2mm · Supple',
    domain: 'leather',
    textureClass: 'nappa',
    profileRef: 'leather.soft@1',
    surfaceRef: 'polyhaven.brown-leather@1',
    roughnessPct: 74,
    clearcoatPct: 3,
    swatchHex: '#4A3429',
  },
  {
    id: 'matte-smooth',
    label: 'Matte Smooth',
    feel: '1.8mm · Clean',
    domain: 'leather',
    textureClass: 'matte',
    profileRef: 'leather.medium@1',
    surfaceRef: 'scalar-only@1',
    roughnessPct: 84,
    clearcoatPct: 0,
    swatchHex: '#2B2D33',
  },
  {
    id: 'waxed-canvas',
    label: 'Heavy Canvas',
    feel: '405g · Woven',
    domain: 'leather',
    textureClass: 'canvas',
    profileRef: 'fabric.denim-12oz@1',
    surfaceRef: 'procedural.linen-weave@1',
    roughnessPct: 92,
    clearcoatPct: 0,
    swatchHex: '#676C59',
  },
  {
    id: 'suede-lining',
    label: 'Suede',
    feel: '1.2mm · Velvety',
    domain: 'leather',
    textureClass: 'suede',
    profileRef: 'leather.soft@1',
    surfaceRef: 'scalar-only@1',
    roughnessPct: 96,
    clearcoatPct: 0,
    swatchHex: '#927B63',
  },
];

export const APPAREL_COLOR_SWATCHES: ColorSwatch[] = [
  { label: 'Natural Ecru', hex: '#DFD8C8' },
  { label: 'Oatmeal Linen', hex: '#C6B89E' },
  { label: 'Sage Olive', hex: '#7D9280' },
  { label: 'Work Olive', hex: '#56614C' },
  { label: 'Forest Pine', hex: '#2F4A3C' },
  { label: 'Slate Blue', hex: '#5E7691' },
  { label: 'Raw Indigo', hex: '#273A57' },
  { label: 'Dusty Rose', hex: '#B37B7B' },
  { label: 'Terracotta', hex: '#A5553C' },
  { label: 'Burgundy', hex: '#682934' },
  { label: 'Charcoal', hex: '#383C44' },
  { label: 'Ink Black', hex: '#1E2126' },
];

export const LEATHER_COLOR_SWATCHES: ColorSwatch[] = [
  { label: 'Natural Veg-Tan', hex: '#C49A6C' },
  { label: 'Saddle Cognac', hex: '#9A5D34' },
  { label: 'Chestnut', hex: '#774325' },
  { label: 'Dark Espresso', hex: '#3E271E' },
  { label: 'Oxblood', hex: '#5C2327' },
  { label: 'British Racing Green', hex: '#283F32' },
  { label: 'Midnight Navy', hex: '#233146' },
  { label: 'Stone Taupe', hex: '#988B7D' },
  { label: 'Slate Grey', hex: '#545A63' },
  { label: 'Matte Black', hex: '#1E2024' },
  { label: 'Sand Suede', hex: '#B39B7D' },
  { label: 'Warm Caramel', hex: '#B07444' },
];

const INTERNAL_OR_BODY_PARAM_RE =
  /^(panel_gap|sa|seam_allowance|bust_circ|chest_circ|waist_circ|hip_circ|torso_len|shoulder_width|bust_arc_ease|placket_lap|arc_pair_chord_factor|.*_cut_.*|.*_box_.*|.*_setback|.*_inset|.*_fold_y|.*_lower_y|.*_upper_y|.*_corner_radius|.*_closure_y|.*_end_allowance|.*_turn_allowance)$/;

/**
 * Filter `.lunar` params so only meaningful designer-facing garment/bag proportion
 * controls appear in the optional Pattern Tweaks section (hiding mannequin
 * base measurements and internal drafting helper variables).
 */
export function isDesignerPatternParam(paramName: string): boolean {
  return !INTERNAL_OR_BODY_PARAM_RE.test(paramName.toLowerCase());
}
