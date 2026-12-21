import test from 'node:test';
import assert from 'node:assert/strict';
import { AssistantMessageComponent, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { AsyncView } from '../src/async-activity/async-view.mjs';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { harness, message } from './helpers.mjs';

for (const padding of [0, 1, 3]) test(`activity text aligns with fallback headings regardless of native padding ${padding}`, t => {
  const h = harness();
  const call = { type: 'toolCall', id: 'tool', name: 'read', arguments: {} };
  const text = 'Dodam dzielnicę i wycenę nieruchomości opartą na wartości bazowej oraz wskaźniku rynku.';
  const raw = message(`${text}\n\nSprzedaże i wypłaty zapiszę jako ujemne przepływy.`, [call]);
  raw.content.unshift({ type: 'thinking', thinking: 'Checking source architecture\n\nPreparing baseline' });
  const row = new AssistantMessageComponent(raw, false, undefined, '', padding);
  h.chat.addChild(new ToolExecutionComponent('read', 'first', {}, {}, undefined, h.tui, process.cwd()));
  h.chat.addChild(row);
  h.chat.addChild(new ToolExecutionComponent('read', 'tool', {}, {}, undefined, h.tui, process.cwd()));
  const bridge = h.mount(); t.after(() => bridge.dispose());
  for (const width of [80, 45, 100, 45]) {
    const lines = h.paint(width).split('\n');
    assert.ok(lines.some(line => line.startsWith('│ ▸ Agent research')));
    assert.ok(lines.some(line => line.startsWith('│   Checking source architecture')));
    assert.ok(lines.some(line => line.startsWith('│   Preparing baseline')));
    const wrapped = wrapTextWithAnsi(text, width - 8);
    for (const [i, line] of wrapped.entries()) {
      assert.ok(lines.some(rendered => rendered.startsWith(`│ ${i ? '  ' : '▸ '}${line}`)), line);
    }
    assert.ok(lines.some(line => line.startsWith('│   Sprzedaże i wypłaty')));
    assert.ok(lines.every(line => visibleWidth(line) <= width - 2));
  }
  assert.equal(row.outputPad, padding);
  bridge.dispose();
  assert.ok(h.paint().split('\n').some(line => line.startsWith(' '.repeat(padding) + 'Dodam')));
});

test('async hidden-row indicators and clickable arrows follow the top, middle and bottom viewport', t => {
  const store = new BranchRuns(); store.reset({});
  store.merge(Array.from({ length: 24 }, (_, i) => ({ id: `row${i}`, role: 'worker', label: `Task ${i}`, executionState: 'completed' })));
  const tui = { mode: 'fullscreen', terminal: { rows: 32 }, requestRender() {} };
  const view = new AsyncView(tui, { reducedMotion: true }); t.after(() => view.dispose());
  view.update(store);
  const paint = (width = 100) => view.render(width).map(stripTerminalSequences);
  let lines = paint();
  assert.match(lines[0], /Async activity 󰁅 ─/);
  assert.doesNotMatch(lines.join('\n'), /above/);
  assert.match(lines.at(-2), /^│ \.\.\. 16 below/);
  assert.deepEqual(view.hits.map(hit => hit.direction), [1]);
  const click = hit => view.handleMouse({ type: 'click', button: 'left', x: hit.x, y: 0, width: 100 });
  assert.deepEqual(click(view.hits[0]), { handled: true });
  lines = paint();
  assert.match(lines[0], /Async activity 󰁝 󰁅 ─/);
  assert.match(lines[1], /^│ \.\.\. 8 above/);
  assert.match(lines.at(-2), /^│ \.\.\. 8 below/);
  assert.deepEqual(view.hits.map(hit => hit.direction), [-1, 1]);
  click(view.hits[1]);
  lines = paint();
  assert.match(lines[0], /Async activity 󰁝 ─/);
  assert.match(lines[1], /^│ \.\.\. 16 above/);
  assert.doesNotMatch(lines.join('\n'), /below/);
  assert.deepEqual(view.hits.map(hit => hit.direction), [-1]);
  for (const width of [30, 60, 100]) assert.ok(paint(width).every(line => visibleWidth(line) <= width - 2));
  tui.terminal.rows = 8;
  lines = paint();
  assert.match(lines.at(-2), /^│ \.\.\. 6 below/);
  view.update({ runs: new Map([...store.runs].slice(0, 1)), counts: () => store.counts(), reasons: [] });
  lines = paint();
  assert.match(lines[0], /Async activity ─/);
  assert.doesNotMatch(lines.join('\n'), /above|below|󰁝|󰁅/);
  assert.deepEqual(view.hits, []);
  assert.equal(view.offset, 0);
});
