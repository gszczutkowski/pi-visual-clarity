import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import manifest from '../package.json' with { type: 'json' };
import { UserMessageComponent, AssistantMessageComponent, CustomEditor } from '@earendil-works/pi-coding-agent';
import { Container } from '@earendil-works/pi-tui';
import { harness, message, bus } from './helpers.mjs';
import { PiAdapter } from '../src/pi-adapter.mjs';
import { AsyncView } from '../src/async-activity/async-view.mjs';

const [entry] = manifest.pi.extensions;
const { default: visualClarity } = await import(new URL(`../${entry}`, import.meta.url));
const flush = () => new Promise(resolve => setImmediate(resolve));
async function independentExtension(load) {
  const entryUrl = new URL(`../${entry}`, import.meta.url);
  entryUrl.search = `?lifecycle=${load}`;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (!specifier.startsWith('.') || !context.parentURL?.endsWith(entryUrl.search)) return result;
    return { ...result, url: new URL(entryUrl.search, result.url).href };
  } });
  try { return (await import(entryUrl)).default; }
  finally { hooks.deregister(); }
}
function setup(register = visualClarity) {
  const h = harness(), events = bus(), handlers = new Map(), commands = new Map();
  let footer, widget, editor, leaf = 'left', branchChanges = new Set(), requests = 0;
  const footerProvider = { getGitBranch: () => 'master', onBranchChange(fn) { branchChanges.add(fn); return () => branchChanges.delete(fn); } };
  const slot = new Container();
  slot.addChild(new CustomEditor(h.tui, { borderColor: x => x, selectList: {} }, { matches: () => false }));
  h.tui.children[4] = slot;
  const branch = () => [
    { type: 'message', id: `${leaf}-prompt`, parentId: null, message: { role: 'user', content: leaf } },
    { type: 'message', id: `${leaf}-call`, parentId: `${leaf}-prompt`, message: message('Working', [{ type: 'toolCall', id: `${leaf}-tool`, name: 'subagent', arguments: { agent: 'worker', task: 'Identical label' } }]) },
    { type: 'message', id: `${leaf}-result`, parentId: `${leaf}-call`, message: { role: 'toolResult', toolName: 'subagent', toolCallId: `${leaf}-tool`, details: { asyncId: `${leaf}-run`, results: [] } } },
  ];
  const ctx = { ...h.ctx, cwd: process.cwd(), mode: 'tui', isProjectTrusted: () => false, isIdle: () => true,
    getContextUsage: () => undefined, sessionManager: { getSessionId: () => 'one-session', getLeafId: () => `${leaf}-result`, getBranch: branch },
    ui: { ...h.ctx.ui,
      setFooter(factory) { footer?.dispose?.(); footer = factory?.(h.tui, {}, footerProvider); },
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
  register(pi);
  return { ...h, ctx, handlers, commands, events, server, footerProvider, get footer() { return footer; }, get widget() { return widget; }, get requests() { return requests; },
    get branchChanges() { return branchChanges; }, replaceRuntime(next = visualClarity) { next(pi); }, branch(value) { leaf = value; h.chat.clear(); h.chat.addChild(new UserMessageComponent(value)); h.chat.addChild(new AssistantMessageComponent(message('Answer'))); } };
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
test('async model lookups cannot shorten labels or disable the activity widget', async t => {
  const h = setup(), warnings = [];
  const model = 'gateway/team/org/model:high';
  h.ctx.ui.notify = (...args) => warnings.push(args);
  let lookup;
  h.ctx.modelRegistry = { find: (provider, id) => provider === 'gateway/team/org' ? lookup(id) : { id } };
  // Fail the longest prefix. Even an alternate matching prefix cannot resolve the ambiguous label.
  lookup = async () => undefined;
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  for (const [asyncId, label] of [['async-no-match', 'No match'], ['async-rejected', 'Rejected lookup'], ['async-base-rejected', 'Rejected base lookup']]) {
    h.handlers.get('tool_execution_update')({ toolName: 'subagent', toolCallId: 'left-tool', args: { agent: 'worker', label, model },
      partialResult: { details: { asyncId, mode: 'single', results: [] } } });
    assert.ok(h.widget.render(160).join('\n').includes(`${label} · ${model}`));
    lookup = id => asyncId === 'async-rejected' && id.endsWith(':high') ? undefined : Promise.reject(Error('private lookup fault'));
  }
  await flush();
  assert.deepEqual(warnings, [['pi-visual-clarity: Async activity: Pi model lookup failed; full model labels retained.', 'warning']]);
  assert.match(h.footer.render(100).join('\n'), /master/);
});
test('final event has no args: keep branch call labels, replay missed receipts at settle, and preserve evidence on compaction', async () => {
  const h = setup(), entries = h.ctx.sessionManager.getBranch();
  h.ctx.sessionManager.getBranch = () => entries;
  h.ctx.sessionManager.getLeafId = () => entries.at(-1).id;
  h.handlers.get('session_start')({}, h.ctx); await flush();
  const addCall = id => entries.push({ id, parentId: entries.at(-1).id, type: 'message', message: message('', [{ type: 'toolCall', id, name: 'subagent', arguments: { agent: 'feature-coordinator', label: `Plan ${id}`, task: 'Private prompt' } }]) });
  for (const [id, input] of [['first', 'malformed input'], ['overlay', { action: 'status' }]]) {
    addCall(id);
    h.handlers.get('tool_call')({ toolName: 'subagent', toolCallId: id, input }, h.ctx);
    const runId = `${id}-run`;
    h.handlers.get('tool_execution_end')({ toolName: 'subagent', toolCallId: id, result: { details: { mode: 'single', asyncId: runId, runId, results: [] } } });
    h.handlers.get('message_end')({ message: { role: 'custom', customType: 'subagent-notify', details: { runs: [{ runId, status: 'completed' }] } } });
    assert.match(h.widget.render(140).join('\n'), new RegExp(`󰒍 Plan ${id} · wynik niedostępny`));
  }
  addCall('second');
  entries.push({ id: 'result', parentId: 'second', type: 'message', message: { role: 'toolResult', toolName: 'subagent', toolCallId: 'second', details: { mode: 'single', asyncId: 'two', results: [] } } });
  h.handlers.get('agent_settled')({}, h.ctx);
  h.handlers.get('session_compact')({}, h.ctx); await flush();
  const panel = h.widget.render(140).join('\n');
  assert.match(panel, /Plan first/); assert.match(panel, /Plan second/); assert.doesNotMatch(panel, /Private prompt/);
  h.handlers.get('session_shutdown')({}, h.ctx); h.server();
});
test('0.91 launch fronts and subagent_wait work through live entry handlers, settlement and simulated reload', async t => {
  const h = setup(), entries = [];
  h.ctx.sessionManager.getBranch = () => entries;
  h.ctx.sessionManager.getLeafId = () => entries.at(-1)?.id ?? null;
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  const append = message => entries.push({ id: `entry-${entries.length}`, parentId: entries.at(-1)?.id ?? null, type: 'message', message });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  const launches = [
    ['subagent_workflow', { name: 'review', options: { model: 'p/model' } }, { mode: 'workflow', runId: 'flow', results: [{ index: 0, runId: 'review', agent: 'reviewer', sessionName: 'Review live', exitCode: 0 }] }],
    ['subagent_resume', { id: 'old', message: 'Continue' }, { mode: 'single', asyncId: 'resumed', runId: 'resumed', results: [{ index: 0, agent: 'worker', sessionName: 'Continue live', exitCode: 0 }] }],
    ['subagent', { options: { chain: [{ agent: 'tester', task: 'Private task', label: 'Chain live' }] } }, { mode: 'chain', runId: 'chain', results: [{ index: 0, agent: 'tester', exitCode: 0 }] }],
  ];
  for (const [i, [toolName, args, details]] of launches.entries()) {
    const toolCallId = `modern-${i}`;
    append(message('', [{ type: 'toolCall', id: toolCallId, name: toolName, arguments: args }]));
    h.handlers.get('tool_call')({ toolName, toolCallId, input: args }, h.ctx);
    h.handlers.get('tool_execution_update')({ toolName, toolCallId, args, partialResult: { details } });
    h.handlers.get('tool_execution_end')({ toolName, toolCallId, result: { details } });
    append({ role: 'toolResult', toolName, toolCallId, details });
  }
  const details = { mode: 'management', results: [], completions: [{ runId: 'resumed', mode: 'single', state: 'complete',
    results: [{ agent: 'worker', structuredOutput: { status: 'blocked', summary: 'Needs a decision' } }] }] };
  h.handlers.get('tool_execution_end')({ toolName: 'subagent_wait', result: { details } });
  append({ role: 'toolResult', toolName: 'subagent_wait', details });
  h.handlers.get('tool_execution_end')({ toolName: 'subagent_status', toolCallId: 'modern-0', result: { details: {
    mode: 'single', runId: 'foreign', results: [{ index: 0, agent: 'worker', sessionName: 'Forbidden row' }],
  } } });
  const before = structuredClone(entries);
  for (const stage of ['live', 'settle', 'reload']) {
    if (stage === 'settle') h.handlers.get('agent_settled')({}, h.ctx);
    if (stage === 'reload') {
      h.handlers.get('session_shutdown')({}, h.ctx); h.replaceRuntime();
      h.handlers.get('session_start')({}, h.ctx); await flush();
    }
    const panel = h.widget.render(200).join('\n');
    for (const label of ['Review live', 'Continue live', 'Chain live', 'Needs a decision']) assert.ok(panel.includes(label), `${stage}: ${label}`);
    assert.doesNotMatch(panel, /Private task|Forbidden row/);
    assert.deepEqual(entries, before);
  }
});
test('0.91 codemode launches bind to a native branch parent without parsing scripts or admitting stale nested calls', async t => {
  const h = setup(), entries = [];
  h.ctx.sessionManager.getBranch = () => entries;
  h.ctx.sessionManager.getLeafId = () => entries.at(-1)?.id ?? null;
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  entries.push({ id: 'script-entry', parentId: null, type: 'message', message: message('', [{
    type: 'toolCall', id: 'script-call', name: 'codemode', arguments: { code: 'Private script; never parsed' },
  }]) });
  const event = { parentToolCallId: 'script-call', toolName: 'subagent_workflow', toolCallId: 'script-call/1', input: { name: 'review' } };
  const result = { details: { mode: 'workflow', runId: 'nested-flow', results: [{ index: 0, agent: 'worker', runId: 'nested-child',
    sessionName: 'Script child', exitCode: 0, structuredOutput: { status: 'passed', summary: 'Script checks passed' } }] } };
  h.handlers.get('tool_call')({ ...event, parentToolCallId: 'sibling-call' }, h.ctx);
  h.handlers.get('tool_execution_end')({ ...event, parentToolCallId: 'sibling-call', result });
  assert.doesNotMatch(h.widget.render(160).join('\n'), /Script child/);
  h.handlers.get('tool_call')(event, h.ctx);
  h.handlers.get('tool_execution_end')({ ...event, result });
  assert.match(h.widget.render(160).join('\n'), /Script child · Script checks passed/);
  h.handlers.get('tool_execution_end')({ ...event, parentToolCallId: undefined, result: { details: {
    mode: 'single', runId: 'unparented', results: [{ index: 0, agent: 'worker', sessionName: 'Unparented spoof' }],
  } } });
  assert.doesNotMatch(h.widget.render(160).join('\n'), /Unparented spoof/);
  h.handlers.get('agent_settled')({}, h.ctx);
  h.handlers.get('tool_execution_end')({ ...event, result });
  assert.match(h.widget.render(160).join('\n'), /Script child/);
  const data = new PiAdapter({ sessionManager: h.ctx.sessionManager });
  assert.equal(data.toolCalls.has(event.toolCallId), false, 'Pi does not persist nested results or call arguments before the root result');
  entries.length = 0;
  h.handlers.get('session_tree')({}, h.ctx); await flush();
  h.handlers.get('tool_execution_end')({ ...event, result });
  assert.doesNotMatch(h.widget.render(160).join('\n'), /Script child|Private script/);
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

test('non-iterable reset and invalid branch shapes drop branch facts but keep live UI; valid branch recovers', async t => {
  const h = setup(), warnings = [];
  h.ctx.ui.notify = (text, level) => warnings.push([text, level]);
  h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  assert.match(h.widget.render(140).join('\n'), /left-evidence/);
  const original = PiAdapter.prototype.reset;
  const mock = t.mock.method(PiAdapter.prototype, 'reset', function (...args) {
    original.apply(this, args); return { private: 'must not appear' };
  });
  h.handlers.get('agent_settled')({}, h.ctx);
  assert.equal(h.events.listeners.size, 1, 'old observer shut down');
  assert.match(h.widget.render(140).join('\n'), /Pi branch evidence unavailable/);
  assert.doesNotMatch(h.widget.render(140).join('\n'), /left-evidence/);
  assert.match(h.footer.render(140).join('\n'), /master/);
  assert.match(h.paint(), /User prompt/);
  mock.mock.restore();
  const branch = h.ctx.sessionManager.getBranch;
  for (const invalid of [() => ({ rows: [] }), () => [{ type: 'message', id: 'bad', parentId: null }], undefined,
    async () => { throw Error('private branch read failure'); }]) {
    h.ctx.sessionManager.getBranch = invalid;
    h.handlers.get('agent_settled')({}, h.ctx);
    assert.match(h.widget.render(140).join('\n'), /branch evidence unavailable/);
  }
  h.branch('right'); h.ctx.sessionManager.getBranch = branch;
  h.handlers.get('agent_settled')({}, h.ctx); await flush();
  assert.match(h.widget.render(140).join('\n'), /right-evidence/);
  assert.doesNotMatch(h.widget.render(140).join('\n'), /left-evidence/);
  assert.deepEqual(warnings, [['pi-visual-clarity: branch data: Pi session or replay shape incompatible; branch activity and token totals unavailable.', 'warning']]);
});

test('transcript render fault returns native lines in the same frame and remounts despite a failing notifier', async t => {
  const h = setup(); h.branch('left');
  const native = h.chat.render, expected = h.paint(); let notified = 0;
  h.ctx.ui.notify = async text => { if (text.includes('transcript:')) notified++; throw Error('private notification fault'); };
  h.handlers.get('session_start')({}, h.ctx); await flush();
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  const expand = h.ctx.ui.getToolsExpanded;
  for (let i = 0; i < 2; i++) {
    assert.match(h.paint(), /User prompt/);
    h.ctx.ui.getToolsExpanded = () => { throw Error('private render fault'); };
    assert.equal(h.paint(), expected);
    assert.equal(h.chat.render, native);
    assert.equal(notified, i);
    assert.match(h.footer.render(140).join('\n'), /master/);
    assert.match(h.widget.render(140).join('\n'), /left-evidence/);
    h.ctx.ui.getToolsExpanded = expand;
    h.handlers.get('session_tree')({}, h.ctx); await flush();
    assert.equal(notified, 1);
  }
  assert.match(h.paint(), /User prompt/);
});

test('footer callback and widget render failures clean up independently and recover on remount', async t => {
  const h = setup(), redraw = h.tui.requestRender, warnings = [];
  h.ctx.ui.notify = text => warnings.push(text);
  h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.tui.requestRender = () => { throw Error('private redraw'); };
  for (const update of h.branchChanges) update();
  h.tui.requestRender = redraw;
  assert.deepEqual(h.footer.render(100), []);
  assert.equal(h.branchChanges.size, 0);
  await flush(); assert.equal(h.footer, undefined);
  assert.match(h.widget.render(100).join('\n'), /left-evidence/);
  assert.match(h.paint(), /User prompt/);
  h.handlers.get('session_tree')({}, h.ctx); await flush();
  assert.match(h.footer.render(140).join('\n'), /master/);
  const failRender = () => { throw Error('private widget'); };
  for (const render of [failRender, async () => failRender()]) {
    const bad = t.mock.method(AsyncView.prototype, 'render', render);
    assert.deepEqual(h.widget.render(100), []);
    assert.equal(h.widget.handleMouse({}), undefined);
    assert.match(h.footer.render(140).join('\n'), /master/);
    assert.match(h.paint(), /User prompt/);
    bad.mock.restore();
    h.handlers.get('session_tree')({}, h.ctx); await flush();
    assert.match(h.widget.render(140).join('\n'), /left-evidence/);
  }
  const relevant = warnings.filter(text => /footer:|Async activity:/.test(text));
  assert.equal(relevant.length, 2);
  assert.doesNotMatch(relevant.join('\n'), /private/);
});

for (const fault of ['invalid registration', 'throwing registration', 'rejected registration', 'throwing disposal', 'rejected disposal', 'false disposal']) {
  test(`footer branch relay with ${fault} becomes inert without accumulating on remount`, async t => {
    const h = setup(), warnings = [];
    h.ctx.ui.notify = (...args) => warnings.push(args);
    let attaches = 0, redraws = 0;
    h.tui.requestRender = () => { redraws++; };
    const fail = () => { throw Error('private branch hook fault'); };
    h.footerProvider.onBranchChange = fn => {
      attaches++; h.branchChanges.add(fn);
      if (fault === 'invalid registration') return {};
      if (fault === 'throwing registration') return fail();
      if (fault === 'rejected registration') return Promise.reject(Error('private registration failure'));
      if (fault === 'throwing disposal') return fail;
      if (fault === 'false disposal') return () => false;
      return async () => fail();
    };
    t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
    h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
    const [relay] = h.branchChanges;
    const before = redraws;
    relay();
    assert.equal(redraws - before, fault.endsWith('disposal') ? 1 : 0);
    // Remount immediately, before a rejecting disposer can settle, and again after it has.
    for (let i = 0; i < 3; i++) {
      if (i === 2) { h.handlers.get('session_shutdown')({}, h.ctx); h.replaceRuntime(); }
      h.handlers.get(i === 2 ? 'session_start' : 'session_tree')({}, h.ctx);
      const count = redraws;
      relay();
      assert.equal(redraws, count);
      assert.equal(attaches, 1);
      assert.equal(h.branchChanges.size, 1);
      await flush();
      assert.match(h.footer.render(140).join('\n'), /master/);
      assert.match(h.widget.render(140).join('\n'), /left-evidence/);
      assert.match(h.paint(), /User prompt/);
    }
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][1], 'warning');
    assert.match(warnings[0][0], /footer: Pi branch redraw/);
    assert.doesNotMatch(warnings[0][0], /private/);
  });
}

for (const fault of ['throwing disposal', 'rejected disposal', 'partial registration', 'async success']) {
  test(`independent reloads bound footer and bus listeners with ${fault}`, async t => {
    const loads = [];
    for (let i = 0; i < 3; i++) loads.push(await independentExtension(`${encodeURIComponent(fault)}-${i}`));
    assert.equal(new Set(loads).size, 3);
    const h = setup(loads[0]), warnings = [], on = h.events.on;
    h.ctx.ui.notify = (...args) => warnings.push(args);
    let branchAttaches = 0, busAttaches = 0, foreignCalls = 0, redraws = 0;
    const foreign = on('subagent:jobs-changed', () => foreignCalls++);
    const faultedDisposer = remove => {
      const fail = () => { throw Error('private lifecycle failure'); };
      if (fault === 'partial registration') return fail();
      if (fault === 'throwing disposal') return fail;
      if (fault === 'rejected disposal') return async () => fail();
      return async () => remove();
    };
    h.tui.requestRender = () => redraws++;
    h.footerProvider.onBranchChange = fn => {
      branchAttaches++; h.branchChanges.add(fn);
      return faultedDisposer(() => h.branchChanges.delete(fn));
    };
    h.events.on = (name, fn) => {
      const off = on(name, fn);
      if (name !== 'subagent:jobs-changed') return off;
      busAttaches++;
      return faultedDisposer(off);
    };
    t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); foreign(); h.server(); });
    const success = fault === 'async success';
    for (const [i, load] of loads.entries()) {
      if (i) h.replaceRuntime(load);
      h.branch(i === 1 ? 'right' : 'left');
      h.handlers.get('session_start')({ reason: 'reload' }, h.ctx); await flush();
      assert.match(h.footer.render(100).join('\n'), /master/);
      const activity = h.widget.render(100).join('\n');
      assert.match(activity, /worker|left-evidence|right-evidence/);
      assert.doesNotMatch(activity, new RegExp(`${i === 1 ? 'left' : 'right'}-evidence`));
      const expected = success ? i + 1 : 1;
      assert.deepEqual({ branchAttaches, busAttaches }, { branchAttaches: expected, busAttaches: expected });
      const requests = h.requests;
      h.handlers.get('session_shutdown')({ reason: 'reload' }, h.ctx); await flush();
      const before = redraws;
      for (const update of h.branchChanges) update();
      h.events.emit('subagent:jobs-changed', { version: 1 });
      assert.equal(redraws, before);
      assert.equal(h.branchChanges.size, success ? 0 : 1);
      assert.equal(h.events.listeners.get('subagent:jobs-changed').size, success ? 1 : 2);
      assert.equal(h.events.listeners.has('subagents:rpc:v1:ready'), false);
      assert.equal(h.requests, requests);
    }
    assert.equal(foreignCalls, 3);
    assert.equal(warnings.length > 0, !success);
    assert.doesNotMatch(warnings.flat().join(' '), /private/);
  });
}

for (const [settlement, removal] of [
  ['reject', 'exact'], ['reject', 'failed'], ['reject', 'none'], ['disposer', 'none'], ['invalid', 'exact'],
]) {
  test(`delayed bus registration (${settlement}, ${removal}) stays inert across independent reloads`, async t => {
    const loads = [];
    for (let i = 0; i < 5; i++) loads.push(await independentExtension(`delayed-${settlement}-${removal}-${i}`));
    const h = setup(loads[0]), { on, listeners } = h.events, name = 'subagent:jobs-changed';
    const attach = Promise.withResolvers(), settle = Promise.withResolvers(), cleanup = Promise.withResolvers();
    const warnings = [], removals = [];
    let drifted = true, attempts = 0, deliveries = 0, foreignCalls = 0;
    h.ctx.ui.notify = (...args) => warnings.push(args);
    const foreign = on(name, () => foreignCalls++);
    const event = { get version() { deliveries++; return 1; } };
    h.events.on = (key, fn) => {
      if (!drifted || key !== name) return on(key, fn);
      attempts++;
      return attach.promise.then(async () => {
        const dispose = on(key, fn);
        await settle.promise;
        if (settlement === 'reject') throw Error('private late registration failure');
        if (settlement === 'disposer') return dispose;
      });
    };
    if (removal !== 'none') h.events.off = (key, fn) => {
      const attached = listeners.get(key)?.has(fn) ?? false;
      removals.push([key, attached]);
      if (!attached) return h.events; // Like EventEmitter.off, even when nothing matched.
      return cleanup.promise.then(() => {
        if (removal === 'failed') return false;
        listeners.get(key).delete(fn);
        return h.events;
      });
    };
    const shutdown = () => h.handlers.get('session_shutdown')({ reason: 'reload' }, h.ctx);
    t.after(() => { shutdown(); foreign(); h.server(); });
    const mount = async i => {
      if (i) { shutdown(); h.replaceRuntime(loads[i]); }
      const requests = h.requests;
      h.handlers.get('session_start')({ reason: 'reload' }, h.ctx);
      await flush();
      return [attempts, h.requests - requests, listeners.get(name).size];
    };
    h.branch('left');
    const first = await mount(0);
    const beforeAttach = await mount(1);
    attach.resolve(); await flush();
    const afterAttach = await mount(2);
    h.events.emit(name, event);
    assert.equal(deliveries, 0, 'attached but unsettled relay must be inert');

    const warningCount = warnings.length;
    settle.resolve(); await flush();
    assert.equal(warnings.length, warningCount, 'settlement must not report another registration failure');
    const whileRemoving = removal === 'none' ? undefined : await mount(3);
    cleanup.resolve(); await flush();
    const recovered = removal === 'exact' || settlement === 'disposer';
    drifted = false;
    const afterCleanup = await mount(4);
    h.events.emit(name, event);
    shutdown(); await flush();

    assert.deepEqual({ first, beforeAttach, afterAttach, whileRemoving, afterCleanup, remaining: listeners.get(name).size }, {
      first: [1, 1, 1], beforeAttach: [1, 0, 1], afterAttach: [1, 0, 2],
      whileRemoving: removal === 'none' ? undefined : [1, 0, 2],
      afterCleanup: [1, recovered ? 2 : 0, 2], remaining: recovered ? 1 : 2,
    });
    assert.deepEqual(removals, removal === 'none' ? [] : [[name, true]], 'remove exactly the relay only after it can be attached');
    assert.equal(deliveries, recovered ? 1 : 0, 'only a recovered subscription can consume changes');
    assert.equal(foreignCalls, 2);
    assert.doesNotMatch(warnings.flat().join(' '), /private/);
    assert.deepEqual([...listeners.keys()], ['subagents:rpc:v1:request', name]);
  });
}

test('missing footer factory and incompatible context usage do not disable other surfaces', async t => {
  const h = setup(), setFooter = h.ctx.ui.setFooter, warnings = [];
  h.ctx.ui.notify = text => warnings.push(text);
  h.ctx.ui.setFooter = undefined; h.branch('left');
  h.handlers.get('session_start')({}, h.ctx); await flush();
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  assert.equal(h.footer, undefined);
  assert.match(h.paint(), /User prompt/);
  assert.match(h.widget.render(100).join('\n'), /left-evidence/);
  h.ctx.ui.setFooter = setFooter;
  h.ctx.getContextUsage = () => ({ percent: { private: 'bad' } });
  h.handlers.get('session_tree')({}, h.ctx); await flush();
  assert.match(h.footer.render(140).join('\n'), /master/);
  await flush();
  assert.ok(warnings.some(text => text.includes('footer facts unavailable')));
});

test('initial footer registration uses the public single slot even when it replaces an earlier provider', async t => {
  const h = setup(); let disposed = 0;
  h.ctx.ui.setFooter(() => ({ render: () => ['Earlier footer'], dispose() { disposed++; } }));
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  assert.equal(disposed, 1);
  assert.match(h.footer.render(140).join('\n'), /master/);
});

test('a later footer or widget owner is never cleared or reclaimed by fallback, remount or shutdown', async () => {
  const h = setup();
  h.handlers.get('session_start')({}, h.ctx); await flush();
  const footer = { render: () => ['foreign footer'] }, widget = { render: () => ['foreign widget'] };
  const redraw = h.tui.requestRender;
  h.tui.requestRender = () => { throw Error('footer is failing'); };
  for (const update of h.branchChanges) update(); // Queues native-footer restoration.
  h.tui.requestRender = redraw;
  h.ctx.ui.setFooter(() => footer); h.ctx.ui.setWidget('pi-visual-clarity.async', () => widget);
  await flush();
  h.handlers.get('session_tree')({}, h.ctx); await flush();
  h.handlers.get('session_shutdown')({}, h.ctx); h.server();
  assert.equal(h.footer, footer); assert.equal(h.widget, widget);
  assert.equal(h.branchChanges.size, 0); assert.equal(h.events.listeners.size, 0);
});

test('malformed tree and compact contexts warn through the last valid TUI and recover on valid callbacks', async t => {
  const h = setup(), warnings = [];
  h.ctx.ui.notify = (...args) => warnings.push(args);
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, undefined); await flush();
  h.branch('left'); h.handlers.get('session_start')({}, h.ctx); await flush();
  for (const [name, side, context] of [
    ['session_tree', 'right', undefined], ['session_compact', 'left', { mode: 'tui', cwd: 'private path', ui: null }],
  ]) {
    const footer = h.footer, widget = h.widget, transcript = h.chat.render, editor = h.tui.children[4].children[0].render;
    h.branch(side); h.handlers.get(name)({}, context);
    assert.equal(h.footer, footer); assert.equal(h.widget, widget);
    assert.equal(h.chat.render, transcript); assert.equal(h.tui.children[4].children[0].render, editor);
    assert.match(h.paint(), /User prompt/);
    assert.match(footer.render(140).join('\n'), /master/);
    assert.match(widget.render(140).join('\n'), /Pi branch evidence unavailable/);
    assert.doesNotMatch(widget.render(140).join('\n'), /left-evidence|right-evidence/);
    assert.equal(h.events.listeners.size, 1, 'stale branch observation is stopped');
    h.handlers.get(name)({}, h.ctx); await flush();
    assert.notEqual(h.widget, widget);
    assert.match(h.widget.render(140).join('\n'), new RegExp(`${side}-evidence`));
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /Pi context: interactive context hooks unavailable.*\/clarity on/);
  assert.equal(warnings[0][1], 'warning');
  assert.doesNotMatch(warnings[0][0], /private path/);
});

test('model_select without a notifier retains the last usable warning target', async t => {
  const h = setup(), warnings = [];
  h.ctx.ui.notify = (...args) => warnings.push(args);
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  const partial = { ...h.ctx, ui: {}, sessionManager: { ...h.ctx.sessionManager, getBranch: () => null } };
  h.handlers.get('model_select')({}, partial);
  h.handlers.get('agent_settled')({}, partial);
  assert.deepEqual(warnings, []);
  await flush();
  assert.deepEqual(warnings, [['pi-visual-clarity: branch data: Pi session or replay shape incompatible; branch activity and token totals unavailable.', 'warning']]);
  h.handlers.get('agent_settled')({}, h.ctx); await flush();
  assert.match(h.widget.render(140).join('\n'), /left-evidence/);
});

test('invalid branch usage omits only the affected footer total without dropping activity', async t => {
  const h = setup(), warnings = [], entries = h.ctx.sessionManager.getBranch();
  h.ctx.ui.notify = (...args) => warnings.push(args);
  h.ctx.sessionManager.getBranch = () => entries;
  h.ctx.sessionManager.getLeafId = () => entries.at(-1).id;
  const extra = message('Usage fixture');
  entries[1].message.usage = { input: 100, output: 11 };
  entries.push({ type: 'message', id: 'later', parentId: entries.at(-1).id, message: extra });
  extra.usage = { input: 'private provider detail', output: 7 };
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  let footer = h.footer.render(300).join('\n');
  assert.match(footer, /master/); assert.doesNotMatch(footer, /󰕒/); assert.match(footer, /󰇚 18/);
  assert.match(h.widget.render(140).join('\n'), /left-evidence/);
  extra.usage = { input: 40, output: -5 };
  h.handlers.get('agent_settled')({}, h.ctx);
  footer = h.footer.render(300).join('\n');
  assert.match(footer, /󰕒 140/); assert.doesNotMatch(footer, /󰇚/);
  assert.match(h.widget.render(140).join('\n'), /left-evidence/);
  extra.usage = { input: 40, output: 7 };
  h.handlers.get('agent_settled')({}, h.ctx);
  assert.match(h.footer.render(300).join('\n'), /󰕒 140.*󰇚 18/);
  await flush();
  assert.deepEqual(warnings, [['pi-visual-clarity: footer: incomplete Pi branch usage; affected token totals omitted.', 'warning']]);
});

test('invalid Pi context does not mount; one malformed event cannot block a subsequent valid one', async t => {
  const h = setup(), warnings = [];
  h.ctx.ui.notify = text => warnings.push(text);
  h.ctx.isProjectTrusted = () => ({ private: 'do not disclose' });
  h.handlers.get('session_start')({}, h.ctx); await flush();
  t.after(() => { h.handlers.get('session_shutdown')({}, h.ctx); h.server(); });
  assert.equal(h.footer, undefined); assert.equal(h.widget, undefined);
  assert.match(warnings[0], /project trust state unavailable/);
  h.ctx.isProjectTrusted = () => false;
  await h.commands.get('clarity').handler('on', h.ctx); await flush();
  assert.ok(h.footer && h.widget);
  const end = h.handlers.get('message_end');
  end({ message: null }); end({ message: null });
  end({ message: { role: 'custom', customType: 'subagent-wait-subscription', details: {
    completions: [{ runId: 'left-run', mode: 'single', results: [{ index: 0, status: 'complete',
      structuredOutput: { status: 'passed', summary: 'Validated branch result' } }] }],
  } } });
  await flush();
  assert.match(h.widget.render(140).join('\n'), /Validated branch result/);
  assert.equal(warnings.filter(text => text.includes('incompatible message_end')).length, 1);
  assert.doesNotMatch(warnings.join('\n'), /private|do not disclose/);
});
