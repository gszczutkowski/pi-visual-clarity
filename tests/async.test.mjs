import test from 'node:test';
import assert from 'node:assert/strict';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { runFields, SubagentsAdapter, snapshotRows } from '../src/async-activity/subagents-adapter.mjs';
import { AsyncView, stateLabel, prepareRows } from '../src/async-activity/async-view.mjs';
import { bus } from './helpers.mjs';
function fixture() {
  const store = new BranchRuns(); store.reset({ sessionId: 's', leaf: 'fixture' });
  const raw = [
    ['f1', undefined, 'coordinator', 'running'], ['w1', 'f1', 'worker', 'completed', 'complete'], ['r1', 'f1', 'reviewer', 'completed', 'changes_required'], ['t1', 'f1', 'tester', 'running'],
    ['f2', undefined, 'coordinator', 'completed', 'blocked'], ['w2', 'f2', 'worker', 'completed', 'complete'], ['r2', 'f2', 'reviewer', 'paused'], ['t2', 'f2', 'tester', 'queued'],
  ];
  store.merge(raw.map(([id, parent, agent, status, verdict]) => runFields({ agent, label: id, status, structuredOutput: verdict ? { status: verdict, summary: verdict } : undefined }, id, parent)));
  return store;
}
test('semantic fixture: 2 features · 6 steps · 3/6 done, scrolling cannot change counts', () => {
  const store = fixture(); assert.deepEqual(store.counts(), { features: 2, steps: 6, done: 3, incomplete: false });
  assert.equal(stateLabel(store.runs.get('r1')).symbol, '󰝶'); assert.equal(stateLabel(store.runs.get('f2')).symbol, '');
  const view = new AsyncView({ mode: 'fullscreen', terminal: { rows: 20 }, requestRender() {} }, { reducedMotion: true });
  view.update(store); assert.match(view.render(100).join('\n'), /features 2 · steps 6 · 3\/6 done/);
  view.scroll(1); assert.deepEqual(store.counts(), { features: 2, steps: 6, done: 3, incomplete: false });
  view.dispose();
});
test('execution, verdict, acceptance, requested and actual model never collapse into success', () => {
  const row = runFields({ agent: 'worker', execution: { status: 'completed' }, acceptance: { status: 'rejected' }, model: 'launch-model', resolvedModel: { provider: 'own', model: 'actual' }, structuredOutput: { status: 'changes_required', summary: 'Fix input' } }, 'r', 'coordinator');
  assert.equal(row.model, 'own/actual'); assert.equal(row.requestedModel, 'launch-model'); assert.equal(row.parentDecision, undefined);
  assert.match(prepareRows(new Map([['r', row]]))[0].text, / · actual · acceptance: rejected$/);
  assert.equal(runFields({ model: 'launch-only', exitCode: 0 }, 'x').model, undefined);
  assert.equal(runFields({ exitCode: 0, finalOutput: 'complete' }, 'x').workOutcome, undefined);
  assert.equal(stateLabel({ executionState: 'completed', parentId: 'p' }).explanation, 'wynik niedostępny');
  assert.equal(stateLabel({ executionState: 'detached' }).symbol, '?');
});
test('compact model names prefer actual models and fall back to requested models', () => {
  const known = new Set(['openai-codex:gpt-6.2-sol', 'openai-codex:org-a/model', 'gateway/team:org/model', 'gateway:team/org/model']);
  for (const [resolvedModel, requestedModel, expected] of [
    [undefined, 'openai-codex/gpt-6.2-sol', 'gpt-6.2-sol'],
    [undefined, 'openai-codex/org-a/model', 'org-a/model'],
    [undefined, 'openai-codex/unconfirmed-model', 'openai-codex/unconfirmed-model'],
    [undefined, 'org-a/model', 'org-a/model'],
    [undefined, 'org-b/model', 'org-b/model'],
    [undefined, 'gateway/team/org/model', 'org/model'],
    [{ provider: 'gateway/team', model: 'org/model' }, 'different/requested', 'org/model'],
    [{ provider: 'gateway/team', model: 'plain-model' }, undefined, 'plain-model'],
    [undefined, undefined, undefined],
  ]) {
    const row = runFields({ agent: 'worker', label: 'Task', status: 'running', resolvedModel, requestedModel, thinking: 'high', turnCount: 25 }, 'r');
    if (resolvedModel) assert.equal(row.model, `${resolvedModel.provider}/${resolvedModel.model}`);
    assert.equal(prepareRows(new Map([['r', row]]), (provider, id) => known.has(`${provider}:${id}`))[0].text, `󰢻 Task${expected ? ` · ${expected}` : ''} · high · 25 turns`);
  }
  const row = runFields({ messages: [{ role: 'assistant', provider: 'gateway/team', model: 'requested', responseModel: 'org/model' }] }, 'reply');
  assert.equal(row.model, 'gateway/team/org/model');
  assert.equal(row.modelId, 'org/model');
});
test('bounded snapshot, scoped step IDs, wrappers flattened, sparse snapshots retain richer terminal evidence', () => {
  const snapshot = { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: { runs: 1 }, runs: ['left', 'right'].map(id => ({ id, kind: 'workflow', children: [{ id: 'step:0', kind: 'step', agent: 'reviewer', state: 'running', model: 'launch' }] })) };
  const projected = snapshotRows(snapshot, new Set(['left', 'right']));
  assert.deepEqual(projected.rows.map(r => r.id), ['left/step:0', 'right/step:0']); assert.ok(projected.reasons.length);
  const store = new BranchRuns(); store.reset({});
  store.merge([runFields({ agent: 'reviewer', status: 'completed', structuredOutput: { status: 'changes_required', summary: 'Fix' }, resolvedModel: { provider: 'p', model: 'm' } }, 'left/step:0', undefined, 2)]);
  store.merge(projected.rows);
  assert.equal(store.runs.get('left/step:0').executionState, 'completed'); assert.equal(store.runs.get('left/step:0').model, 'p/m');
  assert.equal(store.runs.get('left/step:0').workOutcome, 'changes_required');
});
test('coordinator state is its OWN state, not the single child; native result IDs reconcile scoped snapshot rows', () => {
  const snapshot = { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [{ id: 'root', kind: 'subagent', agent: 'coordinator', state: 'running', children: [{ id: 'child-id', kind: 'step', agent: 'worker', state: 'failed' }] }] };
  const store = new BranchRuns(); store.reset({}, ['root']);
  store.merge(snapshotRows(snapshot, store.anchors).rows);
  assert.equal(store.runs.get('root').executionState, 'running'); assert.equal(store.runs.size, 2);
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  adapter.observe({ toolCallId: 'native-call', args: { tasks: [{ agent: 'worker', task: 'Implement fixture' }] },
    details: { runId: 'root', mode: 'parallel', results: [{ index: 0, runId: 'child-id', agent: 'worker', execution: { status: 'failed' } }] } }, new Set(['native-call']));
  store.merge(snapshotRows(snapshot, store.anchors).rows);
  assert.equal(store.runs.size, 2); assert.equal(store.runs.has('root/child-id'), false); assert.ok(store.runs.has('child-id'));
  adapter.dispose();
});
test('sparse terminal notification cannot freeze a UUID label or unknown role over snapshot metadata', () => {
  const store = new BranchRuns(); store.reset({}, ['run']);
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  adapter.observe({ notification: true, details: { runs: [{ runId: 'run', status: 'completed', durationMs: 189000 }] } }, new Set());
  store.merge(snapshotRows({ kind: 'pi-subagents.async-status-snapshot', version: 1, runs: [{ id: 'run', kind: 'subagent', children: [
    { id: 'step:0', kind: 'step', agent: 'reviewer', label: 'Przegląd', state: 'complete', model: 'p/model', thinking: 'high', activity: { turnCount: 4 } },
  ] }] }, store.anchors, store.runs).rows);
  const row = store.runs.get('run');
  assert.equal(row.label, 'Przegląd'); assert.equal(row.role, 'reviewer');
  assert.equal(row.executionState, 'completed'); assert.equal(row.durationMs, 189000);
  assert.match(prepareRows(store.runs)[0].text, /Przegląd · wynik niedostępny · p\/model · high · 4 turns · 189s/);
  assert.deepEqual(store.counts(), { features: 0, steps: 1, done: 1, incomplete: false });
  adapter.dispose();
});
test('launch coordinator survives an untyped snapshot wrapper and keeps its real child', () => {
  const store = new BranchRuns(); store.reset({});
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  adapter.observe({ toolCallId: 'call', args: { agent: 'coordinator', label: 'Logowanie', planTask: { taskId: 'F1' } }, details: { asyncId: 'feature', mode: 'single', results: [] } }, new Set(['call']));
  store.merge(snapshotRows({ kind: 'pi-subagents.async-status-snapshot', version: 1, runs: [{ id: 'feature', kind: 'subagent', label: 'coordinator', state: 'running', children: [
    { id: 'worker-id', kind: 'step', agent: 'worker', label: 'Implementacja', state: 'failed' },
  ] }] }, store.anchors, store.runs).rows);
  assert.deepEqual(store.counts(), { features: 1, steps: 1, done: 0, incomplete: false });
  assert.equal(store.runs.get('feature').executionState, 'running');
  assert.equal(store.runs.get('feature').featureId, 'F1');
  const rows = prepareRows(store.runs);
  assert.equal(rows[0].text, '󰒍 Logowanie'); assert.match(rows[1].text, /^└─ 󰢻 Implementacja/);
  adapter.dispose();
});
test('parallel launch metadata follows stable result indices rather than completion order', () => {
  const store = new BranchRuns(); store.reset({});
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  adapter.observe({ toolCallId: 'call', args: { tasks: [
    { agent: 'worker', task: 'Implementation', model: 'p/worker' },
    { agent: 'reviewer', task: 'Review', model: 'p/reviewer' },
  ] }, details: { runId: 'group', mode: 'parallel', results: [{ index: 1, agent: 'reviewer', sessionName: 'Check inputs' }, { index: 0, agent: 'worker', sessionName: 'Add inputs' }] } }, new Set(['call']));
  assert.deepEqual(prepareRows(store.runs).map(r => r.id), ['group/step:0', 'group/step:1']);
  assert.equal(store.runs.get('group/step:1').label, 'Check inputs');
  assert.equal(store.runs.get('group/step:1').requestedModel, 'p/reviewer');
  assert.equal(store.runs.get('group/step:0').label, 'Add inputs');
  assert.equal(store.runs.size, 2);
  adapter.dispose();
});
test('structured chain launch validates parallel lanes before binding grouped result indices', () => {
  const store = new BranchRuns(); store.reset({});
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  const details = { runId: 'chain', mode: 'chain', results: [{ index: 1, agent: 'tester' }] }, ids = new Set(['call']);
  adapter.observe({ toolCallId: 'call', args: { chain: [{ agent: 'worker' }, { parallel: [{}] }] }, details }, ids);
  assert.equal(store.anchors.size, 0); assert.equal(store.runs.size, 0);
  adapter.observe({ toolCallId: 'call', args: { chain: [{ agent: 'worker' }, { parallel: [{ agent: 'tester', task: 'Verify', label: 'Verify the result' }] }] }, details }, ids);
  assert.ok(store.anchors.has('chain'));
  assert.equal(store.runs.get('chain/step:1').label, 'Verify the result');
  adapter.dispose();
});
test('async counters are right aligned while header controls remain visible at narrow widths', () => {
  const view = new AsyncView({ terminal: { rows: 20 }, requestRender() {} }, { reducedMotion: true });
  view.update(fixture());
  assert.match(view.render(100)[0], /Async activity 󰁅 ─+ features 2 · steps 6 · 3\/6 done ─╮/);
  assert.match(view.render(30)[0], /Async activity 󰁅/);
  view.dispose();
});
test('saved progress duration is retained without inventing unknown metrics', () => {
  const row = runFields({ progressSummary: { durationMs: 48000 } }, 'run');
  assert.equal(row.durationMs, 48000); assert.equal(row.turns, undefined); assert.equal(row.tokens, undefined);
});
test('RPC subscribes before emit, coalesces invalidations, trailing read, ignores stale response, no idle polling', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const advance = async ms => { await Promise.resolve(); t.mock.timers.tick(ms); await Promise.resolve(); };
  const events = bus(), store = new BranchRuns(); store.reset({ sessionId: 's', leaf: 'left' }, ['left']);
  let requests = 0, held;
  const warnings = [], changed = 'subagent:jobs-changed';
  const invalid = () => { for (const payload of [null, {}, { version: 2 }, { version: '1' }, [{ version: 1 }]]) events.emit(changed, payload); };
  events.on('subagents:rpc:v1:request', r => {
    assert.ok(events.listeners.has(`subagents:rpc:v1:reply:${r.requestId}`));
    const reply = data => events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
    if (r.method === 'ping') reply({ capabilities: { asyncStatusSnapshot: { version: 1 } }, events: { jobsChanged: 'subagent:jobs-changed' } });
    else { requests++; held = reply; if (requests === 1) reply({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [] } }); }
  });
  const adapter = new SubagentsAdapter(events, store, () => {}, { debounceMs: 5, timeoutMs: 100, warning: (_feature, reason) => warnings.push(reason) });
  await adapter.start();
  assert.equal(requests, 1);
  invalid(); await advance(12);
  assert.equal(requests, 1);
  assert.deepEqual(warnings, ['incompatible event or branch activity data; invalid data omitted.']);
  for (let i = 0; i < 10; i++) events.emit(changed, { version: 1 });
  await advance(12); assert.equal(requests, 2);
  events.emit(changed, { version: 1 });
  held({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [] } });
  await advance(12); assert.equal(requests, 3);
  invalid(); assert.equal(adapter.trailing, false);
  assert.equal(warnings.length, 1);
  store.reset({ sessionId: 's', leaf: 'right' }, ['right']);
  held({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [{ id: 'left', kind: 'subagent', agent: 'worker', state: 'complete' }] } });
  await advance(10); assert.equal(store.runs.size, 0);
  const before = requests; await advance(30); assert.equal(requests, before);
  adapter.dispose(); assert.equal(adapter.pending.size, 0); assert.equal(events.listeners.size, 1); // only test RPC server
});
test('missing RPC times out and releases subscriptions; orphan late completion cannot import sibling work', async () => {
  const events = bus(), store = new BranchRuns(); store.reset({}, ['right']);
  const adapter = new SubagentsAdapter(events, store, () => {}, { timeoutMs: 5 });
  await adapter.start(); assert.match([...store.reasons].join(), /unavailable/);
  adapter.observe({ notification: true, details: { runs: [{ runId: 'left', agent: 'worker', status: 'completed' }] } }, new Set());
  assert.equal(store.runs.size, 0); assert.equal(store.anchors.has('left'), false);
  adapter.dispose(); assert.equal(events.listeners.size, 0);
});
test('one animation timer, prepared rows only; hidden/offscreen/idle/reduced-motion/disposal stop it', () => {
  const store = fixture(); let started = 0, stopped = 0, repaint = 0, tick;
  const view = new AsyncView({ terminal: { rows: 8 }, requestRender() { repaint++; } }, { setInterval(fn, ms) { assert.equal(ms, 100); started++; tick = fn; return 42; }, clearInterval() { stopped++; } });
  view.update(store); view.render(80); assert.equal(started, 1);
  const rows = view.rows; tick(); assert.equal(view.rows, rows); assert.ok(repaint);
  view.setVisible(false); assert.equal(stopped, 1);
  view.setVisible(true); assert.equal(started, 2);
  view.offset = 5; view.syncTimer(); assert.equal(stopped, 2);
  view.dispose();
  const reduced = new AsyncView({ terminal: { rows: 20 }, requestRender() {} }, { reducedMotion: true, setInterval() { throw Error('timer forbidden'); } });
  reduced.update(store); reduced.render(80); reduced.dispose();
});

for (const trigger of ['timer', 'update', 'scroll', 'visibility']) test(`a rejected ${trigger} repaint is contained and releases the timer`, async () => {
  const store = fixture();
  let tick, failure = 0, stopped = 0, rejecting = false;
  const view = new AsyncView({ terminal: { rows: 20 }, requestRender() {
    if (rejecting) return Promise.reject(Error('private repaint failure'));
  } }, { setInterval(fn) { tick = fn; return 42; }, clearInterval(id) { assert.equal(id, 42); stopped++; }, onFailure() { failure++; } });
  view.update(store);
  rejecting = true;
  ({ timer: tick, update: () => view.update(store), scroll: () => view.scroll(1), visibility: () => view.setVisible(true) })[trigger]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(failure, 1); assert.equal(stopped, 1);
  assert.deepEqual(view.render(80), []);
  tick(); view.dispose();
  assert.equal(stopped, 1);
});
