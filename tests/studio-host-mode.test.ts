import test from 'node:test';
import assert from 'node:assert/strict';
import { detectStudioHostMode } from '../apps/studio/src/host-mode.ts';
import {
  clampNumber,
  DEFAULT_WORKSPACE_LAYOUT,
  LAYOUT_LIMITS,
} from '../apps/studio/src/workspace-layout.ts';

test('detectStudioHostMode selects standalone vs dsh-plugin across URL, iframe, and global signals', () => {
  // Default desktop browser standalone session
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: false, globalDshFlag: false }),
    'standalone',
  );

  // Explicit URL query signals for DeepSeek Harness embedding
  assert.equal(
    detectStudioHostMode({ search: '?host=dsh', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?embed=dsh', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?mode=plugin', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '?chat=off', isIframe: false, globalDshFlag: false }),
    'dsh-plugin',
  );

  // Automatic iframe and global runtime flag detection
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: true, globalDshFlag: false }),
    'dsh-plugin',
  );
  assert.equal(
    detectStudioHostMode({ search: '', isIframe: false, globalDshFlag: true }),
    'dsh-plugin',
  );

  // Explicit chat=on or host=standalone overrides iframe embedding when requested
  assert.equal(
    detectStudioHostMode({ search: '?chat=on', isIframe: true, globalDshFlag: true }),
    'standalone',
  );
  assert.equal(
    detectStudioHostMode({
      explicit: 'dsh-plugin',
      search: '?chat=on',
      isIframe: false,
      globalDshFlag: false,
    }),
    'dsh-plugin',
  );
});

test('workspace layout defaults start calm and clamp pane dimensions safely', () => {
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.techMode, false);
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.centerView, 'split');
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.leftOpen, true);
  assert.equal(DEFAULT_WORKSPACE_LAYOUT.rightOpen, true);

  assert.equal(clampNumber(100, LAYOUT_LIMITS.leftMin, LAYOUT_LIMITS.leftMax), LAYOUT_LIMITS.leftMin);
  assert.equal(clampNumber(999, LAYOUT_LIMITS.rightMin, LAYOUT_LIMITS.rightMax), LAYOUT_LIMITS.rightMax);
  assert.equal(clampNumber(0.55, LAYOUT_LIMITS.splitMin, LAYOUT_LIMITS.splitMax), 0.55);
  assert.equal(clampNumber(Number.NaN, 200, 400), 200);
});
