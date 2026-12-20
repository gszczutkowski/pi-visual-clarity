import test from 'node:test';
import assert from 'node:assert/strict';
import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container, Text } from '@earendil-works/pi-tui';
import { mountNavigation } from '../src/editor.mjs';
for (const mode of ['regular', 'fullscreen']) test(`${mode}: mount/dispose decorates SAME native editor; draft, undo/history, pastes and autocomplete objects survive ten reloads`, () => {
  const tui = { mode, terminal: { rows: 20 }, requestRender() {}, children: [] };
  const native = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false }, { embedWorkingStatus: true });
  native.setText(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'));
  native.addToHistory('previous prompt');
  const provider = { getSuggestions: () => null }; native.setAutocompleteProvider(provider);
  const slot = new Container(); slot.addChild(native); tui.children[4] = slot;
  const warnings = [];
  const ctx = { ui: { getEditorComponent: () => undefined, notify: text => warnings.push(text), setEditorComponent() { throw Error('replacing native editor forbidden'); } } };
  const identities = ['state', 'undoStack', 'history', 'pastes', 'autocompleteProvider'].map(key => [key, native[key]]);
  const originalRender = native.render, text = native.getText(), undo = structuredClone(native.undoStack);
  for (let i = 0; i < 10; i++) {
    const reloadBox = new Container(); reloadBox.addChild(new Text('Reloading...', 0, 0));
    slot.clear(); slot.addChild(reloadBox);
    const originalSlotRender = slot.render, descriptor = Object.getOwnPropertyDescriptor(slot, 'render');
    const off = mountNavigation(ctx, tui);
    assert.deepEqual(warnings, []);
    assert.equal(native.render, originalRender);
    for (let frame = 0; frame < 3; frame++) assert.deepEqual(slot.render(80), reloadBox.render(80));
    slot.clear(); slot.addChild(native);
    assert.match(slot.render(80)[0], /24 more/);
    assert.equal(slot.render, originalSlotRender);
    assert.deepEqual(Object.getOwnPropertyDescriptor(slot, 'render'), descriptor);
    assert.notEqual(native.render, originalRender);
    assert.equal(native.hits.length, 2);
    for (const [key, object] of identities) assert.equal(native[key], object, key);
    off(); assert.equal(native.render, originalRender); assert.equal(slot.children[0], native);
    assert.equal(native.getText(), text); assert.deepEqual(structuredClone(native.undoStack), undo);
    assert.deepEqual(warnings, []);
  }
});
test('dispose while reload is pending cancels mounting, even through a later render wrapper', () => {
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {}, children: [] };
  const native = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
  const slot = new Container(); slot.addChild(new Container()); tui.children[4] = slot;
  const render = native.render, originalSlotRender = slot.render;
  const ctx = { ui: { getEditorComponent: () => undefined, notify(text) { assert.fail(text); } } };
  const off = mountNavigation(ctx, tui), pending = slot.render;
  const foreign = function(width) { return pending.call(this, width); }; slot.render = foreign;
  off(); off();
  slot.clear(); slot.addChild(native); slot.render(80);
  assert.equal(native.render, render); assert.equal(slot.render, foreign);
  delete slot.render;
  slot.clear(); slot.addChild(new Container());
  const cancel = mountNavigation(ctx, tui);
  cancel();
  assert.equal(slot.render, originalSlotRender); assert.equal(Object.hasOwn(slot, 'render'), false);
  slot.clear(); slot.addChild(native); slot.render(80);
  assert.equal(native.render, render);
});
test('foreign editor or incompatible native hooks after reload still retain their owner and warning', () => {
  for (const foreign of [false, true]) {
    const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {}, children: [] };
    const native = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
    const slot = new Container(); slot.addChild(new Container()); tui.children[4] = slot;
    let factory; const warnings = [], originalSlotRender = slot.render;
    const ctx = { ui: { getEditorComponent: () => factory, notify: text => warnings.push(text) } };
    const off = mountNavigation(ctx, tui);
    if (foreign) factory = () => native;
    else native.pageScroll = undefined;
    const render = native.render;
    slot.clear(); slot.addChild(native); slot.render(80); slot.render(80);
    assert.equal(native.render, render); assert.equal(slot.render, originalSlotRender);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], foreign ? /another extension/ : /hooks unavailable/);
    off();
  }
});
