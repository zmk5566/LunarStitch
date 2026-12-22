import {
  addQuantity,
  multiplyQuantity,
  quantityFromLiteral,
  type Quantity,
} from '@lunarstitch/core';

export interface Token {
  type: 'string' | 'number' | 'identifier' | 'symbol' | 'eof';
  value: string | number;
  unit?: string;
  line: number;
  column: number;
}

export type AstExpression =
  | { kind: 'string'; value: string }
  | { kind: 'identifier'; name: string }
  | { kind: 'number'; value: number; unit: string }
  | { kind: 'reference'; name: string }
  | { kind: 'list'; items: AstExpression[] }
  | { kind: 'binary'; operator: '+' | '-' | '*' | '/'; left: AstExpression; right: AstExpression };

export interface AstBlock {
  type: string;
  name: string;
  properties: Record<string, AstExpression>;
  line: number;
  column: number;
}

export interface LunarAst {
  version: number;
  name: string;
  units: string;
  parameters: Record<string, AstExpression>;
  blocks: AstBlock[];
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_.-]*/;
const NUMBER = /^(?:\d+\.\d*|\.\d+|\d+)/;
const UNIT_SUFFIX = /^(?:kg\/m2|g\/m2|gsm|kg|mm|cm|in|deg|rad|m|g|N|%)(?![A-Za-z0-9_])/;

export function tokenizeLunar(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  let column = 1;

  const advance = (text: string): void => {
    for (const ch of text) {
      if (ch === '\n') {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
    index += text.length;
  };

  while (index < source.length) {
    const rest = source.slice(index);
    const ws = rest.match(/^\s+/)?.[0];
    if (ws) {
      advance(ws);
      continue;
    }

    const comment = rest.match(/^(?:\/\/|#)[^\n]*/)?.[0];
    if (comment) {
      advance(comment);
      continue;
    }

    const start = { line, column };
    if (rest[0] === '"') {
      let cursor = 1;
      let value = '';
      while (cursor < rest.length && rest[cursor] !== '"') {
        if (rest[cursor] === '\\') {
          const escaped = rest[cursor + 1];
          const replacements: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\' };
          if (!(escaped in replacements)) throw syntaxError('Unknown string escape', start);
          value += replacements[escaped];
          cursor += 2;
        } else {
          value += rest[cursor];
          cursor += 1;
        }
      }
      if (rest[cursor] !== '"') throw syntaxError('Unterminated string', start);
      const raw = rest.slice(0, cursor + 1);
      tokens.push({ type: 'string', value, ...start });
      advance(raw);
      continue;
    }

    const numeric = rest.match(NUMBER)?.[0];
    if (numeric) {
      const unit = rest.slice(numeric.length).match(UNIT_SUFFIX)?.[0] ?? '';
      const raw = numeric + unit;
      tokens.push({ type: 'number', value: Number(numeric), unit, ...start });
      advance(raw);
      continue;
    }

    const ident = rest.match(IDENTIFIER)?.[0];
    if (ident) {
      tokens.push({ type: 'identifier', value: ident, ...start });
      advance(ident);
      continue;
    }

    if ('{}()[],;=+-*/'.includes(rest[0])) {
      tokens.push({ type: 'symbol', value: rest[0], ...start });
      advance(rest[0]);
      continue;
    }

    throw syntaxError(`Unexpected character '${rest[0]}'`, start);
  }

  tokens.push({ type: 'eof', value: '', line, column });
  return tokens;
}

function syntaxError(message: string, pos: { line: number; column: number }): SyntaxError {
  return new SyntaxError(`${message} at ${pos.line}:${pos.column}`);
}

export function parseLunar(source: string): LunarAst {
  const tokens = tokenizeLunar(source);
  let cursor = 0;
  const current = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const match = (value: string) => current().value === value;
  const expect = (value: string): Token => {
    if (!match(value)) {
      throw syntaxError(`Expected '${value}', got '${String(current().value)}'`, current());
    }
    return take();
  };
  const expectType = <T extends Token['type']>(type: T): Token => {
    if (current().type !== type) {
      throw syntaxError(`Expected ${type}, got ${current().type}`, current());
    }
    return take();
  };

  expect('lunarstitch');
  const version = Number(expectType('number').value);
  expect(';');
  expect('project');
  const name = String(expectType('string').value);
  expect('{');

  const ast: LunarAst = {
    version,
    name,
    units: 'mm',
    parameters: {},
    blocks: [],
  };

  while (!match('}')) {
    const keywordToken = expectType('identifier');
    const keyword = String(keywordToken.value);
    if (keyword === 'units') {
      ast.units = String(expectType('identifier').value);
      expect(';');
      continue;
    }
    if (keyword === 'param') {
      const paramName = String(expectType('identifier').value);
      expect('=');
      ast.parameters[paramName] = parseExpression();
      expect(';');
      continue;
    }

    const blockName = String(expectType('identifier').value);
    expect('{');
    const properties: Record<string, AstExpression> = {};
    while (!match('}')) {
      const propName = String(expectType('identifier').value);
      expect('=');
      properties[propName] = parsePropertyValue();
      expect(';');
    }
    expect('}');
    ast.blocks.push({
      type: keyword,
      name: blockName,
      properties,
      line: keywordToken.line,
      column: keywordToken.column,
    });
  }
  expect('}');
  if (current().type !== 'eof') {
    throw syntaxError('Unexpected content after project', current());
  }
  return ast;

  function parsePropertyValue(): AstExpression {
    if (match('[')) {
      take();
      const items: AstExpression[] = [];
      if (!match(']')) {
        while (true) {
          if (current().type === 'string') {
            items.push({ kind: 'string', value: String(take().value) });
          } else if (current().type === 'identifier') {
            items.push({ kind: 'identifier', name: String(take().value) });
          } else {
            items.push(parseExpression());
          }
          if (match(',')) {
            take();
            if (match(']')) break;
          } else {
            break;
          }
        }
      }
      expect(']');
      return { kind: 'list', items };
    }
    if (current().type === 'string') {
      return { kind: 'string', value: String(take().value) };
    }
    if (current().type === 'identifier') {
      const next = tokens[cursor + 1];
      if (next && next.value === ';') {
        return { kind: 'identifier', name: String(take().value) };
      }
    }
    return parseExpression();
  }

  function parseExpression(minimumPrecedence = 0): AstExpression {
    let left: AstExpression;
    if (match('-')) {
      take();
      left = {
        kind: 'binary',
        operator: '*',
        left: { kind: 'number', value: -1, unit: '' },
        right: parseExpression(3),
      };
    } else if (match('(')) {
      take();
      left = parseExpression();
      expect(')');
    } else if (current().type === 'number') {
      const num = take();
      left = { kind: 'number', value: Number(num.value), unit: num.unit ?? '' };
    } else if (current().type === 'identifier') {
      left = { kind: 'reference', name: String(take().value) };
    } else {
      throw syntaxError(`Expected expression, got '${String(current().value)}'`, current());
    }

    const precedence: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };
    while (String(current().value) in precedence && precedence[String(current().value)] >= minimumPrecedence) {
      const operator = String(take().value) as '+' | '-' | '*' | '/';
      const right = parseExpression(precedence[operator] + 1);
      left = { kind: 'binary', operator, left, right };
    }
    return left;
  }
}

export function evaluateExpression(
  expression: AstExpression,
  environment: Record<string, AstExpression>,
  resolving: Set<string> = new Set(),
): Quantity | string {
  if (expression.kind === 'number') {
    return quantityFromLiteral(expression.value, expression.unit);
  }
  if (expression.kind === 'string') return expression.value;
  if (expression.kind === 'list') {
    return expression.items
      .map((item) => {
        const v = evaluateExpression(item, environment, resolving);
        return typeof v === 'string' ? v : String(v.value);
      })
      .join(',');
  }
  if (expression.kind === 'identifier') {
    if (expression.name in environment) {
      return evaluateExpression({ kind: 'reference', name: expression.name }, environment, resolving);
    }
    return expression.name;
  }
  if (expression.kind === 'reference') {
    if (!(expression.name in environment)) {
      throw new Error(`Unknown parameter '${expression.name}'`);
    }
    if (resolving.has(expression.name)) {
      throw new Error(`Cyclic parameter '${expression.name}'`);
    }
    resolving.add(expression.name);
    const val = evaluateExpression(environment[expression.name], environment, resolving);
    resolving.delete(expression.name);
    return val;
  }
  const left = evaluateExpression(expression.left, environment, resolving);
  const right = evaluateExpression(expression.right, environment, resolving);
  if (typeof left === 'string' || typeof right === 'string') {
    throw new Error('Cannot apply arithmetic to string expression');
  }
  if (expression.operator === '+' || expression.operator === '-') {
    return addQuantity(left, right, expression.operator);
  }
  return multiplyQuantity(left, right, expression.operator);
}
