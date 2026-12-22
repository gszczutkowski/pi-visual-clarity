import test from 'node:test';
import assert from 'node:assert/strict';
import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { NavigationEditor, mountNavigation } from '../src/editor.mjs';
const theme = { borderColor: x => x, selectList: {} }, keys = { matches: () => false };
function setup() {
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {} };
  const editor = new NavigationEditor(tui, theme, keys);
  const text = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'); editor.setText(text);
  return { tui, editor, text };
}
function click(editor, icon, width = 80, button = 'left') {
  const lines = editor.render(width), y = lines.findIndex(x => x.includes(icon));
  assert.ok(y >= 0, `missing ${icon}`);
  const x = visibleWidth(lines[y].split(icon)[0]);
  return editor.handleMouse({ type: 'click', button, x, y, width, height: lines.length });
}
test('native 80×20: 24 hidden visual lines at each end, page moves six, draft and undo/history unchanged', () => {
  const { editor, text } = setup();
  const history = editor.history, undo = structuredClone(editor.undoStack);
  assert.match(editor.render(80)[0], /24 more/);
  assert.equal(click(editor, '󰞕').focus, true); assert.equal(editor.getCursor().line, 0);
  assert.match(editor.render(80).at(-1), /24 more/);
  click(editor, '󰁅'); assert.equal(editor.getCursor().line, 6);
  click(editor, '󰞒'); assert.equal(editor.getCursor().line, 29);
  assert.equal(editor.getText(), text); assert.equal(editor.history, history); assert.deepEqual(structuredClone(editor.undoStack), undo);
});
test('soft wraps, resize, stale hits, right clicks and regular input mode are independent of window size', () => {
  const { editor, tui } = setup();
  editor.setText('wrapped '.repeat(400)); const text = editor.getText();
  assert.match(editor.render(80)[0], /more/);
  click(editor, '󰞕', 80, 'right'); const before = editor.getCursor();
  assert.deepEqual(editor.getCursor(), before);
  click(editor, '󰞕'); assert.equal(editor.getCursor().line, 0);
  assert.doesNotMatch(editor.render(80)[0], /more/);
  assert.match(editor.render(80).at(-1), /more/);
  editor.render(8); assert.equal(editor.hits.length, 0);
  assert.ok(editor.render(8).every(x => visibleWidth(x) <= 8));
  tui.mode = 'regular'; const cursor = editor.getCursor();
  click(editor, '󰞒'); assert.deepEqual(editor.getCursor(), cursor);
  assert.equal(editor.getText(), text);
});
test('working status wins collisions; short draft matches native borders', () => {
  const { editor, tui, text } = setup();
  const native = new CustomEditor(tui, theme, keys, { embedWorkingStatus: true });
  const status = { renderInBorder: () => '\x1b[32mWorking\x1b[0m', renderSpinnerInBorder: () => '●' };
  for (const e of [editor, native]) { e.setWorkingStatusIndicator(status); e.setText(text); }
  assert.match(editor.render(80)[0], /Working/);
  assert.equal(editor.render(24)[0], native.render(24)[0]);
  assert.equal(editor.hits.filter(x => x.y === 0).length, 0);
  for (const e of [editor, native]) e.setText('short');
  assert.equal(editor.render(80)[0], native.render(80)[0]);
});
test('another editor before or after mounting is never reclaimed', async () => {
  const warnings = []; let factory = () => 'foreign';
  const ctx = { ui: { getEditorComponent: () => factory, setEditorComponent: value => { factory = value; }, notify: x => warnings.push(x) } };
  const foreign = factory; mountNavigation(ctx)(); assert.equal(factory, foreign);
  await Promise.resolve();
  assert.equal(warnings.length, 1);
  const { tui } = setup();
  const native = new CustomEditor(tui, theme, keys);
  const slot = new Container(); slot.addChild(native); tui.children = [null, null, null, null, slot];
  factory = undefined; const off = mountNavigation(ctx, tui);
  assert.equal(factory, undefined); assert.notEqual(native.render, CustomEditor.prototype.render);
  factory = foreign; off(); assert.equal(factory, foreign); assert.equal(slot.children[0], native);
});
