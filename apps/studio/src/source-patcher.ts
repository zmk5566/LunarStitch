/**
 * Surgical, comment-preserving source patcher for `.lunar` block properties.
 *
 * Keeps `/src/project.lunar` as the single source of truth when users adjust
 * material color, grain angle, surface preset, roughness, or panel material
 * assignments from the Studio Inspector.
 */
export function patchLunarBlockProperty(
  source: string,
  blockType: string,
  blockName: string,
  propertyName: string,
  formattedValue: string | null,
): string {
  const headerRegex = new RegExp(`\\b${escapeRegex(blockType)}\\s+${escapeRegex(blockName)}\\s*\\{`);
  const match = headerRegex.exec(source);
  if (!match) {
    throw new Error(`Could not find ${blockType} '${blockName}' in source`);
  }

  const openBraceIdx = match.index + match[0].length - 1;
  let depth = 0;
  let closeBraceIdx = -1;
  for (let i = openBraceIdx; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        closeBraceIdx = i;
        break;
      }
    }
  }
  if (closeBraceIdx === -1) {
    throw new Error(`Unterminated ${blockType} '${blockName}' block`);
  }

  const body = source.slice(openBraceIdx + 1, closeBraceIdx);
  const propRegex = new RegExp(`(^|\\n)([ \\t]*)${escapeRegex(propertyName)}\\s*=\\s*[^;]*;`);
  const propMatch = propRegex.exec(body);

  let nextBody: string;
  if (formattedValue === null) {
    nextBody = propMatch ? body.replace(propRegex, '') : body;
  } else if (propMatch) {
    nextBody = body.replace(propRegex, `$1$2${propertyName} = ${formattedValue};`);
  } else {
    const indentMatch = body.match(/\n([ \t]+)\S/);
    const indent = indentMatch ? indentMatch[1] : '    ';
    const trimmedEnd = body.replace(/[ \t]*$/, '');
    const needsNewline = !trimmedEnd.endsWith('\n');
    const closingIndentMatch = body.match(/\n([ \t]*)$/);
    const closingIndent = closingIndentMatch ? closingIndentMatch[1] : '  ';
    nextBody = `${trimmedEnd}${needsNewline ? '\n' : ''}${indent}${propertyName} = ${formattedValue};\n${closingIndent}`;
  }

  return source.slice(0, openBraceIdx + 1) + nextBody + source.slice(closeBraceIdx);
}

export function linearRgbToHex(rgba: readonly [number, number, number, number]): string {
  const toSrgb = (c: number) =>
    c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055;
  const byte = (c: number) =>
    Math.min(255, Math.max(0, Math.round(toSrgb(c) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${byte(rgba[0])}${byte(rgba[1])}${byte(rgba[2])}`.toUpperCase();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
