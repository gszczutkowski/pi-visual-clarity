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
function fixture(entries, projection, extra = false, warning) {
  const branch = entries.map((entry, i) => ({ ...entry, id: `entry-${i}`, parentId: i ? `entry-${i - 1}` : null }));
  const data = new PiAdapter({ sessionManager: { getBranch: () => branch, getSessionId: () => 's', getLeafId: () => branch.at(-1)?.id ?? null } });
  const store = new BranchRuns(), events = bus(), requests = [];
  store.reset(data.scope);
  const adapter = new SubagentsAdapter(events, store, () => {}, { launches: data.toolCalls, timeoutMs: 10, warning });
  for (const envelope of data.envelopes) adapter.observe(envelope, data.toolCalls);
  if (projection) events.on('subagents:rpc:v1:request', r => {
    requests.push(r.method);
    const data = r.method === 'ping' ? { session: { sessionId: 's' }, capabilities: { asyncStatusSnapshot: { version: 1 }, ...(extra ? { asyncActivityDetails: { version: 1 } } : {}) },
      events: { asyncComplete: 'subagent:async-complete', asyncStarted: 'subagent:async-started', childStatus: 'subagent:child-status' } } : { asyncSnapshot: projection };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  const finish = (id, result, overrides = {}) => events.emit('subagent:async-complete', { lifecycleArtifactVersion: 3, sessionId: 's', runId: id, id,
    mode: 'single', state: 'complete', results: [{ index: 0, status: 'completed', ...result }], ...overrides });
  return { adapter, store, events, requests, finish, data };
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

test('saved 0.90.0 options.script and unset placeholders admit launches, not status lookups', async t => {
  const launch = (id, args, mode) => {
    const entries = receipt([id, 'worker', `Saved ${id}`]);
    entries[0].message.content[1].arguments = args;
    entries[1].message.details.mode = mode;
    return entries;
  };
  const options = { script: 'Private workflow source' }, warnings = [];
  const entries = [
    ...launch('flow', { options }, 'workflow'),
    ...launch('inline', { workflow: 'true', options }, 'workflow'),
    ...launch('single', { action: 'null', agent: 'worker', label: 'Saved single', tasks: 'null', workflow: 'false', options: { script: 'null' } }, 'single'),
    ...launch('status', { action: 'status', id: 'foreign', agent: 'worker', options }, 'single'),
    ...launch('conflict', { workflow: 'named', options }, 'workflow'),
  ];
  const before = structuredClone(entries);
  const projection = snapshot(['flow', 'inline', 'conflict'].map(id => ({ id, kind: 'workflow',
    children: [{ kind: 'step', id: 'test', agent: 'tester', state: 'complete' }] })));
  const { adapter, store } = fixture(entries, projection, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  await adapter.start();
  assert.deepEqual([...store.anchors], ['flow', 'inline', 'single']);
  assert.deepEqual([...store.runs.keys()], ['single', 'flow/test', 'inline/test']);
  assert.equal(store.runs.get('single').label, 'Saved single');
  assert.deepEqual(entries, before);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

test('only a run-bearing slash result with a nonempty string request ID can anchor work', async t => {
  const warnings = [], slash = (requestId, runId) => ({ type: 'custom_message', customType: 'subagent-slash-result',
    details: { requestId, result: { details: { mode: 'single', runId } } } });
  const entries = [slash('initial', undefined), slash({}, 'object'), slash(42, 'number'), slash('', 'empty'), slash('  ', 'blank'),
    slash('request', 'valid')];
  const { adapter, store } = fixture(entries, snapshot([]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  assert.deepEqual([...store.anchors], ['valid']);
  assert.deepEqual([...store.runs.keys()], ['valid']);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

test('malformed launch arguments cannot admit a targeted status receipt, live event or snapshot root', async t => {
  const warnings = [], malformed = receipt(['foreign', 'worker', 'Unrelated run']);
  const call = malformed[0].message.content[1];
  call.arguments = JSON.stringify({ action: 'status', id: 'foreign', task: 'Private prompt' });
  const empty = receipt(['empty', 'worker', 'Not a launch']); empty[0].message.content[1].arguments = {};
  const { adapter, store, events, data } = fixture([...malformed, ...empty, ...receipt(roots[0])],
    snapshot([node(['foreign', 'worker', 'Unrelated run']), node(roots[0])]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  const input = { agent: 'worker', task: 'Private prompt' };
  data.remember(call, input);
  adapter.observe(data.toolEnvelope(call.id, malformed[1].message.details, input), data.toolCalls);
  adapter.observe(data.toolEnvelope('call-empty', empty[1].message.details, input), data.toolCalls);
  await adapter.start();
  for (const id of ['foreign', 'empty']) events.emit('subagent:async-started', { sessionId: 's', id, mode: 'single', toolCallId: `call-${id}` });
  assert.deepEqual([...store.anchors], ['a']);
  assert.deepEqual([...store.runs.keys()], ['a']);
  assert.equal(store.runs.get('a').label, roots[0][2]);
  assert.equal(store.runs.get('a').executionState, 'complete');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /invalid data omitted/);
  assert.doesNotMatch(warnings[0], /foreign|Private prompt/);
});

test('an explicit invalid result ID never becomes a single-run outcome; a genuinely ID-less result still can', async t => {
  const warnings = [];
  const { adapter, store, finish } = fixture(receipt(roots[0]), snapshot([]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  await adapter.start();
  for (const runId of [0, '', null, undefined]) {
    finish('a', { runId, structuredOutput: report('passed') });
    assert.equal(store.runs.get('a').workOutcome, undefined);
  }
  finish('a', {}, { results: [{ runId: 0, structuredOutput: report('passed') }, { structuredOutput: report('blocked') }] });
  assert.equal(store.runs.get('a').workOutcome, 'blocked');
  assert.equal(store.runs.get('a').label, roots[0][2]);
  assert.deepEqual([...store.anchors], ['a']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /invalid data omitted/);
});

test('live completion accepts ID-only events but never falls back from an invalid explicit event ID', async t => {
  const warnings = [];
  const { adapter, store, events } = fixture(receipt(roots[0]), snapshot([]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  await adapter.start();
  const complete = { sessionId: 's', id: 'a', mode: 'single', state: 'complete' };
  for (const invalid of [{ runId: null }, { runId: undefined }, { runId: 'a', id: null }]) {
    events.emit('subagent:async-complete', { ...complete, ...invalid, results: [{ index: 0, structuredOutput: report('passed') }] });
    assert.equal(store.runs.get('a').workOutcome, undefined);
  }
  events.emit('subagent:async-complete', { ...complete, results: [{ index: 0, structuredOutput: report('blocked') }] });
  assert.equal(store.runs.get('a').workOutcome, 'blocked');
  assert.equal(store.runs.get('a').label, roots[0][2]);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

test('workflow notifications and inventories reject explicit invalid child IDs but retain keyed ID-less stages', t => {
  const warnings = [], launch = receipt(['flow']);
  launch[0].message.content[1].arguments = { workflow: 'review' };
  const details = launch[1].message.details;
  details.mode = 'workflow';
  const { adapter, store, data } = fixture([launch[0]], undefined, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  const notifyChildren = childRuns => adapter.observe({ notification: true, details: { runs: [{ runId: 'flow', childRuns }] } }, data.toolCalls);
  const child = name => ({ childId: name, agent: 'worker', status: 'completed' });
  notifyChildren([{ ...child('bad-early'), workflowKey: 'bad-early', runId: false }, child('early')]);
  adapter.observe(data.toolEnvelope('call-flow', { ...details, workflowChildren: { version: 1, workflowRunId: 'flow', inventoryComplete: true,
    children: [{ ...child('bad-inventory'), runId: undefined }, child('inventory')] } }), data.toolCalls);
  notifyChildren([{ ...child('bad-live'), workflowKey: 'bad-live', runId: null }, { ...child('live'), workflowKey: 'live' }]);
  assert.deepEqual([...store.runs.keys()].sort(), ['flow/early', 'flow/inventory', 'flow/live']);
  assert.deepEqual(store.counts(), { features: 0, steps: 3, done: 3, incomplete: true });
  assert.deepEqual([...store.anchors], ['flow']);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

test('notification child placeholder remains owner-local until a real ID upgrades that row', t => {
  const workflow = id => {
    const launch = receipt([id]);
    launch[0].message.content[1].arguments = { workflow: 'review' };
    launch[1].message.details.mode = 'workflow';
    return launch;
  };
  const [call, result] = workflow('flow'), warnings = [];
  const { adapter, store, data } = fixture([call, ...workflow('other')], undefined, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  const child = { runId: 'unavailable', workflowKey: 'build', agent: 'worker', status: 'completed' };
  const notify = (runId, childRuns) => adapter.observe({ notification: true, details: { runs: [{ runId, childRuns }] } }, data.toolCalls);
  notify('flow', [child]); // Completion arrived before its launch receipt.
  assert.equal(store.runs.size, 0);
  adapter.observe(data.toolEnvelope('call-flow', result.message.details), data.toolCalls);
  notify('other', [{ ...child, agent: 'tester' }]);
  assert.deepEqual([...store.runs.keys()], ['flow/build', 'other/build']);
  assert.deepEqual([...store.anchors], ['other', 'flow']);
  assert.equal(warnings.length, 0);
  notify('flow', [{ ...child, runId: 'real', status: 'running' }]);
  notify('flow', [child]);
  assert.deepEqual([...store.runs.keys()].sort(), ['other/build', 'real']);
  assert.equal(store.aliases.get('flow/build'), 'real');
  assert.equal(store.runs.get('real').executionState, 'completed');
  assert.equal(store.runs.get('other/build').role, 'tester');
  notify('flow', [{ ...child, workflowKey: 'bad/key' }, { ...child, workflowKey: null, childId: 'child-only' }]);
  adapter.observe(data.toolEnvelope('call-flow', { ...result.message.details, workflowChildren: { version: 1,
    workflowRunId: 'flow', inventoryComplete: true, children: [{ ...child, childId: 'not-an-inventory-id' }] } }), data.toolCalls);
  assert.deepEqual([...store.runs.keys()].sort(), ['other/build', 'real']);
  assert.deepEqual([...store.anchors], ['other', 'flow', 'real']);
  assert.equal(warnings.length, 1);
});

test('notification sentinel requires an own producer workflow key, including before the launch receipt', t => {
  const launch = receipt(['flow']), warnings = [];
  launch[0].message.content[1].arguments = { workflow: 'review' };
  launch[1].message.details.mode = 'workflow';
  const { adapter, store, data } = fixture([launch[0]], undefined, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  const notify = childRuns => adapter.observe({ notification: true, details: { runs: [{ workflowRunId: 'flow', childRuns }] } }, data.toolCalls);
  const child = { runId: 'unavailable', agent: 'worker', status: 'completed' };
  const valid = ['a', 'Z' + '9._-'.repeat(31) + 'ab_']; // 1 and 128 characters
  const invalid = [undefined, '', 'step:0', '.head', '_head', '-head', 'white space', 'end\n', 'é', 'a'.repeat(129), 42];
  const rejected = [...invalid.map(workflowKey => ({ ...child, workflowKey, childId: 'fallback' })),
    Object.assign(Object.create({ workflowKey: 'inherited' }), child), { ...child, childId: 'missing' }];
  notify([...rejected, ...valid.map(workflowKey => ({ ...child, workflowKey }))]);
  assert.equal(store.runs.size, 0);
  adapter.observe(data.toolEnvelope('call-flow', launch[1].message.details), data.toolCalls);
  assert.deepEqual([...store.runs.keys()], valid.map(key => `flow/${key}`));
  notify(rejected);
  assert.deepEqual([...store.runs.keys()], valid.map(key => `flow/${key}`));
  assert.deepEqual(store.counts(), { features: 0, steps: 2, done: 2, incomplete: true });
  assert.deepEqual([...store.anchors], ['flow']);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
  notify([{ ...child, workflowKey: 'step:0', runId: 'real:child' }]);
  assert.equal(store.aliases.get('flow/step:0'), 'real:child');
  assert.equal(store.runs.get('real:child').executionState, 'completed');
});

test('notification parents must have at least one valid ID and all explicit IDs must agree before identity mutation', t => {
  const warnings = [], { adapter, store, data } = fixture(receipt(roots[0]), undefined, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  const notify = (parent, childId, runId) => adapter.observe({ notification: true, details: { runs: [{ ...parent,
    childRuns: [{ agent: 'worker', workflowKey: childId, status: 'complete', runId }] }] } }, data.toolCalls);
  notify({ workflowRunId: 'a' }, 'stage', 'verified');
  notify({ runId: 'a', workflowRunId: 'a' }, 'matched', 'matched-child');
  notify({ runId: 'a' }, 'stage', 'verified');
  const before = () => structuredClone([store.anchors, store.aliases, store.runs, adapter.early]);
  const verified = before();
  for (const invalid of [{}, { runId: null, workflowRunId: 'a' }, { runId: 'a', workflowRunId: null },
    { runId: undefined, workflowRunId: 'a' }, { runId: 'a', workflowRunId: 'unavailable' }, { runId: 'a', workflowRunId: 'sibling' },
    { runId: 'sibling', workflowRunId: 'a' }, { workflowRunId: {} }]) {
    notify(invalid, 'stage', 'foreign');
    assert.deepEqual(before(), verified);
  }
  assert.deepEqual([...store.anchors], ['a', 'verified', 'matched-child']);
  assert.equal(store.aliases.get('a/stage'), 'verified');
  assert.equal(store.runs.get('verified').executionState, 'complete');
  assert.equal(warnings.length, 1);
});

test('malformed workflow completeness and stopped flags warn without losing independently valid fields', t => {
  const warnings = [], launch = receipt(['flow']);
  launch[0].message.content[1].arguments = { workflow: 'review' };
  Object.assign(launch[1].message.details, { mode: 'workflow',
    workflowChildren: { version: 1, workflowRunId: 'flow', inventoryComplete: 'false', children: [
      { childId: 'finished', agent: 'worker', stopped: 'false', exitCode: 0, turnCount: 2 },
      { childId: 'unknown', agent: 'reviewer', stopped: 'false', turnCount: 3 },
      { childId: 'stopped', agent: 'tester', stopped: true },
    ] } });
  const { adapter, store } = fixture(launch, undefined, false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  assert.deepEqual(store.counts(), { features: 0, steps: 3, done: 1, incomplete: true });
  assert.ok(store.reasons.has('incomplete workflow inventory'));
  assert.equal(store.runs.get('flow/finished').executionState, 'completed');
  assert.equal(store.runs.get('flow/unknown').executionState, undefined);
  assert.equal(store.runs.get('flow/unknown').turns, 3);
  assert.equal(store.runs.get('flow/stopped').executionState, 'stopped');
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

test('live partial flags cannot invent terminal execution state on valid result rows', async t => {
  const warnings = [];
  const { adapter, store, finish } = fixture(receipt(roots[0]), snapshot([]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  await adapter.start();
  finish('a', { status: undefined, stopped: 'false', detached: 'false', exitCode: 1, turnCount: 4,
    structuredOutput: report('blocked') }, { state: undefined });
  const row = store.runs.get('a');
  assert.equal(row.executionState, 'failed');
  assert.equal(row.turns, 4);
  assert.equal(row.workOutcome, 'blocked');
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
});

for (const flag of ['outputPartial', 'structuredOutputFailed']) {
  test(`${flag}: strict verdict eligibility in live completions and saved waits`, async t => {
    const values = [undefined, false, true, null, 0, '', 'false', 'true', [], {}];
    const ids = values.map((_, i) => `flags-${i}`);
    for (const live of [false, true]) for (const outer of [false, true]) {
      const warnings = [];
      const { adapter, store, finish, data } = fixture(ids.flatMap(id => receipt([id, 'worker', 'Flag test'])), snapshot([]),
        false, (_feature, reason) => warnings.push(reason));
      t.after(() => adapter.dispose());
      if (live) await adapter.start();
      for (const [i, value] of values.entries()) {
        const id = ids[i], result = { index: 0, runId: id, exitCode: 0, timedOut: true, tokens: { total: 14 },
          turnCount: 2, durationMs: 1200, structuredOutput: report('passed') };
        const envelope = outer ? { [flag]: value } : {};
        if (!outer) result[flag] = value;
        if (live) finish(id, { ...result, status: undefined }, { ...envelope, state: undefined });
        else adapter.observe({ notification: true, details: { completions: [{ runId: id, results: [result], ...envelope }] } }, data.toolCalls);
        const row = store.runs.get(id);
        assert.equal(row.workOutcome, value === undefined || value === false ? 'passed' : undefined, `${live}/${outer}/${i}`);
        assert.equal(row.acceptance, undefined);
        assert.equal(row.executionState, 'completed');
        assert.equal(row.timedOut, true);
        assert.deepEqual([row.tokens, row.turns, row.durationMs], [14, 2, 1200]);
        assert.equal(warnings.length, i < 3 ? 0 : 1);
      }
      adapter.dispose();
    }
  });
}

for (const flag of ['outputPartial', 'structuredOutputFailed']) {
  test(`${flag}: enriched snapshot verdict checks the owner and selected self step without losing facts`, async t => {
    for (const location of ['owner', 'self', 'standalone']) {
      for (const value of [undefined, false, true, 'false', null]) {
        const root = node(['a', 'worker', 'Flag test', 'passed'], true), self = root.children[0];
        const facts = { activity: { turnCount: 2, tokens: 14 }, startedAt: 100, endedAt: 1300, model: 'p/model', thinking: 'high' };
        Object.assign(location === 'standalone' ? root : self, facts);
        if (location === 'standalone') root.children = [];
        if (location === 'owner') { self.outcome = root.outcome; delete root.outcome; }
        if (location === 'self') self.state = 'failed';
        if (value !== undefined) (location === 'self' ? self : root)[flag] = value;
        const warnings = [], { adapter, store } = fixture(receipt(['a', 'worker', 'Flag test']), snapshot([root]), true,
          (_feature, reason) => warnings.push(reason));
        t.after(() => adapter.dispose());
        await adapter.start();
        const row = store.runs.get('a'), eligible = value === undefined || value === false;
        assert.equal(row.workOutcome, eligible ? 'passed' : undefined, `${location}/${value}`);
        assert.equal(row.outcomeSource, eligible ? 'observer' : undefined);
        assert.equal(row.explanation, eligible ? 'Sprawdzono moduł' : undefined);
        assert.equal(row.executionState, 'complete');
        assert.equal(row.selfStep, location === 'standalone' ? undefined : true);
        assert.deepEqual([row.startedAt, row.durationMs, row.turns, row.tokens, row.requestedModel, row.thinking],
          [100, 1200, 2, 14, 'p/model', 'high']);
        const malformed = value !== undefined && typeof value !== 'boolean';
        assert.deepEqual(warnings, malformed ? ['incompatible v1 snapshot; invalid data omitted.'] : []);
        assert.equal(store.reasons.has('invalid snapshot data omitted'), malformed);
        adapter.dispose();
      }
    }
  });
}

test('snapshot flag drift is capability-gated and validates the selected self step even with an incomplete owner', async t => {
  const root = node(['a', 'worker', 'Flag test', 'passed'], true);
  root.outputPartial = true;
  root.children[0].structuredOutputFailed = 'false';
  for (const enriched of [false, true]) {
    const warnings = [], { adapter, store } = fixture(receipt(['a', 'worker', 'Flag test']), snapshot([root]), enriched,
      (_feature, reason) => warnings.push(reason));
    t.after(() => adapter.dispose());
    await adapter.start();
    const row = store.runs.get('a');
    assert.equal(row.workOutcome, undefined);
    assert.deepEqual([row.executionState, row.turns, row.durationMs], ['complete', 7, 212000]);
    assert.deepEqual(warnings, enriched ? ['incompatible v1 snapshot; invalid data omitted.'] : []);
    assert.equal(store.counts().incomplete, enriched);
  }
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

test('nested summaries retain safe metrics without treating flags or process success as a verdict', async t => {
  const warnings = [], { adapter, store, finish } = fixture(receipt(roots[0]), snapshot([]), false, (_feature, reason) => warnings.push(reason));
  t.after(() => adapter.dispose());
  await adapter.start();
  const children = ['outputPartial', 'structuredOutputFailed'].map(flag => ({ id: flag, parentRunId: 'a', mode: 'single',
    state: 'complete', [flag]: null, steps: [{ agent: 'worker', [flag]: false, startedAt: 100, endedAt: 1300,
      turnCount: 2, tokens: { total: 14 }, structuredOutput: report('passed') }] }));
  finish('a', { exitCode: 0, children });
  for (const { id } of children) {
    const child = store.runs.get(id);
    assert.equal(child.workOutcome, undefined);
    assert.equal(child.acceptance, undefined);
    assert.deepEqual([child.executionState, child.durationMs, child.tokens, child.turns], ['complete', 1200, 14, 2]);
  }
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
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
    const launch = receipt([id]);
    launch[0].message.content[1].arguments = { workflow: 'review' };
    launch[1].message.details.mode = 'workflow'; return launch;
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

test('v1 ping, snapshot and event drift omit only untrusted data and recover on a later ready', async t => {
  const { adapter, store, events } = fixture(receipt(roots[0]));
  const warnings = [], tick = () => new Promise(resolve => setImmediate(resolve));
  adapter.warn = reason => warnings.push(reason);
  let ping = { capabilities: { asyncStatusSnapshot: { version: 2 } }, private: 'do not disclose' };
  let projection = { ...snapshot([node(roots[0])]), version: 2 };
  const off = events.on('subagents:rpc:v1:request', r => {
    const data = r.method === 'ping' ? ping : { asyncSnapshot: projection };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  t.after(() => { adapter.dispose(); off(); });
  await adapter.start();
  assert.match(warnings.at(-1), /incompatible v1 ping/);
  assert.deepEqual([...store.runs.keys()], ['a']);
  assert.equal(events.listeners.size, 2, 'server and ready only');
  ping = { capabilities: { asyncStatusSnapshot: { version: 1 }, asyncActivityDetails: { version: 5 } },
    events: { asyncComplete: 'subagent:async-complete', childStatus: ['invalid'], unknown: 'subagent:foreign' } };
  events.emit('subagents:rpc:v1:ready'); await tick();
  assert.ok(warnings.some(text => text.includes('incompatible activity details capability')));
  assert.ok(warnings.some(text => text.includes('incompatible v1 event map')));
  assert.match(warnings.at(-1), /incompatible v1 snapshot/);
  assert.equal(store.runs.get('a').label, roots[0][2], 'branch receipt survives');
  assert.equal(events.listeners.has('subagent:foreign'), false);
  projection = snapshot([node(roots[0], true), null]);
  await adapter.refresh();
  assert.equal(store.runs.get('a').executionState, 'complete');
  assert.equal(store.runs.get('a').workOutcome, undefined, 'cannot use unsupported enrichment');
  const complete = { sessionId: 's', runId: 'a', mode: 'single', state: 'complete' };
  events.emit('subagent:async-complete', { ...complete, results: { private: 'do not disclose' } });
  assert.match(warnings.at(-1), /incompatible event/);
  assert.equal(store.counts().incomplete, true);
  events.emit('subagent:async-complete', { ...complete, results: [{ index: 0, structuredOutput: report('blocked') }] });
  assert.equal(store.runs.get('a').workOutcome, 'blocked', 'typed completion survives broken snapshot support');
  assert.doesNotMatch(warnings.join('\n'), /do not disclose|private/);
  adapter.dispose(); assert.equal(events.listeners.size, 1);
});

test('observer absence and timeouts are not incompatibility, transport failures leave no pending replies', async t => {
  for (const fault of ['absent', 'timeout', 'subscribe', 'async emit', 'bad reply']) {
    const { store, events } = fixture(receipt(roots[0]));
    const warnings = [];
    if (fault === 'subscribe') {
      const on = events.on;
      events.on = (name, fn) => { if (name.startsWith('subagents:rpc:v1:reply:')) throw Error('private subscription failure'); return on(name, fn); };
    }
    if (fault === 'async emit') events.emit = async () => { throw Error('private async failure'); };
    const off = fault === 'bad reply' ? events.on('subagents:rpc:v1:request', r => {
      events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 2, requestId: r.requestId, success: true });
    }) : undefined;
    const adapter = new SubagentsAdapter(fault === 'absent' ? undefined : events, store, () => {}, {
      timeoutMs: 5, warning: (_feature, reason) => warnings.push(reason),
    });
    t.after(() => { adapter.dispose(); off?.(); });
    await adapter.start();
    assert.equal(adapter.pending.size, 0);
    assert.equal([...events.listeners.keys()].some(name => name.includes(':reply:')), false);
    assert.equal(store.runs.get('a').label, roots[0][2]);
    assert.equal(warnings.length, ['absent', 'timeout'].includes(fault) ? 0 : 1, fault);
    assert.doesNotMatch(warnings.join('\n'), /private/);
    adapter.dispose(); off?.(); assert.equal(events.listeners.size, 0);
  }
});

test('an observer fault midway through subscribing discards earlier event listeners', async () => {
  const { store, events } = fixture(receipt(roots[0]));
  const warnings = [], on = events.on;
  events.on = (name, fn) => { if (name === 'subagent:async-started') throw Error('private listener fault'); return on(name, fn); };
  const off = events.on('subagents:rpc:v1:request', r => {
    const data = { capabilities: { asyncStatusSnapshot: { version: 1 } }, events: {
      jobsChanged: 'subagent:jobs-changed', asyncStarted: 'subagent:async-started',
    } };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  const adapter = new SubagentsAdapter(events, store, () => {}, { warning: (_feature, reason) => warnings.push(reason) });
  await adapter.start();
  assert.equal(events.listeners.has('subagent:jobs-changed'), false);
  assert.equal(adapter.pending.size, 0);
  assert.match(warnings.join('\n'), /observer connection failed/);
  assert.ok(store.runs.has('a'));
  adapter.dispose(); off(); assert.equal(events.listeners.size, 0);
});

test('attach-then-invalid subscriptions detach their exact listener or quarantine the bus across mounts', async () => {
  for (const removal of ['off', 'removeListener', 'broken', undefined]) {
    const removable = removal === 'off' || removal === 'removeListener';
    const { store, events } = fixture(receipt(roots[0]));
    const on = events.on, detach = new Map(), name = 'subagent:async-started';
    let attaches = 0, emits = 0, updates = 0;
    events.on = (key, fn) => {
      const dispose = on(key, fn);
      if (key !== name) return dispose;
      detach.set(fn, dispose); attaches++;
      if (!removal) return Promise.reject(Error('private observer registration fault'));
      return { invalid: true };
    };
    const remove = (key, fn) => {
      assert.equal(key, name);
      detach.get(fn)(); detach.delete(fn);
    };
    if (removal === 'off') events.off = remove;
    if (removal === 'removeListener') events.removeListener = async (key, fn) => remove(key, fn);
    if (removal === 'broken') Object.defineProperty(events, 'off', { get() { throw Error('private cleanup fault'); } });
    const foreign = on(name, () => { emits++; });
    const server = on('subagents:rpc:v1:request', r => {
      const data = { capabilities: { asyncStatusSnapshot: { version: 1 } }, events: {
        jobsChanged: 'subagent:jobs-changed', asyncStarted: name,
      } };
      events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
    });
    for (let mount = 1; mount <= 3; mount++) {
      const adapter = new SubagentsAdapter(events, store, () => { updates++; }, { launches: new Map([['call', { agent: 'worker' }]]) });
      await adapter.start();
      assert.equal(events.listeners.get(name).size, removable ? 1 : 2);
      assert.equal(attaches, removable ? mount : 1);
      assert.equal(events.listeners.has('subagent:jobs-changed'), false);
      assert.equal(adapter.pending.size, 0);
      const before = updates;
      events.emit(name, { sessionId: 's', id: 'foreign', mode: 'single', toolCallId: 'call' });
      assert.equal(updates, before);
      assert.deepEqual([...store.runs.keys()], ['a']);
      adapter.dispose();
      assert.equal(events.listeners.has('subagents:rpc:v1:ready'), false);
    }
    foreign(); server();
    assert.equal(emits, 3);
    assert.equal(events.listeners.size, removable ? 0 : 1);
  }
});

for (const mode of ['throw and remove', 'reject and remove', 'reject and quarantine']) test(`callable disposers that ${mode} leave no growing listener count across remounts`, async t => {
  const { store, events } = fixture(receipt(roots[0]));
  const on = events.on, detach = new Map(), name = 'subagent:async-started', warnings = [];
  let attaches = 0, foreignCalls = 0, updates = 0;
  const removable = mode !== 'reject and quarantine';
  const immediate = mode === 'throw and remove';
  events.on = (key, fn) => {
    const dispose = on(key, fn);
    if (key === 'subagent:jobs-changed') return async () => dispose();
    if (key !== name) return dispose;
    attaches++; detach.set(fn, dispose);
    const fail = () => { throw Error('private unsubscribe fault'); };
    return immediate ? fail : async () => fail();
  };
  const remove = (key, fn) => {
    assert.equal(key, name);
    assert.ok(detach.has(fn), 'removal must target exactly the extension relay');
    detach.get(fn)(); detach.delete(fn);
  };
  if (immediate) events.off = remove;
  else events.removeListener = async (key, fn) => removable ? remove(key, fn) : false;
  const foreign = on(name, () => { foreignCalls++; });
  const server = on('subagents:rpc:v1:request', r => {
    const data = r.method === 'ping' ? { capabilities: { asyncStatusSnapshot: { version: 1 } }, events: {
      jobsChanged: 'subagent:jobs-changed', asyncStarted: name,
    } } : { asyncSnapshot: snapshot([node(roots[0])]) };
    events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  t.after(() => { foreign(); server(); });
  const mount = () => new SubagentsAdapter(events, store, () => { updates++; }, { launches: new Map([['call', { agent: 'worker' }]]),
    warning: (_feature, reason) => warnings.push(reason) });
  for (let i = 1; i <= 3; i++) {
    const adapter = mount();
    await adapter.start();
    adapter.dispose();
    if (!immediate && i === 1) {
      // Remount before the rejected disposer or the other successful disposer has settled.
      const racing = mount(), starting = racing.start();
      assert.equal(attaches, 1);
      assert.equal(events.listeners.has('subagents:rpc:v1:ready'), false);
      racing.dispose(); await starting;
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attaches, removable ? i : 1);
    assert.equal(events.listeners.get(name).size, removable ? 1 : 2);
    assert.equal(events.listeners.has('subagent:jobs-changed'), false);
    assert.equal(events.listeners.has('subagents:rpc:v1:ready'), false);
    const before = updates;
    events.emit(name, { sessionId: 's', id: 'foreign', mode: 'single', toolCallId: 'call' });
    assert.equal(updates, before);
    assert.deepEqual([...store.runs.keys()], ['a']);
  }
  assert.equal(foreignCalls, 3);
  assert.equal(warnings.filter(text => text === 'Pi event subscription cleanup failed.').length, removable ? 3 : 1);
  assert.doesNotMatch(warnings.join('\n'), /private/);
});
