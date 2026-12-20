import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BranchRuns } from '../src/async-activity/branch-runs.mjs';
import { SubagentsAdapter } from '../src/async-activity/subagents-adapter.mjs';
import { nestedResult } from '../src/async-activity/nested-results.mjs';
import { prepareRows } from '../src/async-activity/async-view.mjs';
import { bus } from './helpers.mjs';

const parent = randomUUID(), worker = randomUUID(), reviewer = randomUUID(), retry = randomUUID();
const session = resolve('tests/.tmp/branch.jsonl');
async function fixture(t) {
  await mkdir('tests/.tmp', { recursive: true });
  const root = await mkdtemp(resolve('tests/.tmp/nested-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'async-subagent-results', 'nested', parent);
  await mkdir(folder, { recursive: true });
  const payload = (id, agent, status, summary) => ({ lifecycleArtifactVersion: 3, id, mode: 'single', agent, state: 'complete',
    asyncDir: join(root, 'nested-subagent-runs', parent, id), sessionId: join(session.slice(0, -6), parent, 'run-0', 'session.jsonl'),
    results: [{ agent, sessionName: `${agent}: Task`, structuredOutput: { status, summary }, output: 'Never use this text' }] });
  const save = data => writeFile(join(folder, `${data.id}.json`), JSON.stringify(data));
  return { root, folder, asyncDir: join(root, 'async-subagent-runs', parent), save, payload };
}
function observe(t, dir, readNested) {
  const store = new BranchRuns(); store.reset({ sessionFile: session });
  const adapter = new SubagentsAdapter(bus(), store, () => {}, { readNested });
  t.after(() => adapter.dispose());
  adapter.observe({ toolCallId: 'launch', args: { agent: 'coordinator', label: 'Feature' },
    details: { mode: 'single', runId: parent, asyncId: parent, asyncDir: dir, results: [] } }, new Set(['launch']));
  const own = { kind: 'step', id: 'step:0', agent: 'coordinator', state: 'running', label: 'Feature', children: [] };
  const node = { kind: 'subagent', id: parent, state: 'running', children: [own] };
  adapter.request = async () => ({ asyncSnapshot: { kind: 'pi-subagents.async-status-snapshot', version: 1, runs: [node] } });
  return { adapter, store, node, own };
}
function child(id, agent, state) {
  return { kind: 'subagent', id, state, children: [{ kind: 'step', id: 'step:0', agent, label: agent, state }] };
}

test('single receipt reconciles self projections beside real lanes without swallowing a nested coordinator', async t => {
  const { adapter, store, node, own } = observe(t, 'unused');
  await adapter.refresh();
  const lane = { kind: 'step', id: 'distinct-lane', agent: 'worker', state: 'complete' };
  node.children.unshift(lane); await adapter.refresh();
  assert.deepEqual(store.counts(), { features: 1, steps: 1, done: 1, incomplete: false });
  node.children.push({ ...own, id: parent, children: [child('other', 'coordinator', 'running')] });
  await adapter.refresh();
  assert.deepEqual(prepareRows(store.runs).map(r => r.id), [parent, `${parent}/distinct-lane`, 'other']);
  assert.equal(store.runs.get('other').parentId, parent);
  assert.equal(store.counts().features, 2);
});

test('v1 repeated nested tree: worker verdict, late review and separate running retry; no scans or repeated successful reads', async t => {
  const { root, asyncDir, payload, save } = await fixture(t);
  const reads = [];
  const { adapter, store, node, own } = observe(t, asyncDir, (...args) => {
    const pending = nestedResult(...args, root); reads.push(pending); return pending;
  });
  const update = async (...children) => {
    own.children = children; node.children = [own, ...structuredClone(children)];
    await adapter.refresh(); await Promise.all(reads);
  };
  const done = child(worker, 'worker', 'complete'), review = child(reviewer, 'reviewer', 'complete');
  await update(child(worker, 'worker', 'running')); assert.equal(reads.length, 0);
  await save(payload(worker, 'worker', 'complete', `Added validation. HEAD ${'a'.repeat(40)}`));
  await update(done, review);
  assert.deepEqual(prepareRows(store.runs).map(r => r.symbol), ['◐', '', '?']);
  assert.equal(store.runs.get(worker).explanation, 'Added validation.');
  assert.equal(store.runs.get(worker).outcomeSource, 'nested-result');
  await save(payload(reviewer, 'reviewer', 'changes_required', 'Missing validation. More in src/private.js'));
  await update(done, review, child(retry, 'worker', 'running'));
  assert.deepEqual(store.counts(), { features: 1, steps: 3, done: 2, incomplete: false });
  assert.deepEqual(prepareRows(store.runs).map(r => r.symbol), ['◐', '', '󰝶', '◐']);
  assert.equal(store.runs.get(reviewer).explanation, 'Missing validation.');
  assert.equal(reads.length, 3);
  await save({ ...payload(retry, 'worker'), state: 'failed', timedOut: true, results: [{ agent: 'worker' }] });
  await update(done, review, child(retry, 'worker', 'failed'));
  assert.match(prepareRows(store.runs).at(-1).text, /przekroczono limit czasu/);
  assert.equal(reads.length, 4);
  assert.doesNotMatch(JSON.stringify([...store.runs]), /Never use|private\.js|HEAD/);
});

test('nested fallback refuses mismatched ownership, wrong type, partial reports and oversized or malformed files', async t => {
  const { root, folder, asyncDir, payload, save } = await fixture(t);
  const valid = payload(worker, 'worker', 'complete', 'Done');
  const row = { id: worker, parentId: parent, role: 'worker', executionState: 'complete' };
  const read = () => nestedResult(row, asyncDir, session, root);
  for (const change of [{ lifecycleArtifactVersion: 2 }, { sessionId: session }, { asyncDir: 'elsewhere' }, { agent: 'tester' },
    { parentRunId: reviewer }, { runId: retry },
    { mode: 'chain' }, { state: 'running' }, { results: [...valid.results, ...valid.results] }, { outputPartial: true }]) {
    await save({ ...valid, ...change }); assert.equal(await read(), undefined);
  }
  for (const change of [{ runId: reviewer }, { structuredOutputFailed: true }, { outputPartial: true }, { structuredOutput: { status: 'passed' } }]) {
    await save({ ...valid, results: [{ ...valid.results[0], ...change }] }); assert.equal((await read())?.workOutcome, undefined);
  }
  await save(valid);
  assert.equal(await nestedResult(row, 'unexpected', session, root), undefined);
  assert.equal(await nestedResult(row, asyncDir, session + '.jsonl', root), undefined);
  assert.equal(await nestedResult({ ...row, role: 'tester' }, asyncDir, session, root), undefined);
  for (const body of ['{', JSON.stringify({ ...valid, id: reviewer }), JSON.stringify({ ...valid, extra: 'x'.repeat(256 * 1024) })]) {
    await writeFile(join(folder, `${worker}.json`), body); assert.equal(await read(), undefined);
  }
});

for (const flag of ['outputPartial', 'structuredOutputFailed']) {
  test(`${flag}: nested artifacts distinguish absent, false, true and malformed flags at both levels`, async t => {
    const { root, asyncDir, payload, save } = await fixture(t);
    const row = { id: worker, parentId: parent, role: 'worker', executionState: 'complete' };
    for (const outer of [true, false]) for (const value of [undefined, false, true, null, 0, '', 'false', 'true', [], {}]) {
      const valid = { ...payload(worker, 'worker', 'passed', 'Tests passed'), durationMs: 1200 };
      const [result] = valid.results;
      Object.assign(result, { usage: { input: 7, output: 7, turns: 2 }, durationMs: 'not a duration', timedOut: true });
      (outer ? valid : result)[flag] = value;
      await save(valid);
      const warnings = [];
      const fields = await nestedResult(row, asyncDir, session, root, () => warnings.push('invalid flag'));
      if (outer && value === true) assert.equal(fields, undefined);
      else {
        assert.equal(fields.workOutcome, value === undefined || value === false ? 'passed' : undefined);
        assert.equal(fields.acceptance, undefined);
        assert.equal(fields.label, 'worker: Task');
        assert.equal(fields.timedOut, true);
        assert.deepEqual([fields.tokens, fields.turns, fields.durationMs], [14, 2, 1200]);
      }
      assert.equal(warnings.length, value === undefined || typeof value === 'boolean' ? 0 : 1);
    }
  });
}

test('partial nested artifacts leave already verified execution and metrics intact', async t => {
  const { root, asyncDir, payload, save } = await fixture(t);
  const reads = [];
  const { adapter, store, own } = observe(t, asyncDir, (...args) => {
    const pending = nestedResult(...args, root); reads.push(pending); return pending;
  });
  const done = child(worker, 'worker', 'complete');
  done.children[0].activity = { durationMs: 800, tokens: 10, turnCount: 2 };
  own.children.push(done);
  await save({ ...payload(worker, 'worker', 'passed', 'Not the final report'), outputPartial: true });
  await adapter.refresh(); await Promise.all(reads);
  const row = store.runs.get(worker);
  assert.deepEqual([row.executionState, row.durationMs, row.tokens, row.turns], ['complete', 800, 10, 2]);
  assert.equal(row.workOutcome, undefined);
});

test('a late receipt admits a previously observed result only for the legacy observer', async t => {
  for (const enriched of [true, false]) {
    let reads = 0;
    const { adapter, own } = observe(t, undefined, async () => { reads++; });
    adapter.enriched = enriched;
    own.children.push(child(worker, 'worker', 'complete'));
    await adapter.refresh(); assert.equal(reads, 0);
    adapter.observe({ toolCallId: 'launch', args: { agent: 'coordinator' },
      details: { mode: 'single', asyncId: parent, runId: parent, asyncDir: 'receipt' } }, new Set(['launch']));
    assert.equal(reads, enriched ? 0 : 1);
    for (let i = 0; i < 5; i++) await adapter.refresh();
    assert.equal(reads, enriched ? 0 : 2);
  }
});

test('a stale disk read cannot follow a branch switch or overwrite a better report', async t => {
  for (const reset of [true, false]) {
    const { promise, resolve } = Promise.withResolvers();
    const { adapter, store, own } = observe(t, 'receipt', () => promise);
    own.children.push(child(worker, 'worker', 'complete')); await adapter.refresh();
    if (reset) store.reset({ sessionId: 'other' });
    else store.merge([{ id: worker, workOutcome: 'blocked', outcomeRank: 4 }]);
    resolve({ id: worker, parentId: parent, workOutcome: 'complete', outcomeRank: 2 }); await promise;
    assert.equal(store.runs.get(worker)?.workOutcome, reset ? undefined : 'blocked');
  }
});

test('a rejected detached nested read does not escape or erase terminal branch evidence', async t => {
  const { promise, reject } = Promise.withResolvers();
  const { adapter, store, own } = observe(t, 'receipt', () => promise);
  const warnings = [];
  adapter.warn = reason => warnings.push(reason);
  own.children.push(child(worker, 'worker', 'complete'));
  await adapter.refresh();
  reject(Error('private nested read failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(warnings, ['nested result read failed; prior evidence retained.']);
  assert.equal(store.runs.get(worker).executionState, 'complete');
  assert.equal(store.runs.get(worker).workOutcome, undefined);
});
