import test from 'node:test';
import assert from 'node:assert/strict';
import { exchangeMessage, exchangeReply, exchangeTool } from '../src/transcript/subagent-exchanges.mjs';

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

test('older supervisor requests use their rendered content when no request body was saved', () => {
  const request = { customType: 'subagent_supervisor_request', content: 'Old request', details: { agent: 'worker' } };
  assert.equal(exchangeMessage(request).text, 'Old request');
  assert.equal(exchangeMessage({ ...request, details: { ...request.details, requestBody: true } }), undefined);
});

test('outbound exchange preserves source and distinguishes pending, failed and control calls', () => {
  const args = { agent: 'worker', task: 'Line one\n  indented' };
  assert.deepEqual(exchangeTool('subagent', args), {
    peer: 'worker', text: args.task, body: args.task, resultText: '', headline: 'I have sent the message to worker [pending]',
  });
  assert.match(exchangeTool('subagent', args, { isError: true }).headline, /\[failed\]$/);
  assert.match(exchangeTool('subagent', args, { content: [{ type: 'text', text: 'Still running' }] }, true).headline, /\[pending\]$/);
  assert.equal(exchangeTool('subagent', { ...args, action: 'status' }), undefined);
  for (const content of [[{ type: 'image' }], [null], { type: 'text' }])
    assert.equal(exchangeTool('subagent', args, { content }), undefined);
});
