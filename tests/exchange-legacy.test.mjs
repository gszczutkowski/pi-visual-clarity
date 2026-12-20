import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { CustomMessageComponent, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';

// Model the v0.2.0 producer contract retained by a stale module after reload.
const legacy = { peer: 'worker', headline: 'Legacy exchange', text: 'Original message' };
const source = [
  `let exchange = ${JSON.stringify(legacy)}; export const set = value => { exchange = value; };`,
  ...['exchangeMessage', 'exchangeReply', 'exchangeTool'].map(name => `export const ${name} = () => typeof exchange === 'function' ? exchange('${name}') : exchange;`),
].join('\n');
const url = `data:text/javascript,${encodeURIComponent(source)}`;
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === './subagent-exchanges.mjs' && context.parentURL?.endsWith('/src/transcript/ui-bridge.mjs')) return { url, shortCircuit: true };
  return next(specifier, context);
} });
const { harness } = await import('./helpers.mjs');
const { set } = await import(url);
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

for (const [kind, recognizer] of [['message', 'exchangeMessage'], ['tool', 'exchangeTool'], ['reply', 'exchangeReply']]) {
  for (const fault of ['throw', 'resolve', 'reject']) test(`${kind}: recognizer ${fault} falls back in the same frame`, async t => {
    const h = harness(), warnings = [], rejections = [], calls = [];
    const observe = reason => rejections.push(reason);
    process.on('unhandledRejection', observe);
    t.after(() => { set(legacy); process.off('unhandledRejection', observe); });
    const processHandlers = () => ['unhandledRejection', 'uncaughtException', 'uncaughtExceptionMonitor'].map(name => process.listeners(name));
    const handlers = processHandlers();
    h.ctx.ui.notify = (...args) => warnings.push(args);
    const row = kind === 'message'
      ? new CustomMessageComponent({ role: 'custom', display: true, content: '', details: {} }, () => new Text('Native row', 0, 0))
      : kind === 'tool'
        ? new ToolExecutionComponent('subagent', 'call-id', { agent: 'worker' }, {}, undefined, h.tui, process.cwd())
        : new Text('Native row', 0, 0);
    row.render = () => ['Native row'];
    h.chat.addChild(row);
    const native = h.paint();
    const bridge = h.mount(), render = h.chat.render;
    t.after(() => bridge.dispose());
    set(name => {
      calls.push(name);
      if (fault === 'throw') throw Error('private recognizer fault');
      if (fault === 'resolve') return Promise.resolve(legacy);
      return Promise.reject(Error('private recognizer fault'));
    });
    for (let i = 0; i < 3; i++) {
      assert.equal(h.paint(), native);
      assert.equal(h.chat.render, render);
    }
    assert.match(native, /Native row/);
    assert.deepEqual(calls, Array(3).fill(recognizer));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(rejections, []);
    assert.deepEqual(processHandlers(), handlers);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0][0], /transcript: incompatible subagent exchange/);
    assert.doesNotMatch(warnings[0][0], /private/);
    set(legacy);
    assert.match(h.paint(), /Legacy exchange/);
  });
}

test('reply recognizer Promise keeps a warning row exactly native without stale copy decoration', async t => {
  const copies = [], warnings = [];
  const h = harness(text => { copies.push(text); return 'confirmed'; });
  h.ctx.ui.notify = (...args) => warnings.push(args);
  h.chat.addChild(new Text('\x1b[33mWarning: Native warning\x1b[0m', 0, 0));
  const native = h.chat.render(80);
  set(undefined);
  const bridge = h.mount(), render = h.chat.render;
  t.after(() => { set(legacy); bridge.dispose(); });
  const firstLine = h.paint().split('\n')[0];
  assert.match(firstLine, /╭─ Warning 󰆏/);
  const click = { type: 'click', button: 'left', x: visibleWidth(firstLine.split('󰆏')[0]), y: 0, width: 80, height: 3 };
  assert.equal(h.chat.handleMouse(click)?.handled, true);
  await Promise.resolve();
  assert.match(h.paint(), /╭─ Warning /);

  set(() => Promise.reject(Error('private warning context')));
  assert.deepEqual(h.chat.render(80), native);
  assert.equal(h.chat.render, render);
  assert.doesNotMatch(h.paint(), /╭─ Warning|󰆏|/);
  assert.equal(h.chat.handleMouse({ ...click, height: native.length }), undefined);
  assert.deepEqual(copies, ['Native warning']);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(warnings, [['pi-visual-clarity: transcript: incompatible subagent exchange fields; native row or validated text retained.', 'warning']]);

  set(undefined);
  assert.match(h.paint(), /╭─ Warning 󰆏/);
});

test('missing or malformed display body retains the native row; malformed copy source is never substituted', async t => {
  t.after(() => set(legacy));
  let copies = 0;
  const h = harness(() => { copies++; return 'confirmed'; }), warnings = [];
  h.ctx.ui.notify = (...args) => warnings.push(args);
  h.chat.addChild(new Text('Native row', 0, 0));
  const bridge = h.mount(), render = h.chat.render;
  t.after(() => bridge.dispose());
  h.expand(true);
  for (const drift of [
    { peer: 'worker', headline: 'No display source' },
    { ...legacy, body: { private: 'do not disclose' } },
    { ...legacy, resultText: ['do not disclose'] },
    { ...legacy, headline: {} },
  ]) {
    set(drift);
    assert.match(h.paint(), /Native row/);
    assert.equal(h.chat.render, render, 'only the incompatible row loses its decoration');
  }
  set({ ...legacy, body: 'Validated body', text: { private: 'do not disclose' } });
  for (let i = 0; i < 3; i++) {
    assert.match(h.paint(), /Validated body/);
    assert.doesNotMatch(h.paint(), /󰆏|do not disclose/);
  }
  assert.equal(copies, 0);
  assert.deepEqual(warnings, []);
  await Promise.resolve();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /transcript: incompatible subagent exchange/);
  assert.doesNotMatch(warnings[0][0], /private|do not disclose/);
});
