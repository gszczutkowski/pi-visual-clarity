import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { CustomMessageComponent, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';

// Model the v0.2.0 producer contract retained by a stale module after reload.
const legacy = { peer: 'worker', headline: 'Legacy exchange', text: 'Original message' };
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === './subagent-exchanges.mjs' && context.parentURL?.endsWith('/src/transcript/ui-bridge.mjs')) {
    const source = ['exchangeMessage', 'exchangeReply', 'exchangeTool']
      .map(name => `export const ${name} = () => (${JSON.stringify(legacy)});`).join('\n');
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  }
  return next(specifier, context);
} });
const { harness } = await import('./helpers.mjs');
hooks.deregister();

for (const kind of ['message', 'tool', 'reply']) {
  test(`${kind}: a legacy exchange without body renders and copies its original text`, async () => {
    let copied;
    const h = harness(async text => { copied = text; return 'confirmed'; });
    const row = kind === 'message'
      ? new CustomMessageComponent({ role: 'custom', display: true, content: legacy.text, details: {} }, () => new Text('Native message', 0, 0))
      : kind === 'tool'
        ? new ToolExecutionComponent('subagent', 'call-id', { agent: 'worker', task: legacy.text }, {}, undefined, h.tui, process.cwd())
        : new Text('Native reply', 0, 0);
    h.chat.addChild(row);
    const bridge = h.mount();
    assert.match(h.paint(), /Legacy exchange/);
    h.expand(true);
    assert.match(h.paint(), /Original message/);
    const lines = h.paint().split('\n');
    const y = lines.findIndex(line => line.includes('󰆏'));
    h.chat.handleMouse({ type: 'click', button: 'left', x: lines[y].indexOf('󰆏'), y, width: 80, height: lines.length });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(copied, legacy.text);
    bridge.dispose();
  });
}
