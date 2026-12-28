// Plain module smoke check using the host's bundled virtual modules; no extension loaded in Pi.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const hostRoot = process.env.PI_TEST_HOST;
const chunks = join(hostRoot, 'dist/bundle/chunks');
const entries = readdirSync(chunks).filter(name => /^virtual-modules-.*\.js$/.test(name));
assert.equal(entries.length, 1, 'Expected one bundled virtual-modules entry');
const { VIRTUAL_MODULES } = await import(pathToFileURL(join(chunks, entries[0])).href);
const { createJiti } = createRequire(join(hostRoot, 'package.json'))('jiti');
const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, virtualModules: VIRTUAL_MODULES, tryNative: false });
const bridge = await jiti.import(resolve('src/transcript/ui-bridge.mjs'));
const { Container, stripTerminalSequences } = VIRTUAL_MODULES['@earendil-works/pi-tui'];
const { VERSION, UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent, CustomEditor, initTheme } = VIRTUAL_MODULES['@earendil-works/pi-coding-agent'];
const { supportsPiVersion } = await jiti.import(resolve('src/compat.mjs'));
assert.ok(supportsPiVersion(VERSION));
initTheme('dark', false);
const document = new Container(), chat = new Container();
document.addChild(new Container()); document.addChild(new Container()); document.addChild(chat);
chat.addChild(new UserMessageComponent('Bundled host prompt'));
const tui = { children: [document], requestRender() {} };
assert.equal(bridge.locateTranscript(tui), chat);
const nativeRender = chat.render, nativeMouse = chat.handleMouse;
let expanded = false;
const theme = { appearance: 'dark' };
const mounted = bridge.mountTranscript(tui, { ui: { theme, getToolsExpanded: () => expanded, notify(text) { assert.fail(text); } } });
assert.ok(mounted);
const output = chat.render(80).map(stripTerminalSequences).join('\n');
assert.match(output, /User prompt/);
assert.match(output, /Bundled host prompt/);
const call = { type: 'toolCall', id: 'read-1', name: 'read', arguments: { path: 'example' } };
const assistant = text => ({ role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' });
const progress = new AssistantMessageComponent({ ...assistant('Checking native components'), content: [
  { type: 'thinking', thinking: 'Visible bundled reasoning' }, { type: 'text', text: 'Checking native components' }, call,
], stopReason: 'toolUse' });
chat.addChild(progress);
const tool = new ToolExecutionComponent('read', call.id, call.arguments, {}, undefined, tui, process.cwd());
tool.updateResult({ content: [{ type: 'text', text: 'Bundled tool result' }], isError: false });
chat.addChild(tool);
chat.addChild(new AssistantMessageComponent(assistant('Bundled final answer\n\n```powershell\nGet-Date\n```\n\n> Paste this text')));
for (const mode of ['regular', 'fullscreen']) for (const appearance of ['dark', 'light']) {
  tui.mode = mode; theme.appearance = appearance;
  for (const width of [80, 45, 120, 80]) {
    expanded = false;
    const rendered = document.render(width).map(stripTerminalSequences).join('\n');
    assert.equal(rendered.match(/Agent activity/g)?.length, 1);
    assert.equal(rendered.match(/Visible bundled reasoning/g)?.length, 1);
    assert.equal(rendered.match(/Checking native components/g)?.length, 1);
    assert.equal(rendered.match(/Agent answer/g)?.length, 1);
    assert.equal(rendered.match(/Bundled final answer/g)?.length, 1);
    assert.match(rendered, /╭─ powershell 󰆏/);
    assert.match(rendered, /╭─ Tekst do skopiowania 󰆏/);
    assert.doesNotMatch(rendered, /Bundled tool result/);
    expanded = true;
    assert.match(document.render(width).map(stripTerminalSequences).join('\n'), /Bundled tool result/);
  }
}
mounted.dispose();
assert.equal(chat.render, nativeRender);
assert.equal(chat.handleMouse, nativeMouse);
const { mountNavigation } = await jiti.import(resolve('src/editor.mjs'));
tui.mode = 'fullscreen'; tui.terminal = { rows: 20 };
const editor = new CustomEditor(tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
editor.setText(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'));
const slot = new Container(); slot.addChild(new Container()); tui.children[4] = slot;
const nativeEditorRender = editor.render, nativeSlotRender = slot.render;
const off = mountNavigation({ ui: { getEditorComponent: () => undefined, notify(text) { assert.fail(text); } } }, tui);
slot.render(80); assert.equal(editor.render, nativeEditorRender);
slot.clear(); slot.addChild(editor);
assert.match(slot.render(80)[0], /24 more/); assert.equal(slot.render, nativeSlotRender);
assert.notEqual(editor.render, nativeEditorRender);
off(); assert.equal(editor.render, nativeEditorRender);
console.log('Bundled virtual modules, native class identity, transcript rendering and reload navigation: passed');
