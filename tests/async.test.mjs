import test from 'node:test';
import assert from 'node:assert/strict';
import { BranchRuns } from '../src/presentation.mjs';
import { runFields, SubagentsAdapter, snapshotRows } from '../src/subagents-adapter.mjs';
import { AsyncView, stateLabel, prepareRows } from '../src/async-view.mjs';
import { bus } from './helpers.mjs';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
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
  assert.match(prepareRows(new Map([['r', row]]))[0].text, /own\/actual · requested launch-model.*acceptance: rejected/);
  assert.equal(runFields({ model: 'launch-only', exitCode: 0 }, 'x').model, undefined);
  assert.equal(runFields({ exitCode: 0, finalOutput: 'complete' }, 'x').workOutcome, undefined);
  assert.equal(stateLabel({ executionState: 'completed', parentId: 'p' }).explanation, 'wynik nieodnotowany');
  assert.equal(stateLabel({ executionState: 'detached' }).symbol, '?');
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
  adapter.observe({ toolCallId: 'native-call', details: { runId: 'root', mode: 'parallel', results: [{ index: 0, runId: 'child-id', agent: 'worker', execution: { status: 'failed' } }] } }, new Set(['native-call']));
  store.merge(snapshotRows(snapshot, store.anchors).rows);
  assert.equal(store.runs.size, 2); assert.equal(store.runs.has('root/child-id'), false); assert.ok(store.runs.has('child-id'));
  adapter.dispose();
});
test('RPC subscribes before emit, coalesces invalidations, trailing read, ignores stale response, no idle polling', async () => {
  const events = bus(), store = new BranchRuns(); store.reset({ sessionId: 's', leaf: 'left' }, ['left']);
  let requests = 0, held;
  events.on('subagents:rpc:v1:request', r => {
    assert.ok(events.listeners.has(`subagents:rpc:v1:reply:${r.requestId}`));
    const reply = data => events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
    if (r.method === 'ping') reply({ capabilities: { asyncStatusSnapshot: { version: 1 } }, events: { jobsChanged: 'subagent:jobs-changed' } });
    else { requests++; held = reply; if (requests === 1) reply({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [] } }); }
  });
  const adapter = new SubagentsAdapter(events, store, () => {}, { debounceMs: 5, timeoutMs: 100 }); await adapter.start();
  assert.equal(requests, 1);
  for (let i = 0; i < 10; i++) events.emit('subagent:jobs-changed', {});
  await delay(12); assert.equal(requests, 2);
  events.emit('subagent:jobs-changed', {});
  held({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [] } });
  await delay(12); assert.equal(requests, 3);
  store.reset({ sessionId: 's', leaf: 'right' }, ['right']);
  held({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: [{ id: 'left', kind: 'subagent', agent: 'worker', state: 'complete' }] } });
  await delay(10); assert.equal(store.runs.size, 0);
  const before = requests; await delay(30); assert.equal(requests, before);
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
