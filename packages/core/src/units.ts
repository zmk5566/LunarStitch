export type Dimension = 'scalar' | 'length' | 'angle' | 'arealDensity' | 'mass' | 'force';

export interface Quantity {
  value: number;
  dimension: Dimension;
}

const UNIT_TABLE: Record<string, { dimension: Dimension; scale: number }> = {
  mm: { dimension: 'length', scale: 1 },
  cm: { dimension: 'length', scale: 10 },
  m: { dimension: 'length', scale: 1000 },
  in: { dimension: 'length', scale: 25.4 },
  deg: { dimension: 'angle', scale: Math.PI / 180 },
  rad: { dimension: 'angle', scale: 1 },
  'kg/m2': { dimension: 'arealDensity', scale: 1 },
  'g/m2': { dimension: 'arealDensity', scale: 0.001 },
  gsm: { dimension: 'arealDensity', scale: 0.001 },
  kg: { dimension: 'mass', scale: 1 },
  g: { dimension: 'mass', scale: 0.001 },
  N: { dimension: 'force', scale: 1 },
  '%': { dimension: 'scalar', scale: 0.01 },
};

export function quantity(value: number, dimension: Dimension = 'scalar'): Quantity {
  return { value, dimension };
}

export function isQuantity(value: unknown): value is Quantity {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Quantity).value === 'number' &&
    typeof (value as Quantity).dimension === 'string'
  );
}

export function quantityFromLiteral(value: number, unit = ''): Quantity {
  if (!unit) return quantity(value);
  const definition = UNIT_TABLE[unit];
  if (!definition) throw new Error(`Unknown unit '${unit}'`);
  return quantity(value * definition.scale, definition.dimension);
}

export function addQuantity(a: Quantity, b: Quantity, operator: '+' | '-' = '+'): Quantity {
  if (a.dimension !== b.dimension) {
    throw new Error(
      `Cannot ${operator === '+' ? 'add' : 'subtract'} ${a.dimension} and ${b.dimension}`,
    );
  }
  return quantity(operator === '+' ? a.value + b.value : a.value - b.value, a.dimension);
}

export function multiplyQuantity(a: Quantity, b: Quantity, operator: '*' | '/' = '*'): Quantity {
  if (operator === '/') {
    if (b.value === 0) throw new Error('Division by zero');
    if (b.dimension === 'scalar') return quantity(a.value / b.value, a.dimension);
    if (a.dimension === b.dimension) return quantity(a.value / b.value, 'scalar');
    throw new Error(`Cannot divide ${a.dimension} by ${b.dimension}`);
  }
  if (a.dimension === 'scalar') return quantity(a.value * b.value, b.dimension);
  if (b.dimension === 'scalar') return quantity(a.value * b.value, a.dimension);
  throw new Error(`Cannot multiply ${a.dimension} by ${b.dimension}`);
}

export function expectDimension(value: unknown, dimension: Dimension, label: string): number {
  if (!isQuantity(value) || value.dimension !== dimension) {
    throw new Error(
      `${label} must be ${dimension}, got ${isQuantity(value) ? value.dimension : typeof value}`,
    );
  }
  return value.value;
}

export function scalarValue(value: unknown, label: string): number {
  return expectDimension(value, 'scalar', label);
}

export function lengthMm(value: unknown, label: string): number {
  return expectDimension(value, 'length', label);
}

export function positiveLengthMm(value: unknown, label: string): number {
  const n = lengthMm(value, label);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be greater than zero`);
  return n;
}

export function nonNegativeLengthMm(value: unknown, label: string): number {
  const n = lengthMm(value, label);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be non-negative`);
  return n;
}

export function positiveMassKg(value: unknown, label: string): number {
  const n = expectDimension(value, 'mass', label);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be greater than zero`);
  return n;
}

export function positiveForceN(value: unknown, label: string): number {
  const n = expectDimension(value, 'force', label);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be greater than zero`);
  return n;
}
