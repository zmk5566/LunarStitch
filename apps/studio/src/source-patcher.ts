export {
  cloneLunarMaterialBlock,
  extractEditableParams,
  extractNumericBlockProperties,
  forkMaterialForPanelIfShared,
  formatAdjustedParamValue,
  patchLunarBlockProperty,
  patchLunarParam,
  validateLunarValueLiteral,
  type EditableParamEntry,
} from '@lunarstitch/plugin-dsh';

export function linearRgbToHex(rgba: readonly [number, number, number, number]): string {
  const toSrgb = (c: number) =>
    c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055;
  const byte = (c: number) =>
    Math.min(255, Math.max(0, Math.round(toSrgb(c) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${byte(rgba[0])}${byte(rgba[1])}${byte(rgba[2])}`.toUpperCase();
}
