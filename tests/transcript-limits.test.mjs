import test from 'node:test';
import assert from 'node:assert/strict';
import { AssistantMessageComponent } from '@earendil-works/pi-coding-agent';
import { harness, message } from './helpers.mjs';
import { mountTranscript } from '../src/transcript/ui-bridge.mjs';
const call = { type: 'toolCall', id: 'tool', name: 'read', arguments: {} };
test('error chronology survives further text in the SAME streamed native row, starts collapsed even with global expansion', () => {
  const h = harness(); h.expand(true);
  const row = new AssistantMessageComponent(message('Comment A', [call])); h.chat.addChild(row);
  const bridge = h.mount(); bridge.setBusy(true);
  bridge.savedError({ text: 'EPERM', path: 'actual.log', stack: 'SECRET_STACK_DETAIL' });
  row.updateContent(message('Comment A\n\nComment B', [call]), true);
  const output = h.paint();
  assert.ok(output.indexOf('Comment A') < output.indexOf('Pi error'));
  assert.ok(output.indexOf('Pi error') < output.indexOf('Comment B'));
  assert.equal(output.match(/Comment A/g)?.length, 1); assert.doesNotMatch(output, /SECRET_STACK_DETAIL/);
  bridge.dispose();
});
test('busy process output with NO open activity group is file-only; interruption policy remains native', () => {
  const h = harness();
  h.chat.addChild(new AssistantMessageComponent(message('Candidate answer')));
  const bridge = h.mount(); bridge.setBusy(true); bridge.savedError({ text: 'unattached', path: 'actual.log' });
  assert.doesNotMatch(h.paint(), /Pi error/);
  const interrupted = message('Partial answer'); interrupted.stopReason = 'aborted';
  h.chat.clear(); h.chat.addChild(new AssistantMessageComponent(interrupted));
  assert.match(h.paint(), /Operation aborted/); assert.doesNotMatch(h.paint(), /Agent answer/); bridge.dispose();
});
test('provided reasoning is separate from answer; redacted payloads/signatures and synthetic Thinking labels never render', () => {
  const h = harness();
  const raw = message('Answer only');
  raw.content.unshift({ type: 'thinking', thinking: 'Visible reasoning' }, { type: 'thinking', thinking: 'REDACTED_SECRET', redacted: true, thinkingSignature: 'SIGNATURE_SECRET' });
  h.chat.addChild(new AssistantMessageComponent(raw)); const bridge = h.mount();
  assert.match(h.paint(), /Visible reasoning/); assert.doesNotMatch(h.paint(), /REDACTED_SECRET|SIGNATURE_SECRET|Thinking/);
  bridge.dispose();
  h.chat.clear(); h.chat.addChild(new AssistantMessageComponent(raw, true)); const hidden = h.mount();
  assert.doesNotMatch(h.paint(), /Visible reasoning|REDACTED_SECRET|SIGNATURE_SECRET|Thinking/); hidden.dispose();
});
test('foreign transcript ownership is respected before and after mount; regular-mode mouse not intercepted', () => {
  const h = harness(); const native = h.chat.render;
  const foreign = function(width) { return native.call(this, width); };
  h.chat.render = foreign; assert.equal(h.mount(), undefined); assert.equal(h.chat.render, foreign);
  h.chat.render = native; const bridge = h.mount(); const wrapped = h.chat.render;
  h.chat.render = function(width) { return wrapped.call(this, width); };
  const later = h.chat.render; bridge.dispose(); assert.equal(h.chat.render, later);
  h.chat.render = native;
  const regular = h.mount(); h.tui.mode = 'regular'; assert.equal(h.chat.handleMouse({ type: 'click', button: 'left', x: 20, y: 0, width: 80 }), undefined); regular.dispose();
});
