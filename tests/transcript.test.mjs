import test from 'node:test';
import assert from 'node:assert/strict';
import { Text } from '@earendil-works/pi-tui';
import { UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent, CustomMessageComponent, getMarkdownTheme } from '@earendil-works/pi-coding-agent';
import { conversation } from '../src/transcript/conversation.mjs';
import { harness, message } from './helpers.mjs';
const call = id => ({ type: 'toolCall', id, name: 'read', arguments: { path: id } });
function tool(h, id) { return new ToolExecutionComponent('read', id, { path: id }, {}, undefined, h.tui, process.cwd()); }

test('prompt frame removes only the native user background and restores native rendering', () => {
  const h = harness(), row = new UserMessageComponent('Prompt **bold**\n\nSecond paragraph');
  const markdown = row.children[0];
  const background = '\x1b[48;2;50;50;50m';
  markdown.defaultTextStyle = { ...markdown.defaultTextStyle, bgColor: text => `${background}${text}\x1b[49m` };
  markdown.invalidate();
  const style = markdown.defaultTextStyle;
  h.chat.addChild(row);
  const native = row.render(80).join('\n');
  assert.ok(native.includes(background));
  const bridge = h.mount();
  for (const width of [80, 45, 120, 80]) {
    const output = h.chat.render(width).join('\n');
    assert.ok(!output.includes(background));
    assert.match(output, /User prompt/);
    assert.match(output, /bold/);
    assert.match(output, /Second paragraph/);
    assert.equal(markdown.defaultTextStyle, style);
    assert.ok(row.render(width).join('\n').includes(background));
  }
  bridge.dispose();
  assert.equal(row.render(80).join('\n'), native);
});
test('paired live/replay: intermediate answer migrates once; saved heading and native notice stay in order', () => {
  const h = harness();
  h.chat.addChild(new UserMessageComponent('Prompt'));
  const update = new AssistantMessageComponent(message('Checking formatter output'));
  h.chat.addChild(update); const bridge = h.mount();
  assert.match(h.paint(), /Agent answer/);
  update.updateContent(message('Checking formatter output', [call('one'), call('two')]));
  h.chat.addChild(tool(h, 'one')); h.chat.addChild(tool(h, 'two'));
  h.chat.addChild(new Text('Native notice', 0, 0));
  h.chat.addChild(new AssistantMessageComponent(message('Final only')));
  const live = h.paint();
  assert.equal(live.match(/Checking formatter output/g)?.length, 1);
  assert.equal(live.match(/Agent answer/g)?.length, 1);
  assert.ok(live.indexOf('Checking formatter output') < live.indexOf('Native notice'));
  bridge.dispose();
  const restored = harness();
  restored.chat.addChild(new UserMessageComponent('Prompt'));
  restored.chat.addChild(new AssistantMessageComponent(JSON.parse(JSON.stringify(update.lastMessage))));
  restored.chat.addChild(tool(restored, 'one')); restored.chat.addChild(tool(restored, 'two'));
  restored.chat.addChild(new Text('Native notice', 0, 0));
  restored.chat.addChild(new AssistantMessageComponent(JSON.parse(JSON.stringify(message('Final only')))));
  const replay = restored.mount(); assert.equal(restored.paint(), live); replay.dispose();
});
test('fallback headings reset per contiguous frame; no fabricated Thinking label', () => {
  const records = [
    { kind: 'tool', id: 'a' }, { kind: 'exchange', id: 'e' }, { kind: 'tool', id: 'b' },
    { kind: 'notice', id: 'n' }, { kind: 'tool', id: 'c' }, { kind: 'exchange', id: 'f' }, { kind: 'tool', id: 'd' },
  ];
  const groups = conversation(records).filter(x => x.kind === 'activity');
  for (const group of groups) assert.deepEqual(group.items.filter(x => x.kind === 'progress').map(x => x.text), ['Agent research', 'AI tools']);
  assert.doesNotMatch(JSON.stringify(groups), /Thinking/);
});
test('native multiline tool output retains internal blank lines; Ctrl+O resets individual disclosure after resize', () => {
  const h = harness(); h.chat.addChild(new AssistantMessageComponent(message('Wrapped '.repeat(12), [call('one')])));
  const card = tool(h, 'one'); card.updateResult({ content: [{ type: 'text', text: 'first\n\nthird' }], isError: true }); h.chat.addChild(card);
  const bridge = h.mount(); let lines = h.chat.render(80);
  assert.equal(h.paint().match(/▸/g)?.length, 1);
  const y = lines.findIndex(x => x.includes('Wrapped'));
  h.chat.handleMouse({ type: 'click', button: 'left', x: 4, y, width: 80, height: lines.length });
  assert.match(h.paint(), /first/);
  h.expand(true); assert.match(h.paint(45), /third/);
  h.expand(false); assert.doesNotMatch(h.paint(80), /first/);
  bridge.dispose();
});
test('full-source icon copy after reflow, no success icon on failed or unconfirmed writes', async () => {
  for (const status of ['failed', 'unconfirmed', 'confirmed']) {
    let source;
    const h = harness(async x => { source = x; return status; });
    const text = '# Title\n\n    code\n\n' + 'Long '.repeat(100);
    h.chat.addChild(new UserMessageComponent(text)); const bridge = h.mount();
    h.paint(120); const lines = h.chat.render(45); const header = lines[0];
    const { visibleWidth, stripTerminalSequences } = await import('@earendil-works/pi-tui');
    const x = visibleWidth(stripTerminalSequences(header).split('󰆏')[0]);
    h.chat.handleMouse({ type: 'click', button: 'left', x, y: 0, width: 45, height: lines.length });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(source, text); assert.equal(h.paint(45).includes(''), status === 'confirmed');
    bridge.dispose();
  }
});
test('recognized exchange remains inset, foreign messages remain native, no historical wake inference', () => {
  const h = harness();
  h.chat.addChild(new UserMessageComponent('Prompt'));
  const incoming = { role: 'custom', customType: 'subagent_result', display: true, content: 'Full received\n\nmessage', details: { name: 'Worker' } };
  h.chat.addChild(new CustomMessageComponent(incoming, undefined, getMarkdownTheme()));
  const bridge = h.mount(); assert.match(h.paint(), /I have received message from Worker/);
  h.chat.addChild(new Text('Foreign payload', 0, 0)); assert.match(h.paint(), /Foreign payload/); bridge.dispose();
});
test('saved process error binds live open tail while historical content is viewed: A → error → B', () => {
  const h = harness();
  h.chat.addChild(new UserMessageComponent('Historical prompt'));
  h.chat.addChild(new AssistantMessageComponent(message('Historical answer')));
  h.chat.addChild(new UserMessageComponent('Current prompt'));
  h.chat.addChild(new AssistantMessageComponent(message('Comment A', [call('one')])));
  const bridge = h.mount(); bridge.setBusy(true);
  h.paint(); // Painting/scrolling does not establish capture ownership.
  bridge.savedError({ text: 'EPERM detail', path: 'actual.log', stack: 'stack\n\ninner' });
  h.chat.addChild(new AssistantMessageComponent(message('Comment B', [call('two')])));
  h.chat.addChild(tool(h, 'two'));
  const output = h.paint();
  assert.ok(output.indexOf('Comment A') < output.indexOf('Pi error'));
  assert.ok(output.indexOf('Pi error') < output.indexOf('Comment B'));
  assert.equal(output.match(/Pi error/g)?.length, 1);
  bridge.setBusy(false); bridge.savedError({ text: 'idle error', path: 'actual.log' });
  assert.doesNotMatch(h.paint(), /idle error/); bridge.dispose();
});
