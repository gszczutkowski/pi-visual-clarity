import { VERSION, UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent, CustomMessageComponent } from '@earendil-works/pi-coding-agent';
import { Container, Markdown, Spacer, Text, stripTerminalSequences } from '@earendil-works/pi-tui';
import { conversation } from './presentation.mjs';
import { sourceText, visibleThinking } from './pi-adapter.mjs';
import { colors, frame, heading, plain, vertical } from './frames.mjs';
import { copySource } from './clipboard.mjs';

// The ONLY private transcript dependency; verified against Pi 1.8.0 components.
export function locateTranscript(tui, version = VERSION) {
  const doc = tui.children?.[0];
  if (version !== '1.8.0' || doc?.constructor !== Container || doc.children.length !== 3 || !doc.children.every(c => c.constructor === Container)) return;
  return doc.children[2];
}
function part(row, kind) {
  if (kind === 'thinking' && row.lastMessage.content.some(b => b.type === 'thinking' && b.redacted && b.thinking)) {
    const source = row;
    row = new AssistantMessageComponent({ ...source.lastMessage, content: source.lastMessage.content.filter(b => b.type !== 'thinking' || !b.redacted) }, source.hideThinkingBlock, source.markdownTheme, '', source.outputPad, source.markdownTransformers, source.messageId, source.timestamp);
  }
  let content;
  return {
    invalidate() {},
    render(width) {
      const children = row.contentContainer.children.filter(c => !(c instanceof Spacer));
      const selected = kind === 'text' ? children.filter(c => c instanceof Markdown || c instanceof Text)
        : children.filter(c => !(c instanceof Markdown) && !(c instanceof Text));
      // Hidden thinking is not source text and must not become a synthesized heading.
      content = vertical(selected.filter((c, index) => kind !== 'thinking' || !(row.thinkingVisibilityOverrides.get(index) ?? row.hideThinkingBlock)));
      return content.render(width);
    },
    handleMouse(event) { return content?.handleMouse(event); },
  };
}

export function mountTranscript(tui, ctx, { version = VERSION, copy = copySource } = {}) {
  const chat = locateTranscript(tui, version);
  if (!chat) { ctx.ui.notify('pi-visual-clarity: unsupported transcript layout; native view retained (prototype gate NOT passed)', 'warning'); return; }
  const nativeRender = chat.render, nativeMouse = chat.handleMouse;
  if (nativeRender !== Container.prototype.render || nativeMouse !== Container.prototype.handleMouse) {
    ctx.ui.notify('pi-visual-clarity: another extension owns transcript rendering; native/foreign view retained', 'warning');
    return;
  }
  const ids = new WeakMap(), copies = new Map(), overrides = new Map(), errors = [];
  let serial = 0, active = true, view, globalExpanded = ctx.ui.getToolsExpanded(), busy = false;
  const id = row => { if (!ids.has(row)) ids.set(row, `native:${++serial}`); return ids.get(row); };
  const wakes = new WeakSet();
  const feedback = key => copies.get(key)?.status;
  const doCopy = async (key, text) => {
    const request = {}; copies.set(key, { request, text, status: 'pending' });
    let status;
    try { status = await copy(text); } catch { status = 'failed'; }
    if (!active || copies.get(key)?.request !== request) return;
    copies.set(key, { text, status });
    if (status !== 'confirmed') ctx.ui.notify(status === 'failed' ? 'Copy failed' : 'Copy sent; clipboard delivery unconfirmed', status === 'failed' ? 'error' : 'info');
    tui.requestRender();
  };
  const handles = new Map();
  function readRows() {
    handles.clear();
    const records = [];
    for (const row of chat.children) {
      if (row instanceof Spacer) { records.push({ id: id(row), kind: 'separator' }); handles.set(id(row), row); continue; }
      const key = id(row); handles.set(key, row);
      if (row instanceof UserMessageComponent && typeof row.text === 'string') records.push({ id: key, kind: 'prompt', text: row.text });
      else if (row instanceof AssistantMessageComponent && row.lastMessage && row.contentContainer instanceof Container && row.thinkingVisibilityOverrides instanceof Map) {
        const m = row.lastMessage;
        const text = sourceText(m.content), saved = errors.filter(e => e.anchor === row);
        const descriptor = { id: key, kind: 'assistant', text, thinking: visibleThinking(m.content),
          hasTools: m.content.some(b => b.type === 'toolCall'), interrupted: ['error', 'aborted', 'length'].includes(m.stopReason) };
        if (saved.length && saved.some(e => e.cut < text.length)) {
          let start = 0;
          for (const [index, error] of [...saved, undefined].entries()) {
            const end = error ? Math.min(text.length, error.cut) : text.length;
            if (end > start) {
              const segmentKey = `${key}:segment:${index}`;
              const segment = text.slice(start, end);
              const content = [...(index === 0 ? m.content.filter(b => b.type === 'thinking' && !b.redacted) : []), { type: 'text', text: segment }];
              handles.set(segmentKey, new AssistantMessageComponent({ ...m, content }, row.hideThinkingBlock, row.markdownTheme, '', row.outputPad, row.markdownTransformers, row.messageId, row.timestamp));
              records.push({ ...descriptor, id: segmentKey, text: segment, thinking: index === 0 ? descriptor.thinking : '' });
            }
            if (error) records.push(error.record);
            start = end;
          }
        } else {
          records.push(descriptor);
          saved.forEach(error => records.push(error.record));
        }
      } else if (row instanceof ToolExecutionComponent) {
        const exchange = exchangeTool(row);
        records.push(exchange ? { id: key, kind: 'exchange', ...exchange } : { id: key, kind: 'tool' });
      } else if (row instanceof CustomMessageComponent && row.message) {
        const exchange = exchangeMessage(row.message);
        records.push(exchange ? { id: key, kind: 'exchange', ...exchange, wake: wakes.has(row.message.details) } : { id: key, kind: 'notice' });
      } else if (row.entry?.customType === 'subagent_supervisor_reply' && typeof row.entry.data?.message === 'string'
        && typeof row.entry.data?.agent === 'string' && typeof row.entry.data?.runId === 'string' && typeof row.entry.data?.requestId === 'string') {
        records.push({ id: key, kind: 'exchange', text: row.entry.data.message, peer: row.entry.data.agent, headline: `reply sent to ${row.entry.data.agent}` });
      } else records.push({ id: key, kind: 'notice' });
      if (!(row instanceof AssistantMessageComponent)) for (const error of errors.filter(e => e.anchor === row)) records.push(error.record);
    }
    return records;
  }
  function expanded(key) { return overrides.get(key) ?? globalExpanded; }
  const toggle = key => { overrides.set(key, !expanded(key)); tui.requestRender(); };
  function framedSource(kind, key, text, child) {
    if (copies.get(key)?.text !== text) copies.delete(key);
    return frame(child, { title: kind === 'prompt' ? 'User prompt' : 'Agent answer', color: colors[kind], source: () => text,
      copy: value => doCopy(key, value), feedback: () => feedback(key) });
  }
  function item(r) {
    if (r.kind === 'thinking') return part(handles.get(r.id), 'thinking');
    if (r.kind === 'progress') {
      const native = handles.get(r.id);
      const tools = r.tools.map(key => handles.get(key));
      return heading(native instanceof AssistantMessageComponent ? part(native, 'text') : r.text, tools.length > 0, () => expanded(r.id), () => toggle(r.id), vertical(tools), ctx.ui.theme.appearance === 'light' ? '89;89;89' : '176;176;176');
    }
    if (r.kind === 'error') {
      const body = vertical([plain(`${r.stack ? expanded(r.id) ? '▾' : '▸' : ''} ${r.message}`), plain(`Logged to ${r.path}`), ...(r.stack && expanded(r.id) ? [plain(r.stack)] : [])]);
      const card = frame(body, { title: ' Pi error', color: colors.error, inset: true });
      return { ...card, handleMouse(event) {
        if (r.stack && event.type === 'click' && event.button === 'left' && event.y === 1) { toggle(r.id); return { handled: true }; }
        return card.handleMouse(event);
      } };
    }
    if (r.kind === 'exchange') {
      const native = handles.get(r.id);
      const body = heading(r.headline, true, () => expanded(r.id), () => toggle(r.id), native, '176;176;176');
      return frame(body, { title: r.peer, color: colors.exchange, inset: true, source: () => r.text,
        copy: value => doCopy(r.id, value), feedback: () => feedback(r.id) });
    }
    return handles.get(r.id);
  }
  const render = function(width) {
    if (!active) return nativeRender.call(chat, width);
    if (ctx.ui.getToolsExpanded() !== globalExpanded) { globalExpanded = ctx.ui.getToolsExpanded(); overrides.clear(); }
    const records = readRows();
    const projected = conversation(records);
    const components = projected.map(s => {
      if (s.kind === 'prompt') return framedSource('prompt', s.id, s.text, handles.get(s.id));
      if (s.kind === 'answer') return framedSource('answer', s.id, s.text, part(handles.get(s.id), 'text'));
      if (s.kind === 'activity') return frame(vertical(s.items.map(item)), { title: 'Agent activity', color: colors.activity });
      if (s.kind === 'exchange') return item(s);
      return handles.get(s.id); // Unknown notices and interrupted partial answers keep their native renderer.
    }).filter(Boolean);
    view = vertical(components);
    return view.render(width);
  };
  const mouse = function(event) {
    if (!active) return nativeMouse?.call(chat, event);
    if (tui.mode !== 'fullscreen') return;
    return view?.handleMouse(event);
  };
  chat.render = render; chat.handleMouse = mouse;
  return {
    setBusy(value) { busy = value; },
    observeWake(message) { if (message?.details && typeof message.details === 'object') wakes.add(message.details); },
    copyLatest(kind) {
      const sections = conversation(readRows());
      const row = sections.findLast(r => r.kind === kind);
      if (row?.text !== undefined) return doCopy(row.id, row.text);
      ctx.ui.notify(`No ${kind} source in this branch`, 'warning');
    },
    savedError(record) {
      if (!active || !busy) return;
      const rows = readRows().filter(r => r.kind !== 'separator');
      // Destination comes from the live tail, never the scroll position or last painted frame.
      if (conversation(rows).at(-1)?.kind !== 'activity') return;
      const anchor = [...chat.children].reverse().find(row => !(row instanceof Spacer));
      const message = stripTerminalSequences(record.summary ?? record.text).split('\n').find(x => x.trim()) ?? 'Process error';
      const key = `error:${++serial}`;
      overrides.set(key, false);
      errors.push({ anchor, cut: anchor instanceof AssistantMessageComponent ? sourceText(anchor.lastMessage.content).length : 0,
        record: { id: key, kind: 'error', message, path: record.path, stack: record.stack } });
      tui.requestRender();
    },
    dispose() {
      if (!active) return;
      active = false; errors.length = 0; copies.clear(); overrides.clear(); handles.clear(); view = undefined;
      if (chat.render === render) chat.render = nativeRender;
      if (chat.handleMouse === mouse) chat.handleMouse = nativeMouse;
      tui.requestRender();
    },
  };
}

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
  if (peer && text) return { text, peer, headline };
}

function exchangeTool(row) {
  const args = row.args ?? {};
  const name = row.toolName;
  const field = name === 'subagent' && args.action === undefined && args.args === undefined ? 'task'
    : ['subagent_send', 'subagent_resume', 'caller_ping'].includes(name) ? 'message' : undefined;
  if (!field || typeof args[field] !== 'string') return;
  const peer = args.name ?? args.agent ?? (name === 'caller_ping' ? 'Parent' : 'Subagent');
  if (typeof peer !== 'string') return;
  const status = !row.result ? ' [pending]' : row.result.isError ? ' [failed]' : '';
  return { peer, text: args[field], headline: `I have sent the message to ${peer}${status}` };
}
