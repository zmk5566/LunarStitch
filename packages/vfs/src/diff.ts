export function createUnifiedDiff(
  beforeText: string,
  afterText: string,
  filePath: string,
  contextLines = 3,
): string {
  const a = beforeText === '' ? [] : beforeText.split('\n');
  const b = afterText === '' ? [] : afterText.split('\n');

  const n = a.length;
  const m = b.length;
  // LCS DP table for deterministic, dependency-free diffs
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  interface EditOp {
    kind: 'equal' | 'delete' | 'insert';
    line: string;
    oldLine: number;
    newLine: number;
  }

  const ops: EditOp[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'equal', line: a[i], oldLine: oldLine++, newLine: newLine++ });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'delete', line: a[i], oldLine: oldLine++, newLine });
      i += 1;
    } else {
      ops.push({ kind: 'insert', line: b[j], oldLine, newLine: newLine++ });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: 'delete', line: a[i], oldLine: oldLine++, newLine });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: 'insert', line: b[j], oldLine, newLine: newLine++ });
    j += 1;
  }

  const changedIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.kind !== 'equal') changedIndices.push(idx);
  });
  if (changedIndices.length === 0) return '';

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = hunks.at(-1);
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const lines: string[] = [`--- a${filePath}`, `+++ b${filePath}`];
  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    const oldStart = slice[0]?.oldLine ?? 1;
    const newStart = slice[0]?.newLine ?? 1;
    const oldCount = slice.filter((op) => op.kind !== 'insert').length;
    const newCount = slice.filter((op) => op.kind !== 'delete').length;
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      const prefix = op.kind === 'equal' ? ' ' : op.kind === 'delete' ? '-' : '+';
      lines.push(`${prefix}${op.line}`);
    }
  }
  return lines.join('\n');
}
