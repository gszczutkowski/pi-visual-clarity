import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiAdapter } from '../src/pi-adapter.mjs';
import { launchInput, launchMode, snapshotRows } from '../src/async-activity/run-fields.mjs';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { SubagentsAdapter } from '../src/async-activity/subagents-adapter.mjs';
import { exchangeTool } from '../src/transcript/subagent-exchanges.mjs';
import { bus, message } from './helpers.mjs';

// Contract fixtures: pi-subagents 0.91.0 core-tools, async-status-projection and wait-completions.
const snapshot = runs => ({ kind: 'pi-subagents.async-status-snapshot', version: 1, runs });
const result = (agent = 'worker') => ({ index: 0, agent, exitCode: 0, structuredOutput: { status: 'passed', summary: 'Checks passed' } });
function replay(calls) {
  const sm = SessionManager.inMemory(process.cwd());
  for (const [index, { name, args, details }] of calls.entries()) {
    sm.appendMessage(message('', [{ type: 'toolCall', id: `call-${index}`, name, arguments: args }]));
    sm.appendMessage({ role: 'toolResult', toolName: name, toolCallId: `call-${index}`, content: [], timestamp: 1, details });
  }
  const data = new PiAdapter({ sessionManager: sm }), store = new BranchRuns(), events = bus();
  store.reset(data.scope);
  const adapter = new SubagentsAdapter(events, store, () => {}, { launches: data.toolCalls, timeoutMs: 20, debounceMs: 1 });
  for (const envelope of data.envelopes) adapter.observe(envelope, data.toolCalls);
  return { data, store, events, adapter, sm };
}
function server(h, projection, extraEvents = {}) {
  let reads = 0;
  h.events.on('subagents:rpc:v1:request', r => {
    const data = r.method === 'ping' ? { capabilities: { asyncStatusSnapshot: { version: 1 } },
      session: h.data.scope, events: extraEvents } : (reads++, { asyncSnapshot: projection });
    h.events.emit(`subagents:rpc:v1:reply:${r.requestId}`, { version: 1, requestId: r.requestId, success: true, data });
  });
  return () => reads;
}

test('0.91 workflow sources normalize without executing source or reading a file; validation is not a launch', () => {
  for (const args of [{ script: 'throw new Error("must not run")' }, { file: 'missing.js' }, { name: 'review', args: { task: 'Private task' } }, {}]) {
    const before = structuredClone(args), normalized = launchInput('subagent_workflow', { ...args, options: { label: 'Review module', model: 'p/model' } });
    assert.equal(launchMode(normalized), 'workflow');
    assert.equal(normalized.label, 'Review module'); assert.equal(normalized.model, 'p/model');
    assert.deepEqual(args, before);
  }
  assert.equal(launchMode(launchInput('subagent_workflow', { validate: true, script: 'return 1' })), 'management');
  for (const args of [{ script: '' }, { name: 7 }, { script: 'return 1', file: 'x.js' }, { validate: 'false' }, { agent: 'worker' }, { action: 'status' }, { options: [] }])
    assert.equal(launchInput('subagent_workflow', args), undefined);
  for (const args of [{ id: 'old' }, { id: 'old', message: 'Continue', index: 0, options: { fast: false } }])
    assert.equal(launchMode(launchInput('subagent_resume', args)), 'resume');
  for (const args of [{}, { id: 1 }, { id: 'old', index: -1 }, { id: 'old', message: {} }, { id: 'old', action: 'status' }])
    assert.equal(launchInput('subagent_resume', args), undefined);
});

test('0.91 direct workflow, resume and wait replay preserve verdicts, labels and session bytes', t => {
  const calls = [
    { name: 'subagent_workflow', args: { name: 'review', options: { model: 'p/model' } },
      details: { mode: 'workflow', runId: 'flow', results: [{ ...result('reviewer'), runId: 'review', workflowKey: 'check' }] } },
    { name: 'subagent_resume', args: { id: 'prior', message: 'Continue' }, details: { mode: 'single', asyncId: 'resumed', runId: 'resumed', results: [] } },
    { name: 'subagent_wait', args: { id: 'resumed' }, details: { mode: 'management', results: [], completions: [{ runId: 'resumed', mode: 'single', state: 'complete', results: [result()] }] } },
    { name: 'subagent_status', args: { id: 'foreign' }, details: { mode: 'single', runId: 'foreign', results: [result()] } },
    { name: 'subagent_workflow', args: { script: 'return 1', validate: true }, details: { mode: 'workflow', runId: 'validation', results: [result()] } },
  ];
  const before = structuredClone(calls), h = replay(calls), entries = structuredClone(h.sm.getEntries());
  t.after(() => h.adapter.dispose());
  assert.deepEqual([...h.store.runs.keys()], ['review', 'resumed']);
  assert.equal(h.store.runs.get('review').workOutcome, 'passed');
  assert.equal(h.store.runs.get('review').requestedModel, 'p/model');
  assert.equal(h.store.runs.get('resumed').outcomeSource, 'wait');
  assert.equal(h.store.runs.get('resumed').role, 'worker');
  h.data.reset({ sessionManager: h.sm });
  assert.deepEqual(h.sm.getEntries(), entries); assert.deepEqual(calls, before);
});

test('Pi nestedCalls replay supplies only saved launch arguments, never invented nested result IDs', t => {
  const sm = SessionManager.inMemory(process.cwd());
  sm.appendMessage(message('', [{ type: 'toolCall', id: 'script', name: 'codemode', arguments: { code: 'Private source' } }]));
  sm.appendMessage({ role: 'toolResult', toolCallId: 'script', toolName: 'codemode', content: [], timestamp: 1,
    nestedCalls: { complete: false, calls: [
      { id: 'script/1', name: 'subagent_workflow', arguments: { name: 'review' }, status: 'ok' },
      { id: 'script/2', name: 'subagent_resume', status: 'unfinished', argumentsBytes: 9000 },
      { id: 'script', name: 'subagent_workflow', arguments: {}, status: 'ok' },
      null,
    ] } });
  const before = structuredClone(sm.getEntries()), data = new PiAdapter({ sessionManager: sm });
  assert.equal(launchMode(data.toolCalls.get('script/1')), 'workflow');
  assert.equal(data.toolCalls.get('script/2'), undefined);
  assert.equal(data.calls.get('script').name, 'codemode');
  assert.deepEqual(data.envelopes, []);
  const store = new BranchRuns(); store.reset(data.scope);
  const adapter = new SubagentsAdapter(bus(), store, () => {}, { launches: data.toolCalls });
  t.after(() => adapter.dispose());
  assert.equal(store.anchors.size, 0);
  adapter.live('asyncStarted', { sessionId: data.scope.sessionId, mode: 'workflow', id: 'flow', toolCallId: 'script/1' });
  assert.ok(store.anchors.has('flow'));
  data.reset({ sessionManager: sm });
  assert.deepEqual(sm.getEntries(), before);
});

test('0.91 options.chain and parallel tasks keep result indices, child labels and inherited models', t => {
  const chain = [{ agent: 'worker', task: 'Private', label: 'Implement' }, { parallel: [{ agent: 'tester', task: 'Private', label: 'Test' }] }];
  assert.equal(launchMode({ options: { chain } }), 'chain');
  assert.equal(launchMode({ options: { chain: [{}] } }), undefined);
  assert.equal(launchMode({ chain, options: { chain: [{ agent: 'foreign' }] } }), undefined);
  const h = replay([
    { name: 'subagent', args: { model: 'p/default', options: { chain } }, details: { mode: 'chain', runId: 'chain', results: [{ index: 1, agent: 'tester' }, { index: 0, agent: 'worker' }] } },
    { name: 'subagent', args: { model: 'p/default', tasks: [{ agent: 'worker', task: 'Private', label: 'Build' }, { agent: 'tester', task: 'Private', label: 'Verify', model: 'p/test' }] },
      details: { mode: 'workflow', runId: 'parallel', results: [{ index: 1, runId: 'test', agent: 'tester' }, { index: 0, runId: 'build', agent: 'worker' }] } },
  ]);
  t.after(() => h.adapter.dispose());
  assert.equal(h.store.runs.get('chain/step:1').label, 'Test');
  assert.equal(h.store.runs.get('chain/step:0').label, 'Implement');
  assert.equal(h.store.runs.get('chain/step:1').requestedModel, 'p/default');
  assert.equal(h.store.runs.get('build').label, 'Build');
  assert.equal(h.store.runs.get('build').requestedModel, 'p/default');
  assert.equal(h.store.runs.get('test').requestedModel, 'p/test');
  assert.deepEqual([...h.store.runs.keys()], ['chain/step:0', 'chain/step:1', 'build', 'test']);
});

test('0.91 live workflow arguments, no-args terminal result and wait match replay', t => {
  const h = replay([{ name: 'subagent_workflow', args: { script: 'return 1', options: { model: 'p/original' } }, details: undefined }]);
  t.after(() => h.adapter.dispose());
  const call = h.data.calls.get('call-0');
  h.data.remember(call, { ...call.arguments, options: { model: 'p/live' } });
  const details = { runId: 'live', mode: 'workflow', results: [{ ...result(), runId: 'child', workflowKey: 'build' }] };
  const partial = h.data.toolEnvelope('call-0', details, { ...call.arguments, options: { model: 'p/live' } }, true);
  h.adapter.observe(partial, h.data.toolCalls);
  assert.equal(h.store.runs.get('child').workOutcome, undefined);
  h.adapter.observe(h.data.toolEnvelope('call-0', details), h.data.toolCalls);
  assert.equal(h.store.runs.get('child').requestedModel, 'p/live');
  assert.equal(h.store.runs.get('child').workOutcome, 'passed');
  assert.equal(h.data.toolEnvelope('foreign', details), undefined);
  assert.equal(h.data.toolEnvelope('call-0', details, { validate: true }).args, undefined);
});

test('0.91 async workflow start before its receipt binds only an exact current-branch launch', async t => {
  const h = replay([{ name: 'subagent_workflow', args: { name: 'review' } }]);
  t.after(() => h.adapter.dispose());
  server(h, snapshot([]), { asyncStarted: 'subagent:async-started' });
  await h.adapter.start();
  const event = { sessionId: h.data.scope.sessionId, mode: 'workflow', id: 'flow', toolCallId: 'call-0' };
  h.events.emit('subagent:async-started', { ...event, sessionId: 'sibling' });
  h.events.emit('subagent:async-started', { ...event, toolCallId: 'foreign' });
  assert.equal(h.store.anchors.size, 0);
  h.events.emit('subagent:async-started', event);
  assert.ok(h.store.anchors.has('flow')); assert.equal(h.adapter.modes.get('flow'), 'workflow');
});

test('0.91 step.runId upgrades a keyed row, reparents descendants and keeps one terminal child across snapshots', async t => {
  const projection = snapshot([{ id: 'flow', kind: 'workflow', children: [{ id: 'build', kind: 'step', agent: 'worker', state: 'running' }] }]);
  const h = replay([{ name: 'subagent_workflow', args: { file: 'missing.js' }, details: { mode: 'workflow', asyncId: 'flow', runId: 'flow', results: [] } }]);
  t.after(() => h.adapter.dispose());
  server(h, projection); await h.adapter.start();
  assert.ok(h.store.runs.has('flow/build'));
  h.store.merge([{ id: 'grandchild', role: 'tester', parentId: 'flow/build' }]);
  Object.assign(projection.runs[0].children[0], { runId: 'child', state: 'complete' });
  await h.adapter.refresh();
  assert.equal(h.store.aliases.get('flow/build'), 'child');
  assert.equal(h.store.runs.has('flow/build'), false);
  assert.equal(h.store.runs.get('grandchild').parentId, 'child');
  assert.equal(h.store.runs.get('child').executionState, 'complete');
  assert.equal(h.store.runs.get('child').workOutcome, undefined);
  h.adapter.observe({ notification: true, details: { completions: [{ runId: 'child', mode: 'single', results: [result()] }] } }, h.data.toolCalls);
  delete projection.runs[0].children[0].runId;
  projection.runs[0].children[0].state = 'running';
  await h.adapter.refresh();
  assert.equal(h.store.runs.get('child').workOutcome, 'passed');
  assert.equal(h.store.runs.get('child').executionState, 'completed');
  assert.equal(h.store.runs.size, 2);
});

test('0.91 snapshot native IDs cannot swallow a self step, bind foreign roots or downgrade an ambiguous retry', async t => {
  const tree = { id: 'flow', kind: 'workflow', children: [{ id: 'build', kind: 'step', runId: 'first', agent: 'worker', state: 'complete' }] };
  const projection = snapshot([tree, { id: 'foreign', kind: 'workflow', children: [{ id: 'build', kind: 'step', runId: 'unrelated', agent: 'worker' }] }]);
  const h = replay([{ name: 'subagent_workflow', args: {}, details: { mode: 'workflow', runId: 'flow' } }]);
  t.after(() => h.adapter.dispose());
  server(h, projection); await h.adapter.start();
  tree.children[0].runId = 'retry'; await h.adapter.refresh(); await h.adapter.refresh();
  assert.deepEqual([...h.store.runs.keys()], ['first', 'retry']);
  assert.equal(h.store.aliases.get('flow/build'), null);
  assert.ok(h.store.reasons.has('ambiguous stage identity'));
  assert.equal(h.store.anchors.has('unrelated'), false);
  const own = snapshotRows(snapshot([{ id: 'owner', kind: 'subagent', agent: 'worker', children: [
    { id: 'step:0', kind: 'step', runId: 'other', agent: 'worker' },
  ] }]), new Set(['owner']), new Map(), new Map([['owner', 'single']]));
  assert.deepEqual(own.rows.map(row => row.id), ['owner', 'other']);
  assert.equal(own.rows[1].parentId, 'owner');
});

test('0.91 malformed explicit snapshot runId is rejected without a local-ID fallback or an alias', () => {
  for (const runId of [undefined, null, '', 'unavailable', 'step:0', {}, 42, 'flow']) {
    const projection = snapshot([{ id: 'flow', kind: 'workflow', children: [{ id: 'build', kind: 'step', runId, agent: 'worker', state: 'complete' }] }]);
    const parsed = snapshotRows(projection, new Set(['flow']));
    assert.equal(parsed.incompatible, true); assert.deepEqual(parsed.rows, []); assert.deepEqual(parsed.aliases, []);
  }
});

test('0.91 advertised process termination refreshes status but never establishes outcome or admits an orphan', async t => {
  const projection = snapshot([{ id: 'run', kind: 'subagent', children: [{ id: 'step:0', kind: 'step', agent: 'worker', state: 'running' }] }]);
  const h = replay([{ name: 'subagent', args: { agent: 'worker' }, details: { mode: 'single', asyncId: 'run', runId: 'run' } }]);
  t.after(() => h.adapter.dispose());
  const reads = server(h, projection, { processTerminal: 'subagent:process-terminal' });
  await h.adapter.start();
  h.events.emit('subagent:process-terminal', { version: 1, runId: 'foreign', state: 'observed' });
  assert.equal(h.adapter.debounce, undefined);
  for (const event of [null, { version: 2, runId: 'run' }, { version: 1, runId: null }]) h.events.emit('subagent:process-terminal', event);
  assert.equal(h.adapter.debounce, undefined);
  h.events.emit('subagent:process-terminal', { version: 1, runId: 'run', state: 'observed' });
  assert.ok(h.adapter.debounce);
  assert.equal(h.store.runs.get('run').executionState, 'running');
  assert.equal(h.store.runs.get('run').workOutcome, undefined);
  projection.runs[0].state = 'complete';
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(reads(), 2); assert.equal(h.store.runs.get('run').executionState, 'complete');
  assert.equal(h.store.runs.get('run').workOutcome, undefined);
  h.adapter.dispose(); assert.equal(h.events.listeners.size, 1);
});

test('0.91 steer and resume retain text exchanges; reply journal owns supervisor replies and controls stay native', () => {
  for (const name of ['subagent_steer', 'subagent_resume']) {
    const args = { id: 'run', message: 'Keep\n  indentation' };
    assert.equal(exchangeTool(name, args).text, args.message);
    assert.match(exchangeTool(name, args, { isError: true }).headline, /\[failed\]/);
    assert.equal(exchangeTool(name, args, { content: [{ type: 'image' }] }), undefined);
  }
  for (const name of ['subagent_status', 'subagent_stop', 'subagent_wait', 'subagent_reply'])
    assert.equal(exchangeTool(name, { id: 'run', message: 'No synthetic message' }), undefined);
});

test('published pi-subagents 0.91.0 producer contracts agree with launch, snapshot and wait fixtures', {
  skip: process.env.PI_TEST_SUBAGENTS ? false : 'Set PI_TEST_SUBAGENTS to an isolated npm pi-subagents 0.91.0 directory',
}, async t => {
  const root = process.env.PI_TEST_SUBAGENTS;
  assert.equal(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version, '0.91.0');
  const load = path => import(pathToFileURL(join(root, 'src', path)).href);
  // Pure producers only: never import the extension entry, register tools or launch Pi/children.
  const { coreFronts } = await load('extension/core-tools.js');
  const { buildAsyncStatusSnapshot } = await load('runs/background/async-status-snapshot.js');
  const { toWaitCompletion } = await load('runs/background/wait-completions.js');
  const fronts = coreFronts(), workflow = fronts.find(f => f.name === 'subagent_workflow');
  for (const args of [{ script: 'return 1' }, { file: 'check.js' }, { name: 'review' }, {}, { validate: true, script: 'return 1' }]) {
    const expected = workflow.call(args);
    // The executor accepts an omitted action, not an explicit undefined field.
    const flat = Object.fromEntries(Object.entries(expected).filter(([, value]) => value !== undefined));
    assert.equal(launchMode(launchInput('subagent_workflow', args)), launchMode(flat));
  }
  const launch = fronts.find(f => f.name === 'subagent');
  assert.equal(launch.call({ tasks: [{ agent: 'worker', task: 'Private' }] }).workflow, 'parallel');
  const chain = [{ agent: 'worker', task: 'Private' }];
  const withoutScripts = coreFronts({ disabled: { features: new Set(['workflow-scripts']) } }).find(f => f.name === 'subagent');
  assert.equal(launchMode(withoutScripts.call({ options: { chain } })), launchMode({ options: { chain } }));
  assert.equal(fronts.find(f => f.name === 'subagent_wait').call({ id: 'child' }).action, 'wait');
  const projection = buildAsyncStatusSnapshot([
    { asyncId: 'flow', mode: 'workflow', agents: ['worker'], status: 'running', steps: [{ workflowKey: 'build', runId: 'child', agent: 'worker', status: 'running' }] },
    { asyncId: 'child', mode: 'single', parentWorkflowRunId: 'flow', workflowKey: 'build', agents: ['worker'], status: 'complete',
      steps: [{ agent: 'worker', status: 'complete', model: 'p/model:high', turnCount: 2 }] },
  ]);
  assert.equal(projection.runs[0].children[0].runId, 'child');
  const h = replay([{ name: 'subagent_workflow', args: {}, details: { mode: 'workflow', asyncId: 'flow', runId: 'flow' } }]);
  t.after(() => h.adapter.dispose());
  server(h, projection); await h.adapter.start();
  const completion = toWaitCompletion({ mode: 'single', state: 'complete', agent: 'worker', results: [result()] }, 'child');
  h.adapter.observe({ notification: true, details: { completions: [completion] } }, h.data.toolCalls);
  assert.deepEqual([...h.store.runs.keys()], ['child']);
  assert.equal(h.store.runs.get('child').requestedModel, 'p/model');
  assert.equal(h.store.runs.get('child').thinking, 'high');
  assert.equal(h.store.runs.get('child').workOutcome, 'passed');
  assert.equal(h.store.runs.get('child').outcomeSource, 'wait');
});
