import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiAdapter } from '../src/pi-adapter.mjs';
import { BranchRuns } from '../src/presentation.mjs';
import { SubagentsAdapter, snapshotRows } from '../src/subagents-adapter.mjs';
import { bus, message } from './helpers.mjs';

test('real Pi in-memory SessionManager sibling tree: identical labels, custom_message replay, no history/context mutation', () => {
  const sm = SessionManager.inMemory(process.cwd());
  const root = sm.appendMessage({ role: 'user', content: 'Shared root', timestamp: 1 });
  const add = side => {
    sm.appendMessage(message('Identical heading', [{ type: 'toolCall', id: `${side}-call`, name: 'subagent', arguments: { agent: 'worker', task: 'Identical label' } }]));
    sm.appendMessage({ role: 'toolResult', toolName: 'subagent', toolCallId: `${side}-call`, content: [], timestamp: 2, isError: false, details: { asyncId: `${side}-run`, results: [] } });
    return sm.appendCustomMessageEntry('subagent-notify', 'Identical completion', true, { runs: [{ runId: `${side}-run`, agent: 'worker', status: 'completed', durationMs: 2000 }] });
  };
  const left = add('left'); sm.branch(root); const right = add('right');
  assert.equal(sm.getChildren(root).length, 2); assert.equal(sm.getSessionFile(), undefined);
  const before = structuredClone(sm.getEntries());
  const store = new BranchRuns();
  const snapshot = { kind: 'pi-subagents.async-status-snapshot', version: 1, omitted: {}, runs: ['left', 'right'].map(side => ({ id: `${side}-run`, kind: 'subagent', label: 'Identical label', children: [{ id: 'step:0', kind: 'step', agent: 'worker', state: 'complete' }] })) };
  let stale;
  for (const [leaf, expected] of [[left, 'left-run'], [right, 'right-run'], [left, 'left-run']]) {
    sm.branch(leaf); const contextBefore = structuredClone(sm.buildSessionContext());
    const data = new PiAdapter({ sessionManager: sm });
    const generation = store.reset(data.scope);
    const adapter = new SubagentsAdapter(bus(), store, () => {});
    for (const envelope of data.envelopes.filter(e => !e.notification)) adapter.observe(envelope, data.toolCalls);
    for (const envelope of data.envelopes.filter(e => e.notification)) adapter.observe(envelope, data.toolCalls);
    store.merge(snapshotRows(snapshot, store.anchors).rows);
    assert.deepEqual([...store.runs.keys()], [expected]); assert.equal(store.runs.get(expected).durationMs, 2000);
    if (stale) assert.equal(store.merge([{ id: 'stale-run' }], stale), false);
    stale = generation; adapter.dispose();
    assert.deepEqual(sm.buildSessionContext(), contextBefore);
  }
  assert.deepEqual(sm.getEntries(), before);
});
test('run-scoped nested foreground history reconstructs real parent links and native IDs without files', () => {
  const store = new BranchRuns(); store.reset({});
  const adapter = new SubagentsAdapter(bus(), store, () => {});
  adapter.observe({ toolCallId: 'native-call', details: { runId: 'feature', mode: 'single', results: [{ index: 0, agent: 'coordinator', execution: { status: 'running' }, children: [
    { id: 'worker-run', parentRunId: 'feature', mode: 'single', steps: [{ agent: 'worker', status: 'completed', sessionName: 'Implementation' }] },
    { id: 'review-run', parentRunId: 'feature', mode: 'single', steps: [{ agent: 'reviewer', status: 'running' }] },
  ] }] } }, new Set(['native-call']));
  assert.deepEqual(store.counts(), { features: 1, steps: 2, done: 1, incomplete: false });
  assert.equal(store.runs.get('review-run').parentId, 'feature');
  adapter.dispose();
});
