import test from 'node:test';
import assert from 'node:assert/strict';
import { exchangeReply, exchangeTool } from '../src/transcript/subagent-exchanges.mjs';

test('only identified supervisor replies replace native journal entries', () => {
  const data = { agent: 'worker', runId: 'run', requestId: 'request', message: 'Keep going' };
  assert.deepEqual(exchangeReply({ customType: 'subagent_supervisor_reply', data }), {
    peer: 'worker', text: 'Keep going', body: 'Request: request\nRun: run\n\nKeep going', headline: 'reply sent to worker',
  });
  assert.equal(exchangeReply({ customType: 'subagent_supervisor_reply', data: { ...data, childIndex: 0, childTarget: 'child' } }).body,
    'Request: request\nRun: run\nChild index: 0\nChild target: child\n\nKeep going');
  for (const invalid of [{ childIndex: -1 }, { childIndex: '0' }, { childTarget: {} }])
    assert.equal(exchangeReply({ customType: 'subagent_supervisor_reply', data: { ...data, ...invalid } }), undefined);
  assert.equal(exchangeReply({ customType: 'other', data }), undefined);
  assert.equal(exchangeReply({ customType: 'subagent_supervisor_reply', data: { ...data, requestId: null } }), undefined);
});

test('outbound exchange preserves source and distinguishes pending, failed and control calls', () => {
  const args = { agent: 'worker', task: 'Line one\n  indented' };
  assert.deepEqual(exchangeTool('subagent', args), {
    peer: 'worker', text: args.task, headline: 'I have sent the message to worker [pending]',
  });
  assert.match(exchangeTool('subagent', args, { isError: true }).headline, /\[failed\]$/);
  assert.equal(exchangeTool('subagent', { ...args, action: 'status' }), undefined);
});
