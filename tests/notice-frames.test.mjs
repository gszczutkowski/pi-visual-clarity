import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AssistantMessageComponent, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { harness, message } from './helpers.mjs';
const { ThemedText } = await import(pathToFileURL(join(process.env.PI_TEST_HOST, 'dist/modes/interactive/components/themed-text.js')).href);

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
