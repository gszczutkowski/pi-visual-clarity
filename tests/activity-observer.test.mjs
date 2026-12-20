import test from 'node:test';
import assert from 'node:assert/strict';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { PiAdapter } from '../src/pi-adapter.mjs';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { SubagentsAdapter } from '../src/async-activity/subagents-adapter.mjs';
import { AsyncView, prepareRows, stateLabel } from '../src/async-activity/async-view.mjs';
import { bus, message } from './helpers.mjs';

const roots = [
  ['a', 'scout', 'Sprawdź izolację', 'blocked'], ['b', 'scout', 'Zmapuj zależności', 'complete'],
  ['c', 'feature-coordinator', 'Połącz moduły', 'partial', [
    ['c1', 'worker', 'Implementacja A', 'complete'], ['c2', 'reviewer', 'Przegląd A', 'passed'], ['c3', 'tester', 'Testy A', 'partial'],
  ]],
  ['d', 'feature-coordinator', 'Popraw podgląd', 'partial', [
    ['d1', 'worker', 'Naprawa B', 'complete'], ['d2', 'reviewer', 'Przegląd B', 'changes_required'],
  ]],
  ['e', 'scout', 'Zmapuj zależności', 'complete'],
];
const report = status => ({ status, summary: 'Sprawdzono moduł', rounds: 3 });
function node([id, agent, label, status, children = []], extra = false) {
  const nested = children.map(c => node(c, extra));
  const step = { id: 'step:0', kind: 'step', agent, label: id.length > 1 && !extra ? agent : label, state: 'complete',
    activity: { turnCount: 7 }, model: 'p/model', thinking: 'high', startedAt: 100, endedAt: 212100 };
  if (id === 'c') step.children = nested;
  return { id, kind: 'subagent', label: agent, state: 'complete', children: id === 'c' ? [step] : [step, ...nested],
    ...(extra ? { agent, label, mode: 'single', outcome: { status, summary: 'Sprawdzono moduł' } } : {}) };
}
const snapshot = runs => ({ kind: 'pi-subagents.async-status-snapshot', version: 1, generatedAt: 500000,
  caps: { maxRuns: 20, maxChildrenPerNode: 8, maxDepth: 3, maxStringLength: 160, maxSerializedBytes: 32768 },
  omitted: { runs: 0, children: 0, byteLimitExceeded: false }, runs });
function receipt([id, agent, label]) {
  const call = `call-${id}`;
  return [{ type: 'message', message: message('', [{ type: 'toolCall', id: call, name: 'subagent', arguments: { agent, label, task: 'Private prompt' } }]) },
    { type: 'message', message: { role: 'toolResult', toolName: 'subagent', toolCallId: call, details: { mode: 'single', runId: id, asyncId: id, toolCallId: call, results: [] } } }];
}
const notice = id => ({ type: 'custom_message', customType: 'subagent-notify', content: '{"status":"complete"}', details: { runs: [{ runId: id, status: 'completed' }] } });
function fixture(entries, projection, extra = false) {
  const data = new PiAdapter({ sessionManager: { getBranch: () => entries, getSessionId: () => 's', getLeafId: () => 'leaf' } });
  const store = new BranchRuns(), events = bus(), requests = [];
  store.reset(data.scope);
  const adapter = new SubagentsAdapter(events, store, () => {}, { launches: data.toolCalls, timeoutMs: 10 });
  for (const envelope of data.envelopes) adapter.observe(envelope, data.toolCalls);
  if (projection) events.on('subagents:rpc:v1:request', r => {
    requests.push(r.method);
    const data = r.method === 'ping' ? { session: { sessionId: 's' }, capabilities: { asyncStatusSnapshot: { version: 1 }, ...(extra ? { asyncActivityDetails: { version: 1 } } : {}) },
      events: { asyncComplete: 'subagent:async-complete', asyncStarted: 'subagent:async-started', childStatus: 'subagent:child-status' } } : { asyncSnapshot: projection };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  const finish = (id, result, overrides = {}) => events.emit('subagent:async-complete', { lifecycleArtifactVersion: 3, sessionId: 's', runId: id, id,
    mode: 'single', state: 'complete', results: [{ index: 0, status: 'completed', ...result }], ...overrides });
  return { adapter, store, events, requests, finish };
}
const screen = view => width => view.render(width).map(stripTerminalSequences).join('\n');
const totals = { features: 2, steps: 8, done: 8, incomplete: false };
for (const extra of [false, true]) test(`ten branch runs, mixed self-step layouts, shared step:0, duplicate titles, paging and late outcomes (details=${extra})`, async () => {
  const projection = snapshot(roots.map(r => node(r, extra)).reverse());
  const { adapter, store, finish, requests } = fixture(roots.flatMap(r => [...receipt(r), notice(r[0])]), projection, extra);
  await adapter.start();
  assert.deepEqual(store.counts(), totals);
  assert.deepEqual(prepareRows(store.runs).map(r => r.id), ['a', 'b', 'c', 'c1', 'c2', 'c3', 'd', 'd1', 'd2', 'e']);
  assert.equal(store.runs.get('c2').parentId, 'c'); assert.equal(store.runs.get('d2').parentId, 'd');
  if (!extra) {
    assert.ok(prepareRows(store.runs).every(r => r.symbol === '?'));
    assert.equal(store.runs.get('d2').label, 'reviewer');
    for (const [id, agent, , status, children = []] of roots) {
      finish(id, { agent, execution: { status: 'completed', exitCode: 0 }, structuredOutput: report(status),
        children: children.map(([child, role, sessionName]) => ({ id: child, parentRunId: id, parentStepIndex: 0, mode: 'single', state: 'complete', steps: [{ agent: role, status: 'complete', sessionName }] })) });
    }
    assert.equal(store.runs.get('d2').workOutcome, undefined);
    assert.equal(store.runs.get('a').outcomeSource, 'async-complete');
  }
  assert.equal(store.runs.get('d2').label, 'Przegląd B');
  assert.deepEqual(prepareRows(store.runs).map(r => r.symbol), extra ? ['', '', '', '', '', '', '', '', '󰝶', ''] : ['', '', '', '?', '?', '?', '', '?', '?', '']);
  const view = new AsyncView({ terminal: { rows: 20 }, requestRender() {} }); view.update(store);
  const shown = new Set();
  for (const direction of [0, 1, -1]) {
    view.scroll(direction);
    for (const row of view.slice()) shown.add(row.id);
    const text = screen(view)(130);
    assert.match(text, /features 2 · steps 8 · 8\/8 done/);
    assert.doesNotMatch(text, /Private prompt|󰒍 .*p\/model/);
  }
  assert.equal(shown.size, 10); assert.deepEqual(requests, ['ping', 'status']);
  projection.runs = [node(roots[4])]; projection.omitted = { runs: 4, children: 1, byteLimitExceeded: true };
  await adapter.refresh(); view.update(store);
  assert.deepEqual(store.counts(), { ...totals, incomplete: true });
  assert.match(screen(view)(100), /features 2\+ · steps 8\+/);
  assert.equal(store.runs.get('d2').label, 'Przegląd B');
  view.dispose(); adapter.dispose();
});

test('current branch replay without RPC: notification before launch, wait results, slash and resume, no status-based admission', async () => {
  const completion = { runId: 'a', mode: 'single', state: 'complete', results: [{ agent: 'scout', structuredOutput: report('blocked') }] };
  const entries = [notice('a'), ...receipt(roots[0]), { type: 'message', message: { role: 'toolResult', toolName: 'bg_wait', details: { mode: 'management', results: [], completions: [completion] } } },
    { type: 'custom_message', customType: 'subagent-slash-result', details: { requestId: 'slash', result: { details: { mode: 'single', runId: 'slash', results: [{ index: 0, agent: 'reviewer', exitCode: 0, structuredOutput: report('passed') }] } } } },
    ...receipt(['retry', 'scout', 'Sprawdź izolację']), ...receipt(['foreign', 'worker', 'Other'])];
  entries.at(-4).message.content[1].arguments = { action: 'resume', id: 'a' };
  entries.at(-2).message.content[1].arguments = { action: 'status', id: 'foreign' };
  entries.push(notice('foreign'), { type: 'custom_message', customType: 'subagent-wait-subscription', details: { completions: [{ ...completion, runId: 'retry' }] } });
  const before = structuredClone(entries);
  const { adapter, store } = fixture(entries); await adapter.start();
  assert.deepEqual([...store.runs.keys()], ['a', 'slash', 'retry']);
  assert.deepEqual(prepareRows(store.runs).map(r => r.symbol), ['', '', '']);
  assert.equal(store.runs.get('a').outcomeSource, 'wait'); assert.equal(store.counts().incomplete, true);
  assert.deepEqual(entries, before); adapter.dispose();
});

test('live completion is session-bound; neither snapshot v1 extras nor unverified results establish a verdict', async () => {
  const projection = snapshot([node(roots[0], true)]);
  const { adapter, store, finish } = fixture(receipt(roots[0]), projection);
  await adapter.start();
  for (const invalid of [{ structuredOutputFailed: true }, { outputPartial: true }, { structuredOutput: '{"status":"passed"}' }, { structuredOutput: report('pass') }, { structuredOutput: { status: 'passed', summary: [] } }])
    finish('a', { structuredOutput: report('complete'), ...invalid });
  finish('a', { structuredOutput: report('complete') }, { sessionId: 'other' });
  finish('sibling', { structuredOutput: report('complete') });
  assert.equal(store.runs.size, 1); assert.equal(store.runs.get('a').workOutcome, undefined);
  finish('a', { structuredOutput: report('blocked'), acceptance: { status: 'review-required' } });
  finish('a', { agent: 'scout' }); await adapter.refresh();
  assert.equal(store.runs.get('a').workOutcome, 'blocked'); assert.equal(store.runs.get('a').acceptance, 'review-required');
  assert.equal(store.runs.get('a').label, 'Sprawdź izolację'); adapter.dispose();
});

test('nested coordinator with its own native ID survives; missing report never masks a terminal failure', async () => {
  const parent = node(roots[2]);
  const child = node(['coordinator2', 'feature-coordinator', 'Połącz moduły']);
  child.children.push(...['failed', 'stopped', 'rejected'].map(state => ({ ...node([state, 'worker', '']), state })));
  parent.children[0].children = [child];
  const { adapter, store } = fixture(receipt(roots[2]), snapshot([parent])); await adapter.start();
  assert.equal(store.counts().features, 2);
  assert.deepEqual(prepareRows(store.runs).map(r => r.symbol), ['?', '?', '', '', '']);
  assert.match(prepareRows(store.runs)[2].text, /^   ├─ 󰢻/);
  adapter.dispose();
});

test('single launches can be anchored by exact session + call ID before receipt; stale status cannot cross sessions', async () => {
  const { adapter, store, events, finish } = fixture([receipt(roots[0])[0]], snapshot([]));
  await adapter.start();
  const start = { id: 'a', mode: 'single', agent: 'scout', sessionId: 's', toolCallId: 'call-a' };
  events.emit('subagent:async-started', { ...start, sessionId: 'old' });
  events.emit('subagent:async-started', { ...start, toolCallId: 'sibling' });
  assert.equal(store.runs.size, 0);
  events.emit('subagent:async-started', start);
  finish('a', { structuredOutput: { status: 'blocked', reason: 'Brakuje izolacji' } });
  assert.match(prepareRows(store.runs)[0].text, /Sprawdź izolację · zablokowano: Brakuje izolacji/);
  adapter.dispose();
  const lateBus = bus(); let reply;
  lateBus.on('subagents:rpc:v1:request', r => { reply = () => lateBus.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data: { asyncSnapshot: snapshot([node(roots[0])]) } }); });
  const old = new SubagentsAdapter(lateBus, store, () => assert.fail('stale redraw'));
  const pending = old.refresh(); store.reset({ sessionId: 'different' }, ['a']); reply(); await pending;
  assert.equal(store.runs.size, 0); old.dispose();
});

test('sparse refresh without omission flags cannot remove descendants or duplicate a previously confirmed step', async () => {
  const projection = snapshot([node(roots[3])]);
  const { adapter, store } = fixture(receipt(roots[3]), projection); await adapter.start();
  projection.omitted.children = 1; await adapter.refresh();
  assert.equal(store.runs.size, 3);
  projection.omitted.children = 0; projection.runs[0].children.length = 1; await adapter.refresh();
  assert.equal(store.runs.size, 3); assert.equal(store.counts().incomplete, true);
  projection.runs[0] = node(roots[3]); await adapter.refresh();
  assert.equal(store.counts().incomplete, false); adapter.dispose();
});

test('workflow keys are local, aliases cannot steal a retry, host steps and wrappers are not agents', async () => {
  const payload = snapshot(['x', 'y'].map(id => ({ id, kind: 'workflow', children: [
    { kind: 'step', id: 'lane', label: 'Review', agent: 'reviewer', state: 'running' }, { kind: 'host-step', id: 'host' },
  ] })));
  const entries = ['x', 'y'].flatMap(id => {
    const launch = receipt([id]); launch[1].message.details.mode = 'workflow'; return launch;
  });
  const { adapter, store, events } = fixture(entries, payload); await adapter.start();
  for (const childRunId of ['first', 'second']) events.emit('subagent:child-status', { type: 'subagent.child-status', version: 1, runId: 'x', childRunId, childId: 'lane', workflowKey: 'lane', agent: 'reviewer', status: 'started' });
  await adapter.refresh();
  assert.deepEqual([...store.runs.keys()].sort(), ['first', 'second', 'y/lane']);
  assert.equal(store.counts().incomplete, true); adapter.dispose();
});

test('bounded feedback is plain text and leaves room for metrics; viewport and animation do not read sources', async () => {
  const { adapter, store, finish, requests } = fixture(receipt(['a', 'reviewer', 'Przegląd łódki']), snapshot([]));
  await adapter.start();
  finish('a', { exitCode: 0, model: 'org/model', thinking: 'high', usage: { turns: 7, input: 100, output: 40 },
    structuredOutput: { status: 'changes_required', summary: `Summary: \x1b[31mŻółć\x1b[0m\r\n\x07\u202e${'漢字 ą '.repeat(60)}` } }, { durationMs: 212000 });
  const row = store.runs.get('a'); assert.doesNotMatch(row.explanation, /[\p{Cc}\p{Bidi_Control}]/u);
  assert.equal(stateLabel(row).symbol, '󰝶');
  let tick;
  const view = new AsyncView({ terminal: { rows: 20 }, requestRender() {} }, { setInterval(fn) { tick = fn; return 1; }, clearInterval() {} });
  adapter.observe({ toolCallId: 'active', args: { agent: 'scout', task: 'Private prompt' }, details: { mode: 'single', runId: 'active', results: [{ index: 0, progress: { status: 'running' } }] } }, new Set(['active']));
  view.update(store); const paint = screen(view);
  for (const width of [12, 32, 80, 120, 280]) {
    tick(); view.scroll(1);
    const body = paint(width);
    assert.ok(body.split('\n').every(line => visibleWidth(line) <= width));
    assert.doesNotMatch(body, /Private prompt|Summary:|\u202e/);
    if (width >= 80) assert.match(body, /Przegląd łódki · Żółć .*… · org\/model · high/);
    if (width >= 120) assert.match(body, /7 turns · 140 token · 212s/);
  }
  assert.deepEqual(requests, ['ping', 'status']); view.dispose(); adapter.dispose();
});

for (const summary of ['{"status":"complete"}', 'C:\\private\\result.json', 'assignment: private', 'a'.repeat(64), 'Process exited with code 0'])
  test(`discard unsafe or technical summary: ${summary.slice(0, 10)}`, () => {
    const entries = receipt(['a', 'tester']);
    entries[1].message.details.results = [{ index: 0, exitCode: 0, structuredOutput: { status: 'not_verified', summary } }];
    const { store, adapter } = fixture(entries);
    assert.deepEqual(stateLabel(store.runs.get('a')), { symbol: '', explanation: 'niezweryfikowano' }); adapter.dispose();
  });
