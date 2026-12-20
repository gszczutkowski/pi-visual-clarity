import test from 'node:test';
import assert from 'node:assert/strict';
import { Container, Text, stripTerminalSequences } from '@earendil-works/pi-tui';
import { VERSION, UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { locateTranscript, mountTranscript } from '../src/transcript/ui-bridge.mjs';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { snapshotRows } from '../src/async-activity/subagents-adapter.mjs';
import { copySource } from '../src/transcript/clipboard.mjs';
import { message, harness } from './helpers.mjs';

test('installed native prototype: prompt → tool → streaming answer, notice, resize, source copy and teardown', async () => {
  assert.ok(['1.8.0', '1.10.0'].includes(VERSION));
  let copied;
  const h = harness(async text => { copied = text; return 'confirmed'; });
  const prompt = 'Full **prompt**\n\n    indented\n' + 'word '.repeat(60);
  h.chat.addChild(new Text('Resumed session', 0, 0));
  h.chat.addChild(new UserMessageComponent(prompt));
  const work = new AssistantMessageComponent(message('Checking output', [{ type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'example' } }]));
  h.chat.addChild(work);
  const tool = new ToolExecutionComponent('read', 'tool-1', { path: 'example' }, {}, undefined, h.tui, process.cwd());
  tool.updateResult({ content: [{ type: 'text', text: 'line 1\n\nline 3' }], isError: false });
  h.chat.addChild(tool);
  const answer = new AssistantMessageComponent(message('Partial'));
  h.chat.addChild(answer);
  const nativeRender = h.chat.render, nativeMouse = h.chat.handleMouse, originalChildren = [...h.chat.children];
  const bridge = h.mount(); assert.ok(bridge);
  for (const width of [80, 120, 45, 80]) {
    const output = h.paint(width);
    assert.equal(output.match(/User prompt/g)?.length, 1);
    assert.equal(output.match(/Checking output/g)?.length, 1);
    assert.equal(output.match(/Agent answer/g)?.length, 1);
    assert.equal(output.match(/Resumed session/g)?.length, 1);
  }
  answer.updateContent(message('Full **answer**\n\n    exact indentation\n'), true);
  h.paint(43); await bridge.copyLatest('answer');
  assert.equal(copied, 'Full **answer**\n\n    exact indentation\n');
  await bridge.copyLatest('prompt'); assert.equal(copied, prompt);
  h.expand(true); assert.match(h.paint(), /line 3/);
  assert.deepEqual(h.chat.children, originalChildren);
  bridge.dispose(); assert.equal(h.chat.render, nativeRender); assert.equal(h.chat.handleMouse, nativeMouse);
  assert.doesNotMatch(h.paint(), /User prompt|Agent answer|Agent activity/);
});

test('two sibling branches, identical agent labels: native ID admission only', () => {
  const snapshot = { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: ['left-run', 'right-run'].map(id => ({ id, kind: 'subagent', label: 'same label', state: 'running', children: [{ id: 'step:0', kind: 'step', agent: 'worker', state: 'running' }] })) };
  const store = new BranchRuns();
  const old = store.reset({ sessionId: 'session', leaf: 'left-leaf' }, ['left-run']);
  store.merge(snapshotRows(snapshot, store.anchors).rows);
  assert.deepEqual([...store.runs.keys()], ['left-run']);
  store.reset({ sessionId: 'session', leaf: 'right-leaf' }, ['right-run']);
  assert.equal(store.merge([{ id: 'left-run' }], old), false);
  store.merge(snapshotRows(snapshot, store.anchors).rows);
  assert.deepEqual([...store.runs.keys()], ['right-run']);
});

test('clipboard feedback: read-back confirmation, OSC fallback unconfirmed, failure not success', async () => {
  assert.equal(await copySource('source', { async setText() {}, async getText() { return 'source'; } }, async () => {}), 'confirmed');
  assert.equal(await copySource('source', null, async () => {}), 'unconfirmed');
  assert.equal(await copySource('source', null, async () => { throw Error('unavailable'); }), 'failed');
});

test('supported versions require the verified transcript shape in both input modes', () => {
  for (const version of ['1.8.0', '1.10.0']) {
    for (const mode of ['regular', 'fullscreen']) {
      const h = harness(); h.tui.mode = mode;
      assert.equal(locateTranscript(h.tui, version), h.chat);
      assert.ok(mountTranscript(h.tui, h.ctx, { version }));
      h.tui.children[0].addChild(new Container());
      assert.equal(locateTranscript(h.tui, version), undefined);
    }
    assert.equal(locateTranscript({ children: [] }, version), undefined);
  }
});

for (const { name, version = VERSION, change = () => {}, reason } of [
  { name: 'unsupported version', version: '2.0.0', reason: 'unsupported version; supported: 1.8.0, 1.10.0' },
  { name: 'missing root children', change: h => { delete h.tui.children; }, reason: 'document missing at root child 0' },
  { name: 'missing document', change: h => { h.tui.children = []; }, reason: 'document missing at root child 0' },
  { name: 'wrong document type', change: h => { h.tui.children[0] = new Text('private content', 0, 0); }, reason: 'expected native Container at root child 0; found Text (constructor mismatch)' },
  { name: 'same-named foreign constructor', change: h => { h.tui.children[0] = new (class Container {})(); }, reason: 'expected native Container at root child 0; found Container (constructor mismatch)' },
  { name: 'missing document children array', change: h => { delete h.tui.children[0].children; }, reason: 'expected document children array' },
  { name: 'too few document children', change: h => { h.tui.children[0].children.pop(); }, reason: 'expected 3 document containers; found 2' },
  { name: 'too many document children', change: h => { h.tui.children[0].addChild(new Container()); }, reason: 'expected 3 document containers; found 4' },
  { name: 'wrong document child type', change: h => { h.tui.children[0].children[1] = new Text('private content', 0, 0); }, reason: 'expected native Container at document child 1; found Text (constructor mismatch)' },
  { name: 'missing document child', change: h => { delete h.tui.children[0].children[2]; }, reason: 'expected native Container at document child 2; found undefined (constructor mismatch)' },
]) {
  test(`transcript guard reports ${name} without changing native rendering`, () => {
    const h = harness(), warnings = [];
    const render = h.chat.render, mouse = h.chat.handleMouse;
    h.ctx.ui.notify = (...args) => warnings.push(args);
    change(h);
    assert.equal(locateTranscript(h.tui, version), undefined);
    assert.equal(mountTranscript(h.tui, h.ctx, { version }), undefined);
    assert.deepEqual(warnings, [[`pi-visual-clarity: transcript disabled: Pi ${version}; ${reason}. Native view retained.`, 'warning']]);
    assert.equal(h.chat.render, render);
    assert.equal(h.chat.handleMouse, mouse);
  });
}

test('valid transcript produces no compatibility warning', () => {
  const h = harness(), warnings = [];
  h.ctx.ui.notify = (...args) => warnings.push(args);
  const bridge = h.mount();
  assert.ok(bridge);
  assert.deepEqual(warnings, []);
  bridge.dispose();
});
