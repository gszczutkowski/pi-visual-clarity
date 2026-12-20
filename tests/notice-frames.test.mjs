import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AssistantMessageComponent, ToolExecutionComponent, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth, stripTerminalSequences } from '@earendil-works/pi-tui';
import { harness, message } from './helpers.mjs';
const { ThemedText } = await import(pathToFileURL(join(process.env.PI_TEST_HOST, 'dist/modes/interactive/components/themed-text.js')).href);

async function clickCopy(h, title, width = 45) {
  const lines = h.chat.render(width).map(stripTerminalSequences);
  const y = lines.findIndex(line => line.includes(`─ ${title} `));
  const x = visibleWidth(lines[y].split('󰆏')[0]);
  const result = h.chat.handleMouse({ type: 'click', button: 'left', x, y, width, height: lines.length });
  assert.equal(result?.handled, true);
  await new Promise(resolve => setImmediate(resolve));
}

for (const [title, color] of [['Error', '220;72;72'], ['Warning', '184;134;11']]) {
  test(`${title} notice has a colored frame, full text and native teardown`, () => {
    const h = harness();
    const body = 'Request failed. ' + 'Long detail '.repeat(30) + '\n\nRequest ID: example-id';
    const row = new ThemedText(() => `\x1b[31m${title}: ${body}\x1b[0m`, 1, 0);
    h.chat.addChild(row);
    const native = h.paint();
    const bridge = h.mount();
    for (const width of [80, 35, 120]) {
      const output = h.paint(width);
      assert.match(output, new RegExp(`╭─ ${title} `));
      assert.match(output, /Request failed/);
      assert.match(output, /Request ID: example-id/);
      assert.doesNotMatch(output, new RegExp(`${title}:`));
      assert.ok(h.chat.render(width)[0].includes(`\x1b[38;2;${color}m`));
      for (const line of h.chat.render(width)) assert.ok(visibleWidth(line) <= width);
    }
    row.invalidate();
    assert.match(h.paint(), /Request ID: example-id/);
    bridge.dispose();
    assert.equal(h.paint(), native);
  });
}

for (const title of ['Error', 'Warning']) {
  for (const status of ['confirmed', 'unconfirmed', 'failed']) {
    test(`${title} copies the full refreshed message after reflow (${status})`, async () => {
      let copied;
      const h = harness(async text => { copied = text; return status; });
      let body = 'Long detail '.repeat(30) + '\n\nRequest ID: example-id';
      const row = new ThemedText(() => `\x1b[31m${title}: ${body}\x1b[0m`, 1, 0);
      h.chat.addChild(row);
      const bridge = h.mount();
      h.paint(120);
      await clickCopy(h, title);
      assert.equal(copied, body);
      assert.equal(h.paint(45).includes(''), status === 'confirmed');
      body = 'Updated message\n\nUpdated detail';
      row.invalidate();
      assert.doesNotMatch(h.paint(45), //);
      await clickCopy(h, title);
      assert.equal(copied, body);
      bridge.dispose();
      assert.doesNotMatch(h.paint(), /󰆏|/);
    });
  }
}

test('provider error copies the whole diagnostic, not the partial response', async () => {
  let copied;
  const h = harness(async text => { copied = text; return 'confirmed'; });
  const body = 'Provider failed\n\n' + 'Long detail '.repeat(30);
  h.chat.addChild(new AssistantMessageComponent({ ...message('Partial answer'), stopReason: 'error', errorMessage: body }));
  const bridge = h.mount();
  h.paint(120);
  await clickCopy(h, 'Error');
  assert.equal(copied, body);
  assert.match(h.paint(45), /─ Error /);
  bridge.dispose();
});

test('collapsed process error copies message, log path and hidden stack', async () => {
  let copied;
  const h = harness(async text => { copied = text; return 'confirmed'; });
  h.chat.addChild(new AssistantMessageComponent(message('Working', [{ type: 'toolCall', id: 'tool-id', name: 'read', arguments: {} }])));
  const bridge = h.mount();
  bridge.setBusy(true);
  bridge.savedError({ text: 'Process failed', path: 'example.log', stack: 'Error: Process failed\n\n    at example' });
  assert.doesNotMatch(h.paint(), /at example/);
  await clickCopy(h, ' Pi error');
  assert.equal(copied, 'Process failed\nLogged to example.log\nError: Process failed\n\n    at example');
  assert.match(h.paint(45), /Pi error /);
  assert.doesNotMatch(h.paint(45), /at example/);
  bridge.dispose();
});

test('a live notice uses the refreshed native text and severity', () => {
  const h = harness();
  let notice = 'Warning: Initial message';
  const row = new ThemedText(() => notice, 1, 0);
  h.chat.addChild(row);
  const bridge = h.mount();
  assert.match(h.paint(), /╭─ Warning /);
  notice = 'Error: Updated message';
  row.invalidate();
  const output = h.paint();
  assert.match(output, /╭─ Error /);
  assert.match(output, /Updated message/);
  assert.doesNotMatch(output, /Warning|Initial message/);
  bridge.dispose();
  assert.match(h.paint(), /Error: Updated message/);
});

test('provider error frames only the error, preserving partial response and replay', () => {
  const raw = { ...message('Partial answer'), stopReason: 'error', errorMessage: 'Codex error: Retry your request. Request ID: example-id' };
  for (const saved of [raw, JSON.parse(JSON.stringify(raw))]) {
    const h = harness();
    const row = new AssistantMessageComponent(saved);
    h.chat.addChild(row);
    const native = h.paint();
    const bridge = h.mount();
    const output = h.paint();
    assert.match(output, /╭─ Error /);
    assert.match(output, /Codex error: Retry your request/);
    assert.match(output, /Request ID: example-id/);
    assert.equal(output.match(/Partial answer/g)?.length, 1);
    assert.ok(output.indexOf('Partial answer') < output.indexOf('╭─ Error'));
    assert.doesNotMatch(output, /Agent answer/);
    bridge.dispose();
    assert.equal(h.paint(), native);
  }
});

test('provider errors with a tool call show one complete card even with tools collapsed, live and on replay', () => {
  const failure = {
    ...message('Partial answer', [{ type: 'toolCall', id: 'tool-id', name: 'read', arguments: {} }]),
    stopReason: 'error', errorMessage: 'Provider failed\n' + 'Long detail\n'.repeat(20) + 'Final diagnostic line',
  };
  for (const live of [true, false]) {
    const h = harness();
    const row = new AssistantMessageComponent(live ? message('Before log', failure.content.slice(1)) : structuredClone(failure));
    h.chat.addChild(row);
    const tool = new ToolExecutionComponent('read', 'tool-id', {}, {}, undefined, h.tui, process.cwd());
    h.chat.addChild(tool);
    const bridge = h.mount();
    if (live) {
      row.updateContent(row.lastMessage, true);
      bridge.setBusy(true);
      bridge.savedError({ text: 'First local error', path: 'example.log' });
      const content = [{ type: 'text', text: 'Before log\n\nPartial answer' }, ...failure.content.slice(1)];
      row.updateContent({ ...row.lastMessage, content }, true);
      bridge.savedError({ text: 'Second local error', path: 'example.log' });
      assert.match(h.paint(), /Before log[^]*First local error[^]*Partial answer[^]*Second local error/);
      assert.doesNotMatch(h.paint(), /╭─ Error /);
      row.updateContent({ ...failure, content }, false);
    }
    tool.updateResult({ content: [{ type: 'text', text: failure.errorMessage }], isError: true });
    const output = h.paint();
    assert.equal(output.match(/╭─ Error /g)?.length, 1);
    if (live) assert.match(output, /Before log[^]*First local error[^]*Partial answer[^]*Second local error[^]*╭─ Error /);
    assert.match(output, /Partial answer[^]*╭─ Error [^]*Final diagnostic line/);
    assert.equal(output.match(/Final diagnostic line/g)?.length, 1);
    assert.equal(tool.expanded, false);
    bridge.dispose();
  }
});

test('a started tool keeps its own diagnostic anchor', () => {
  const h = harness();
  const call = { type: 'toolCall', id: 'tool-id', name: 'read', arguments: {} };
  const row = new AssistantMessageComponent();
  row.updateContent(message('Before log', [call]), true);
  h.chat.addChild(row);
  const tool = new ToolExecutionComponent('read', call.id, {}, {}, undefined, h.tui, process.cwd());
  tool.markExecutionStarted();
  h.chat.addChild(tool);
  const bridge = h.mount();
  bridge.setBusy(true);
  bridge.savedError({ text: 'Tool log', path: 'example.log' });
  row.updateContent(message('Before log\n\nAfter log', [call]), false);
  tool.updateResult({ content: [{ type: 'text', text: 'Tool output' }] });
  h.expand(true);
  assert.match(h.paint(), /Before log[^]*After log[^]*Tool output[^]*Tool log/);
  bridge.dispose();
});

test('ordinary notices and quoted Error/Warning in prompts or answers stay unchanged', () => {
  const h = harness();
  h.chat.addChild(new Text('Ordinary notice', 0, 0));
  h.chat.addChild(new UserMessageComponent('Warning: quoted warning'));
  h.chat.addChild(new AssistantMessageComponent(message('Error: quoted error')));
  const bridge = h.mount();
  const output = h.paint();
  assert.match(output, /Ordinary notice/);
  assert.match(output, /Warning: quoted warning/);
  assert.match(output, /Error: quoted error/);
  assert.doesNotMatch(output, /╭─ (Error|Warning) /);
  bridge.dispose();
});
