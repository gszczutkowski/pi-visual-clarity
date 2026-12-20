import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleWidth } from '@earendil-works/pi-tui';
import { resolveConfig } from '../src/config.mjs';
import { renderFooter, footerVariant, variants } from '../src/footer/render-footer.mjs';

test('config: defaults → base → explicit nested project keys, including false', () => {
  const config = resolveConfig({ diagnostics: { enabled: false }, asyncActivity: { reducedMotion: true } }, { promptNavigation: false, asyncActivity: { enabled: false } });
  assert.equal(config.promptNavigation, false); assert.equal(config.diagnostics.enabled, false);
  assert.deepEqual(config.asyncActivity, { enabled: false, reducedMotion: true, nestedResults: false });
  assert.equal(resolveConfig({}, { asyncActivity: { nestedResults: true } }, false).asyncActivity.nestedResults, false);
  assert.equal(resolveConfig({}, {}, true).asyncActivity.nestedResults, true);
  assert.equal(resolveConfig({ asyncActivity: { nestedResults: false } }, {}, true).asyncActivity.nestedResults, false);
});
test('untrusted logging escalation is rejected; trusted explicit logging is honored', () => {
  const warnings = [];
  assert.equal(resolveConfig({}, { diagnostics: { enabled: true } }, false, x => warnings.push(x)).diagnostics.enabled, false);
  assert.equal(warnings.length, 1);
  assert.equal(resolveConfig({}, { diagnostics: { enabled: true } }, true).diagnostics.enabled, true);
  assert.equal(resolveConfig({ diagnostics: { enabled: true } }, { promptNavigation: false }, false).diagnostics.enabled, true);
});
test('invalid config is not coerced; invalid layer cannot partly activate logging', () => {
  const warnings = [];
  assert.equal(resolveConfig({}, { diagnostics: { enabled: 'false' } }, true, x => warnings.push(x)).diagnostics.enabled, false);
  assert.equal(resolveConfig({}, { __proto__: null, diagnostics: { enabled: true }, footer: 1 }, true).diagnostics.enabled, false);
  assert.equal(warnings.length, 1);
});
const facts = { cwd: 'E:\\Repositories\\pi-visual-clarity', branch: 'master', model: 'gpt-6.1-terra', thinking: 'medium', input: 30800, output: 1300, contextPercent: 3.8, quota: { label: 'Codex', window: '7d0h', percent: 35, resetIn: '2d11h' } };
test('footer chooses FIRST fitting variant based on BOTH terminal-cell line widths, narrow then wide', () => {
  for (const width of [...Array.from({ length: 220 }, (_, i) => i + 1), ...Array.from({ length: 220 }, (_, i) => 220 - i)]) {
    const result = renderFooter(facts, width);
    const expected = variants.find(v => footerVariant(facts, v).every(line => visibleWidth(line) <= width)) ?? 'clipped';
    assert.equal(result.variant, expected, `width ${width}`);
    assert.ok(result.lines.every(line => visibleWidth(line) <= width));
    if (expected !== 'clipped') assert.match(result.lines[0], /master/);
  }
  for (const v of variants) {
    const width = Math.max(...footerVariant(facts, v).map(visibleWidth));
    assert.notEqual(renderFooter(facts, width).variant, 'clipped');
  }
});
test('footer colors thinking and utilization at exact thresholds without coloring adjacent fields', () => {
  const red = '\x1b[38;2;220;72;72m', orange = '\x1b[38;2;230;150;50m', blue = '\x1b[38;2;100;170;225m', reset = '\x1b[0m';
  for (const variant of variants) {
    for (const [thinking, color] of [['off', ''], ['minimal', blue], ['low', blue], ['medium', ''], ['high', orange], ['xhigh', orange], ['max', red], ['unknown', '']]) {
      const line = footerVariant({ model: 'model', thinking }, variant)[1];
      const space = variant === 'd' ? '' : ' ';
      const text = `${space}${thinking}`;
      assert.equal(line, `${space}model • ` + (color ? `${color}${text}${reset}` : text));
    }
    for (const percent of [0, 34.2, 39.9, 40, 49.9, 50, 60, 60.1, 79.9, 80, 89.9, 90, 90.1, 100, 120]) {
      const data = { model: 'model', contextPercent: percent, quota: { label: 'Codex', window: '7d0h', percent, resetIn: '1d12h' } };
      const fields = footerVariant(data, variant)[1].split(' • ');
      assert.equal(fields.shift(), '' + (variant === 'd' ? '' : ' ') + 'model');
      if (variant !== 'f') {
        const text = `󰈸${variant === 'd' ? '' : ' '}${percent.toFixed(1)}%`;
        const color = percent >= 80 ? red : percent >= 40 ? orange : '';
        assert.equal(fields.shift(), color ? `${color}${text}${reset}` : text);
      }
      if (!['e', 'f'].includes(variant)) {
        const remaining = Math.max(0, Number((100 - percent).toFixed(1)));
        const quota = fields.shift(), color = remaining <= 10 ? red : remaining < 40 ? orange : '';
        const bar = '▰'.repeat(Math.round(remaining * 8 / 100)).padEnd(8, '▱');
        const text = variant === 'full' ? `[${bar}] ${remaining}%` : `${remaining}%`;
        assert.equal(quota, (variant === 'full' ? 'Codex 7d0h ' : '') + (color ? `${color}${text}${reset}` : text));
        if (['full', 'a'].includes(variant)) assert.equal(fields.shift(), '󰑐 1d12h');
      }
      assert.deepEqual(fields, []);
      for (const width of [1, 40, 80, 120, 200]) assert.ok(renderFooter(data, width).lines.every(line => visibleWidth(line) <= width));
    }
  }
});
test('footer: no Git or metrics, long/wide names and control-sequence sanitization', () => {
  for (const data of [{ cwd: '/tmp/project' }, { cwd: '/項目/'.repeat(40), branch: 'feature/'.repeat(40), model: '模型'.repeat(30) }, { cwd: '/tmp/\x1b]8;;evil\x07repo', model: 'model\nnext' }]) {
    for (const width of [0, 1, 10, 40, 80, 120]) assert.ok(renderFooter(data, width).lines.every(x => visibleWidth(x) <= width));
  }
  assert.deepEqual(renderFooter({ cwd: '/tmp/project' }, 80).lines, [' /tmp/project']);
});
