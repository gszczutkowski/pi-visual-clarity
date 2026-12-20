import test from 'node:test';
import assert from 'node:assert/strict';
import manifest from '../package.json' with { type: 'json' };
import { UserMessageComponent, AssistantMessageComponent, CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container } from '@earendil-works/pi-tui';
import { harness, message, bus } from './helpers.mjs';

const [entry] = manifest.pi.extensions;
const { default: visualClarity } = await import(new URL(`../${entry}`, import.meta.url));
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup() {
  const h = harness(), events = bus(), handlers = new Map(), commands = new Map();
  let footer, widget, editor, leaf = 'left', branchChanges = new Set(), requests = 0;
  const branch = () => [
    { type: 'message', id: `${leaf}-prompt`, message: { role: 'user', content: leaf } },
    { type: 'message', id: `${leaf}-call`, message: message('Working', [{ type: 'toolCall', id: `${leaf}-tool`, name: 'subagent', arguments: { agent: 'worker', task: 'Identical label' } }]) },
    { type: 'message', id: `${leaf}-result`, message: { role: 'toolResult', toolName: 'subagent', toolCallId: `${leaf}-tool`, details: { asyncId: `${leaf}-run`, results: [] } } },
  ];
  const ctx = { ...h.ctx, cwd: process.cwd(), mode: 'tui', isProjectTrusted: () => false, isIdle: () => true,
    getContextUsage: () => undefined, sessionManager: { getSessionId: () => 'one-session', getLeafId: () => leaf, getBranch: branch },
    ui: { ...h.ctx.ui,
      setFooter(factory) { footer?.dispose?.(); footer = factory?.(h.tui, {}, { getGitBranch: () => 'master', onBranchChange(fn) { branchChanges.add(fn); return () => branchChanges.delete(fn); } }); },
      setWidget(_key, factory) { widget?.dispose?.(); widget = factory?.(h.tui); },
      getEditorComponent: () => editor, setEditorComponent: value => { editor = value; },
    } };
  const pi = { events, on(name, fn) { handlers.set(name, fn); }, registerCommand(name, value) { commands.set(name, value); },
    appendEntry() { throw Error('session write forbidden'); }, sendMessage() { throw Error('model input write forbidden'); }, sendUserMessage() { throw Error('model input write forbidden'); } };
  const server = events.on('subagents:rpc:v1:request', r => {
    requests++;
    const data = r.method === 'ping' ? { capabilities: { asyncStatusSnapshot: { version: 1 } }, events: { jobsChanged: 'subagent:jobs-changed' } }
      : { asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: ['left', 'right'].map(side => ({ id: `${side}-run`, kind: 'subagent', label: 'Identical label', children: [{ id: 'step:0', kind: 'step', agent: 'worker', label: `${side}-evidence`, state: 'complete' }] })) } };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  visualClarity(pi);
  return { ...h, ctx, handlers, commands, events, server, get footer() { return footer; }, get widget() { return widget; }, get requests() { return requests; },
    get branchChanges() { return branchChanges; }, replaceRuntime() { visualClarity(pi); }, branch(value) { leaf = value; h.chat.clear(); h.chat.addChild(new UserMessageComponent(value)); h.chat.addChild(new AssistantMessageComponent(message('Answer'))); } };
}
test('10 sibling branch switches + 10 simulated reload lifecycles: no row leaks, native teardown, fixed subscription count', async () => {
  const h = setup(); const native = h.chat.render;
  h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? 'left' : 'right'; h.branch(side);
    h.handlers.get('session_tree')({}, h.ctx); await flush();
    const panel = h.widget.render(100).join('\n');
    assert.match(panel, new RegExp(`${side}-evidence`)); assert.doesNotMatch(panel, new RegExp(`${side === 'left' ? 'right' : 'left'}-evidence`));
    assert.equal(h.events.listeners.size, 3); assert.equal(h.branchChanges.size, 1);
    h.handlers.get('session_shutdown')({ reason: 'reload' }, h.ctx);
    assert.equal(h.chat.render, native); assert.equal(h.events.listeners.size, 1); assert.equal(h.branchChanges.size, 0);
    h.replaceRuntime(); h.handlers.get('session_start')({ reason: 'reload' }, h.ctx); await flush();
  }
  await h.commands.get('clarity').handler('off', h.ctx);
  assert.equal(h.chat.render, native); assert.equal(h.events.listeners.size, 1);
  await h.commands.get('clarity').handler('on', h.ctx); await flush();
  h.handlers.get('session_shutdown')({}, h.ctx); h.server(); assert.equal(h.events.listeners.size, 0);
});
test('reload session_start mounts navigation only after Pi restores its native editor', async () => {
  const h = setup(), warnings = [];
  h.ctx.ui.notify = text => warnings.push(text);
  const editor = new CustomEditor(h.tui, { borderColor: x => x, selectList: {} }, { matches: () => false });
  editor.setText(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'));
  const slot = new Container(), originalSlotRender = slot.render, originalRender = editor.render;
  h.tui.children[4] = slot;
  for (let i = 0; i < 10; i++) {
    slot.clear(); slot.addChild(new Container());
    h.handlers.get('session_start')({ reason: 'reload' }, h.ctx); await flush();
    slot.render(80); assert.equal(editor.render, originalRender);
    slot.clear(); slot.addChild(editor);
    assert.match(slot.render(80)[0], /24 more/);
    assert.notEqual(editor.render, originalRender); assert.equal(slot.render, originalSlotRender);
    h.handlers.get('session_shutdown')({ reason: 'reload' }, h.ctx);
    assert.equal(editor.render, originalRender);
    h.replaceRuntime();
  }
  assert.deepEqual(warnings, []); h.server();
});
test('live tool updates carry launch labels and model requests into Async activity', async () => {
  const h = setup();
  const registered = new Map([['p', 'model'], ['gateway/team', 'org/model:high']]);
  h.ctx.modelRegistry = { find: (provider, id) => registered.get(provider) === id ? { id } : undefined };
  h.handlers.get('session_start')({}, h.ctx); await flush();
  for (const [asyncId, sessionName, model] of [
    ['live-run', 'Live implementation', 'p/model:high'],
    ['literal-run', 'Literal suffix', 'gateway/team/org/model:high'],
  ]) {
    h.handlers.get('tool_execution_update')({ toolName: 'subagent', toolCallId: 'left-tool', args: {
      agent: 'worker', sessionName, model, thinking: 'high',
    }, partialResult: { details: { asyncId, mode: 'single', results: [] } } });
  }
  const panel = h.widget.render(160).join('\n');
  assert.match(panel, /Live implementation · model:high · high/);
  assert.match(panel, /Literal suffix · org\/model:high · high/);
  assert.doesNotMatch(panel, /󰢻 live-run/);
  h.handlers.get('session_shutdown')({}, h.ctx); h.server();
});
test('final event has no args: keep branch call labels, replay missed receipts at settle, and preserve evidence on compaction', async () => {
  const h = setup(), entries = h.ctx.sessionManager.getBranch();
  h.ctx.sessionManager.getBranch = () => entries;
  h.ctx.sessionManager.getLeafId = () => entries.at(-1).id;
  h.handlers.get('session_start')({}, h.ctx); await flush();
  const addCall = id => entries.push({ id, parentId: entries.at(-1).id, type: 'message', message: message('', [{ type: 'toolCall', id, name: 'subagent', arguments: { agent: 'feature-coordinator', label: `Plan ${id}`, task: 'Private prompt' } }]) });
  addCall('first');
  h.handlers.get('tool_call')({ toolName: 'subagent', toolCallId: 'first' }, h.ctx);
  h.handlers.get('tool_execution_end')({ toolName: 'subagent', toolCallId: 'first', result: { details: { mode: 'single', asyncId: 'one', runId: 'one', results: [] } } });
  h.handlers.get('message_end')({ message: { role: 'custom', customType: 'subagent-notify', details: { runs: [{ runId: 'one', status: 'completed' }] } } });
  assert.match(h.widget.render(140).join('\n'), /󰒍 Plan first · wynik niedostępny/);
  addCall('second');
  entries.push({ id: 'result', parentId: 'second', type: 'message', message: { role: 'toolResult', toolName: 'subagent', toolCallId: 'second', details: { mode: 'single', asyncId: 'two', results: [] } } });
  h.handlers.get('agent_settled')({}, h.ctx);
  h.handlers.get('session_compact')({}, h.ctx); await flush();
  const panel = h.widget.render(140).join('\n');
  assert.match(panel, /Plan first/); assert.match(panel, /Plan second/); assert.doesNotMatch(panel, /Private prompt/);
  h.handlers.get('session_shutdown')({}, h.ctx); h.server();
});
test('footer account limits follow model selection and clarity off aborts outstanding fetches', async t => {
  const h = setup(); let calls = 0, pendingSignal;
  h.ctx.model = { provider: 'openai-codex', id: 'gpt-fixture' };
  h.ctx.modelRegistry = { isUsingOAuth: () => true, getApiKeyAndHeaders: async () => ({ ok: true, apiKey: 'fixture' }) };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    if (url.includes('chatgpt')) return { ok: true, json: async () => ({ rate_limit: { secondary_window: { used_percent: 34, limit_window_seconds: 604800, reset_at: Date.now() / 1000 + 7200 } } }) };
    pendingSignal = opts.signal;
    return new Promise((_resolve, reject) => opts.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  assert.match(h.footer.render(300).join('\n'), /Codex 7d0h .*66%/);
  h.handlers.get('agent_settled')({}, h.ctx); await flush(); assert.equal(calls, 1);
  h.ctx.model = { provider: 'anthropic', id: 'claude-fixture' };
  h.handlers.get('model_select')({}, h.ctx); await flush();
  const footer = h.footer.render(300).join('\n');
  assert.match(footer, /Claude unavailable/); assert.doesNotMatch(footer, /Codex/);
  await h.commands.get('clarity').handler('off', h.ctx); await flush();
  assert.equal(pendingSignal.aborted, true); assert.equal(h.footer, undefined); h.server();
});
test('idle/hidden observation for 5 seconds: zero periodic RPC reads and zero animation ticks', async () => {
  const h = setup(); h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
  await h.commands.get('clarity').handler('activity hide', h.ctx);
  const requests = h.requests;
  await new Promise(resolve => setTimeout(resolve, 5000));
  assert.equal(h.requests, requests);
  // Completed rows never allocate an animation timer; hidden view returns no lines.
  assert.deepEqual(h.widget.render(80), []);
  h.handlers.get('session_shutdown')({}, h.ctx); h.server();
});
