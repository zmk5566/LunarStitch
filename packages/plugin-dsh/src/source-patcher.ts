import type { LunarIr } from '@lunarstitch/core';

export interface EditableParamEntry {
  name: string;
  rawExpr: string;
  valueMmOrScalar: number | null;
  unit: string | null;
  comment?: string;
}

/**
 * Guards against syntax-breaking value literals before splicing into `.lunar` source.
 */
export function validateLunarValueLiteral(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('Value literal cannot be empty.');
  }
  if (/[;{}\r\n]/.test(trimmed)) {
    throw new Error(`Invalid Lunar value literal '${trimmed}': must not contain ';', braces, or newlines.`);
  }
  return trimmed;
}

/**
 * Surgically updates a top-level `param <name> = <expr>;` declaration in `.lunar` source,
 * preserving inline comments and surrounding formatting.
 */
export function patchLunarParam(
  source: string,
  paramName: string,
  formattedValue: string,
): string {
  const safeVal = validateLunarValueLiteral(formattedValue);
  const re = new RegExp(
    `(^|\\n)([ \\t]*param\\s+${escapeRegex(paramName)}\\s*=\\s*)([^;\\n]+)(;[ \\t]*(?:\\/\\/[^\\n]*)?)`,
  );
  if (!re.test(source)) {
    throw new Error(`Could not find top-level param '${paramName}' in .lunar source.`);
  }
  return source.replace(re, `$1$2${safeVal}$4`);
}

/**
 * Surgical, comment-preserving source patcher for `.lunar` block properties
 * (`material`, `panel`, `mannequin`, `dart`, `seam`, `form`, `thread`, etc.).
 */
export function patchLunarBlockProperty(
  source: string,
  blockType: string,
  blockName: string,
  propertyName: string,
  formattedValue: string | null,
): string {
  const safeVal = formattedValue === null ? null : validateLunarValueLiteral(formattedValue);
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
  const propRegex = new RegExp(
    `(^|\\n)([ \\t]*)${escapeRegex(propertyName)}\\s*=\\s*[^;\\n]*;([ \\t]*(?:\\/\\/[^\\n]*)?)`,
  );
  const propMatch = propRegex.exec(body);

  let nextBody: string;
  if (safeVal === null) {
    nextBody = propMatch ? body.replace(propRegex, '') : body;
  } else if (propMatch) {
    nextBody = body.replace(propRegex, `$1$2${propertyName} = ${safeVal};$3`);
  } else {
    const indentMatch = body.match(/\n([ \t]+)\S/);
    const indent = indentMatch ? indentMatch[1] : '    ';
    const trimmedEnd = body.replace(/[ \t]*$/, '');
    const needsNewline = !trimmedEnd.endsWith('\n');
    const closingIndentMatch = body.match(/\n([ \t]*)$/);
    const closingIndent = closingIndentMatch ? closingIndentMatch[1] : '  ';
    nextBody = `${trimmedEnd}${needsNewline ? '\n' : ''}${indent}${propertyName} = ${safeVal};\n${closingIndent}`;
  }

  return source.slice(0, openBraceIdx + 1) + nextBody + source.slice(closeBraceIdx);
}

/**
 * Clones an existing `material <fromName> { ... }` block into a new independent
 * `material <newName> { ... }` block inserted right after the source block,
 * preserving comments and formatting. Used when a designer edits a single panel
 * that previously shared a material with other panels (color-blocking / patchwork).
 */
export function cloneLunarMaterialBlock(
  source: string,
  fromMaterialName: string,
  newMaterialName: string,
): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(newMaterialName)) {
    throw new Error(`Invalid material identifier '${newMaterialName}'`);
  }
  const existingTarget = new RegExp(`\\bmaterial\\s+${escapeRegex(newMaterialName)}\\s*\\{`);
  if (existingTarget.test(source)) {
    return source;
  }

  const headerRegex = new RegExp(`(^|\\n)([ \\t]*)material\\s+${escapeRegex(fromMaterialName)}\\s*\\{`);
  const match = headerRegex.exec(source);
  if (!match) {
    throw new Error(`Could not find material '${fromMaterialName}' in source`);
  }

  const indent = match[2] ?? '  ';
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
    throw new Error(`Unterminated material '${fromMaterialName}' block`);
  }

  const body = source.slice(openBraceIdx + 1, closeBraceIdx);
  const clonedBlock = `\n\n${indent}material ${newMaterialName} {${body}}`;
  return source.slice(0, closeBraceIdx + 1) + clonedBlock + source.slice(closeBraceIdx + 1);
}

/**
 * Ensures `panelName` has its own unshared material block in `.lunar` source.
 * If other panels currently share the same material, clones a private material
 * block `<panelName>_mat` and rebinds `panel <panelName>.material` cleanly.
 */
export function forkMaterialForPanelIfShared(
  source: string,
  ir: LunarIr,
  panelName: string,
): { source: string; materialName: string; forked: boolean } {
  const panel = ir.panels[panelName];
  if (!panel) {
    throw new Error(`Unknown panel '${panelName}'`);
  }
  const currentMat = panel.material;
  const sharers = Object.values(ir.panels).filter((p) => p.material === currentMat);
  if (sharers.length <= 1) {
    return { source, materialName: currentMat, forked: false };
  }

  const baseCandidate = `${panelName}_mat`;
  let candidate = baseCandidate;
  let suffix = 2;
  while (
    candidate in ir.materials ||
    new RegExp(`\\bmaterial\\s+${escapeRegex(candidate)}\\s*\\{`).test(source)
  ) {
    candidate = `${baseCandidate}_${suffix}`;
    suffix += 1;
  }

  let nextSource = cloneLunarMaterialBlock(source, currentMat, candidate);
  nextSource = patchLunarBlockProperty(nextSource, 'panel', panelName, 'material', candidate);
  return { source: nextSource, materialName: candidate, forked: true };
}

/**
 * Extracts all declared top-level `param` entries with parsed numeric value, unit, and comments
 * so cybernetic diagnostic and grading tools can inspect and adjust real authored knobs.
 */
export function extractEditableParams(source: string, ir?: LunarIr | null): EditableParamEntry[] {
  const out: EditableParamEntry[] = [];
  const re = /(?:^|\n)[ \t]*param\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([^;\n]+);(?:[ \t]*\/\/([^\n]*))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    const name = match[1];
    const rawExpr = match[2].trim();
    const comment = match[3]?.trim();
    const literalMatch = /^(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|deg|rad|%)?$/.exec(rawExpr);
    let valueMmOrScalar: number | null = null;
    let unit: string | null = null;
    if (literalMatch) {
      valueMmOrScalar = Number(literalMatch[1]);
      unit = literalMatch[2] ?? null;
    } else if (ir?.parameters && typeof ir.parameters[name]?.value === 'number') {
      valueMmOrScalar = ir.parameters[name].value;
      unit = ir.parameters[name].dimension === 'length' ? 'mm' : null;
    }
    out.push({
      name,
      rawExpr,
      valueMmOrScalar,
      unit,
      ...(comment ? { comment } : {}),
    });
  }
  return out;
}

/**
 * Formats a numeric adjustment while preserving the parameter's existing unit (`mm`, `cm`, `deg`, etc.).
 */
export function formatAdjustedParamValue(entry: EditableParamEntry, delta: number): string {
  if (entry.valueMmOrScalar === null) {
    throw new Error(`Parameter '${entry.name}' is not a simple numeric literal ('${entry.rawExpr}').`);
  }
  const next = Number((entry.valueMmOrScalar + delta).toFixed(2));
  return entry.unit ? `${next}${entry.unit}` : String(next);
}

/**
 * Extracts literal numeric properties (`prop = 148mm;`) inside a specific named block
 * so the cybernetic optimizer can safely probe coupled panel properties (e.g. `neck_width`, `body_offset`).
 */
export function extractNumericBlockProperties(
  source: string,
  blockType: string,
  blockName: string,
): Record<string, { value: number; unit: string | null; raw: string }> {
  const headerRegex = new RegExp(`\\b${escapeRegex(blockType)}\\s+${escapeRegex(blockName)}\\s*\\{`);
  const match = headerRegex.exec(source);
  if (!match) return {};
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
  if (closeBraceIdx === -1) return {};
  const body = source.slice(openBraceIdx + 1, closeBraceIdx);
  const out: Record<string, { value: number; unit: string | null; raw: string }> = {};
  const propRe = /(?:^|\n)[ \t]*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|deg|rad|%)?\s*;/g;
  let pm: RegExpExecArray | null;
  while ((pm = propRe.exec(body)) !== null) {
    out[pm[1]] = {
      value: Number(pm[2]),
      unit: pm[3] ?? null,
      raw: `${pm[2]}${pm[3] ?? ''}`,
    };
  }
  return out;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
