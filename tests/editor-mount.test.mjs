import test from 'node:test';
import assert from 'node:assert/strict';
import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container, Text, visibleWidth } from '@earendil-works/pi-tui';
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
    const top = slot.render(80)[0];
    assert.match(top, /󰞕  󰁝 24 more/);
    assert.equal(slot.render, originalSlotRender);
    assert.deepEqual(Object.getOwnPropertyDescriptor(slot, 'render'), descriptor);
    assert.notEqual(native.render, originalRender);
    assert.equal(Object.hasOwn(native, 'hits'), false);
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
test('foreign editor or incompatible native hooks after reload still retain their owner and warning', async () => {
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
    assert.deepEqual(warnings, []); // Never notify from within the slot's render.
    await Promise.resolve();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], foreign ? /another extension/ : /hooks unavailable/);
    off();
  }
});

for (const trigger of ['mount repaint', 'mouse repaint', 'page scroll', 'dispose repaint']) test(`editor ${trigger} rejection is contained without changing native state`, async () => {
  let reject = trigger === 'mount repaint';
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {
    if (reject) return Promise.reject(Error('private repaint failure'));
  }, children: [] };
  const editor = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
  const slot = new Container(); slot.addChild(editor); tui.children[4] = slot;
  const draft = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n');
  editor.setText(draft); editor.addToHistory('previous');
  const warnings = [], state = editor.state, history = editor.history, render = editor.render;
  const ctx = { ui: { getEditorComponent: () => undefined, notify: text => warnings.push(text) } };
  const off = mountNavigation(ctx, tui);
  if (trigger === 'mouse repaint' || trigger === 'page scroll') {
    const top = slot.render(80)[0];
    assert.match(top, /󰞕/);
    const click = { type: 'click', button: 'left', x: visibleWidth(top.split('󰞕')[0]), y: 0, width: 80 };
    if (trigger === 'page scroll') {
      const cursor = editor.getCursor();
      editor.pageScroll = async () => { throw Error('private page scroll failure'); };
      assert.equal(editor.handleMouse(click), undefined);
      assert.deepEqual(editor.getCursor(), cursor);
    } else {
      reject = true;
      assert.deepEqual(editor.handleMouse(click), { handled: true, focus: true });
      assert.equal(editor.getCursor().line, 0);
    }
  } else if (trigger === 'dispose repaint') {
    reject = true; off();
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(editor.render, render);
  assert.equal(slot.children[0], editor); assert.equal(editor.getText(), draft);
  assert.equal(editor.state, state); assert.equal(editor.history, history);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /prompt navigation: editor render or input hook failed/);
  assert.doesNotMatch(warnings[0], /private/);
  off();
});

test('editor cleanup leaves later foreign hooks and their layout data intact', () => {
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {}, children: [] };
  const editor = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
  const slot = new Container(); slot.addChild(editor); tui.children[4] = slot;
  const off = mountNavigation({ ui: { getEditorComponent: () => undefined } }, tui);
  const foreign = () => ['foreign editor'];
  const hits = editor.hits = [{ x: 5 }];
  editor.render = foreign; editor.renderRows = 10;
  off();
  assert.equal(editor.render, foreign);
  assert.equal(editor.hits, hits); assert.equal(editor.renderRows, 10);
});

for (const owner of ['editor', 'slot']) test(`same-size foreign ${owner} renderer cannot use stale navigation geometry`, () => {
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {}, children: [] };
  const editor = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
  editor.setText(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'));
  const slot = new Container(); slot.addChild(editor); tui.children[4] = slot;
  const nativeMouse = editor.handleMouse;
  const off = mountNavigation({ ui: { getEditorComponent: () => undefined } }, tui);
  const width = 80, top = slot.render(width)[0], cursor = editor.getCursor();
  assert.match(top, /󰞕/);
  const replacement = owner === 'editor' ? editor : slot;
  const foreign = () => ['foreign editor view'];
  replacement.render = foreign;
  assert.equal(slot.render(width)[0], 'foreign editor view');
  for (const y of [0, 1]) {
    assert.equal(editor.handleMouse({ type: 'click', button: 'left', x: visibleWidth(top.split('󰞕')[0]), y, width }), undefined);
    assert.deepEqual(editor.getCursor(), cursor);
  }
  off();
  assert.equal(replacement.render, foreign);
  assert.equal(editor.handleMouse, nativeMouse);
});

test('editor border failure falls back to native lines without replacing the editor or its draft', async () => {
  const tui = { mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {}, children: [] };
  const native = new CustomEditor(tui, { borderColor: x => {
    if (x.includes('󰞕')) throw Error('private navigation fault');
    return x;
  }, selectList: {} }, { matches: () => false });
  const draft = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n');
  native.setText(draft); native.addToHistory('previous');
  const slot = new Container(); slot.addChild(native); tui.children[4] = slot;
  const warnings = [], state = native.state, history = native.history, render = native.render;
  const ctx = { ui: { getEditorComponent: () => undefined, notify: text => warnings.push(text) } };
  const off = mountNavigation(ctx, tui);
  assert.notEqual(native.render, render);
  assert.doesNotMatch(slot.render(80).join('\n'), /󰞕|󰞒/);
  assert.equal(native.render, render);
  assert.equal(slot.children[0], native);
  assert.equal(native.state, state); assert.equal(native.history, history); assert.equal(native.getText(), draft);
  assert.deepEqual(warnings, []);
  await Promise.resolve();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /prompt navigation: editor render or input hook failed/);
  assert.doesNotMatch(warnings[0], /private/);
  off();
  native.borderColor = x => x;
  const again = mountNavigation(ctx, tui);
  assert.match(slot.render(80)[0], /24 more/);
  again();
});
