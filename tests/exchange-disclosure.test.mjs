import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CustomMessageComponent, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { harness } from './helpers.mjs';
const { CustomEntryComponent } = await import(pathToFileURL(join(process.env.PI_TEST_HOST, 'dist/modes/interactive/components/custom-entry.js')).href);

for (const kind of ['outbound', 'reply', 'request', 'result', 'ping', 'control', 'completion']) {
  test(`${kind}: one click reveals the full exchange without a nested title; Ctrl+O resets it`, async () => {
    let copied;
    const h = harness(async text => { copied = text; return 'confirmed'; });
    const text = 'First paragraph\n\n<!-- migration marker -->\n\nLast paragraph';
    const messages = {
      request: { customType: 'subagent_supervisor_request', content: `Run: other-run\n\n${text}\n\nReply with: a decision`, details: { agent: 'coordinator', requestBody: text } },
      result: { customType: 'subagent_result', details: { name: 'coordinator' } },
      ping: { customType: 'subagent_ping', details: { name: 'coordinator', message: text } },
      control: { customType: 'subagent_control_notice', details: { event: { agent: 'coordinator', type: 'needs_attention' } } },
      completion: { customType: 'subagent-notify', details: { runs: [{ agent: 'coordinator', status: 'completed' }] } },
    };
    const renderer = (_source, { expanded }) => new Text(`[subagent] native title${expanded ? `\n${text}` : ' (ctrl+o to expand)'}`, 0, 0);
    let row;
    if (kind === 'outbound') {
      row = new ToolExecutionComponent('subagent', 'call-id', { agent: 'coordinator', task: text }, {}, {
        renderCall: () => new Text('native title', 0, 0),
        renderResult: (_result, { expanded }) => new Text(expanded ? 'Full result tail' : 'ctrl+o to expand', 0, 0),
      }, h.tui, process.cwd());
      row.updateResult({ content: [{ type: 'text', text: 'First result line\n\nFull result tail' }], isError: true });
    } else if (kind === 'reply') {
      row = new CustomEntryComponent({ customType: 'subagent_supervisor_reply', data: {
        agent: 'coordinator', requestId: 'request-id', runId: 'run-id', childIndex: 0, childTarget: 'child-target', message: text,
      } }, renderer);
    } else {
      row = new CustomMessageComponent({ role: 'custom', display: true, content: text, ...messages[kind] }, renderer);
    }
    h.chat.addChild(row);
    const native = row.render(80).join('\n');
    const bridge = h.mount();
    const clickHeading = () => {
      const lines = h.chat.render(80);
      const y = lines.findIndex(line => /[▸▾]/.test(line));
      h.chat.handleMouse({ type: 'click', button: 'left', x: 4, y, width: 80, height: lines.length });
    };
    assert.doesNotMatch(h.paint(), /First paragraph/);
    clickHeading();
    for (const width of [80, 45, 120]) {
      const output = h.paint(width);
      assert.match(output, /First paragraph/);
      assert.match(output, /<!-- migration marker -->/);
      assert.match(output, /Last paragraph/);
      assert.doesNotMatch(output, /\[subagent\]|ctrl\+o|native title/);
      assert.equal(output.match(/▾/g)?.length, 1);
      if (kind === 'outbound') {
        assert.match(output, /\[failed\]/);
        assert.match(output, /First result line/);
        assert.match(output, /Full result tail/);
        assert.equal(row.expanded, false);
      }
      if (kind === 'request') {
        assert.match(output, /Run: other-run/);
        assert.match(output, /Reply with: a decision/);
      }
      if (kind === 'reply') for (const line of ['Request: request-id', 'Run: run-id', 'Child index: 0', 'Child target: child-target'])
        assert.ok(output.includes(line));
    }
    clickHeading();
    assert.doesNotMatch(h.paint(), /First paragraph/);
    h.expand(true);
    assert.match(h.paint(), /Last paragraph/);
    h.expand(false);
    assert.doesNotMatch(h.paint(), /First paragraph/);
    const lines = h.paint().split('\n');
    const y = lines.findIndex(line => line.includes('󰆏'));
    h.chat.handleMouse({ type: 'click', button: 'left', x: lines[y].indexOf('󰆏'), y, width: 80, height: lines.length });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(copied, text);
    assert.equal(row.render(80).join('\n'), native);
    bridge.dispose();
    assert.equal(h.chat.render(80).join('\n'), native);
  });
}

test('a reply with invalid routing retains the native renderer', () => {
  const h = harness();
  const row = new CustomEntryComponent({ customType: 'subagent_supervisor_reply', data: {
    agent: 'coordinator', requestId: 'request-id', runId: 'run-id', childIndex: 0.5, message: 'Keep going',
  } }, () => new Text('Native reply fallback', 0, 0));
  h.chat.addChild(row);
  const native = h.paint();
  assert.match(native, /Native reply fallback/);
  const bridge = h.mount();
  assert.equal(h.paint(), native);
  bridge.dispose();
});
