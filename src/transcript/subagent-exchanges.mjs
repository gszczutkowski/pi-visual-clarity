import { sourceText } from '../pi-adapter.mjs';

// Known envelopes only; foreign payloads retain the native renderer.
export function exchangeMessage(m) {
  const d = m.details;
  if (!d || typeof d !== 'object') return;
  const text = m.customType === 'subagent_ping' && typeof d.message === 'string' ? d.message : sourceText(m.content);
  let peer, headline;
  if (['subagent_result', 'subagent_ping'].includes(m.customType) && typeof d.name === 'string') {
    peer = d.name; headline = `I have received message from ${peer}`;
  } else if (m.customType === 'subagent_supervisor_request' && typeof d.agent === 'string'
    && [undefined, 'need_decision', 'interview_request', 'progress_update'].includes(d.reason)
    && ['id', 'requestId', 'runId', 'requestBody', 'replyHint', 'childTarget'].every(k => d[k] === undefined || typeof d[k] === 'string')
    && (d.expectsReply === undefined || typeof d.expectsReply === 'boolean')) {
    peer = d.agent; headline = `${peer} ${d.reason === 'progress_update' ? 'sent a progress update' : d.reason === 'interview_request' ? 'asks for structured answers' : 'needs a decision'}`;
  } else if (m.customType === 'subagent_control_notice' && typeof d.event?.agent === 'string' && ['needs_attention', 'active_long_running'].includes(d.event.type)) {
    peer = d.event.agent; headline = `${peer} ${d.event.type.replaceAll('_', ' ')}`;
  } else if (m.customType === 'subagent-notify' && d.runs?.length === 1 && typeof d.runs[0]?.agent === 'string' && ['completed', 'failed', 'paused', 'stopped'].includes(d.runs[0].status)) {
    peer = d.runs[0].agent; headline = `${peer} ${d.runs[0].status}`;
  }
  if (peer && text) return {
    text: m.customType === 'subagent_supervisor_request' ? d.requestBody ?? text : text,
    body: text, peer, headline,
  };
}

export function exchangeReply(entry) {
  if (entry?.customType !== 'subagent_supervisor_reply') return;
  const data = entry.data;
  if (typeof data?.message !== 'string' || typeof data.agent !== 'string'
    || typeof data.runId !== 'string' || typeof data.requestId !== 'string') return;
  if (data.childIndex !== undefined && (!Number.isInteger(data.childIndex) || data.childIndex < 0)
    || data.childTarget !== undefined && typeof data.childTarget !== 'string') return;
  const body = [
    `Request: ${data.requestId}`, `Run: ${data.runId}`,
    ...(data.childIndex !== undefined ? [`Child index: ${data.childIndex}`] : []),
    ...(data.childTarget ? [`Child target: ${data.childTarget}`] : []),
    '', data.message,
  ].join('\n');
  return { text: data.message, body, peer: data.agent, headline: `reply sent to ${data.agent}` };
}

export function exchangeTool(name, args, result, partial = false) {
  args ??= {};
  const field = name === 'subagent' && args.action === undefined && args.args === undefined ? 'task'
    : ['subagent_send', 'subagent_resume', 'subagent_steer', 'caller_ping'].includes(name) ? 'message' : undefined;
  const content = result?.content;
  // Preserve native rendering for non-text results (for example images).
  if (!field || typeof args[field] !== 'string' || content !== undefined &&
    (!Array.isArray(content) || content.some(block => block?.type !== 'text' || typeof block.text !== 'string'))) return;
  const peer = args.name ?? args.agent ?? (name === 'caller_ping' ? 'Parent' : 'Subagent');
  if (typeof peer !== 'string') return;
  const status = !result || partial ? ' [pending]' : result.isError ? ' [failed]' : '';
  return { peer, text: args[field], body: args[field], resultText: sourceText(content), headline: `I have sent the message to ${peer}${status}` };
}
