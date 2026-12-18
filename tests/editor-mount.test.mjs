import test from 'node:test';
import assert from 'node:assert/strict';
import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container } from '@earendil-works/pi-tui';
import { mountNavigation } from '../src/editor.mjs';
for (const mode of ['regular', 'fullscreen']) test(`${mode}: mount/dispose decorates SAME native editor; draft, undo/history, pastes and autocomplete objects survive ten reloads`, () => {
  const tui = { mode, terminal: { rows: 20 }, requestRender() {}, children: [] };
  const native = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false }, { embedWorkingStatus: true });
  native.setText(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'));
  native.addToHistory('previous prompt');
  const provider = { getSuggestions: () => null }; native.setAutocompleteProvider(provider);
  const slot = new Container(); slot.addChild(native); tui.children[4] = slot;
  const ctx = { ui: { getEditorComponent: () => undefined, notify() {}, setEditorComponent() { throw Error('replacing native editor forbidden'); } } };
  const identities = ['state', 'undoStack', 'history', 'pastes', 'autocompleteProvider'].map(key => [key, native[key]]);
  const originalRender = native.render, text = native.getText(), undo = structuredClone(native.undoStack);
  for (let i = 0; i < 10; i++) {
    const off = mountNavigation(ctx, tui);
    assert.notEqual(native.render, originalRender);
    assert.match(native.render(80)[0], /24 more/);
    assert.equal(native.hits.length, 2);
    for (const [key, object] of identities) assert.equal(native[key], object, key);
    off(); assert.equal(native.render, originalRender); assert.equal(slot.children[0], native);
    assert.equal(native.getText(), text); assert.deepEqual(structuredClone(native.undoStack), undo);
  }
});
