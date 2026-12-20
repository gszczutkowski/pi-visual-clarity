import { VERSION, UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent, CustomMessageComponent } from '@earendil-works/pi-coding-agent';
import { Container, Markdown, Spacer, Text, stripTerminalSequences } from '@earendil-works/pi-tui';
import { conversation } from './conversation.mjs';
import { exchangeMessage, exchangeTool, exchangeReply } from './subagent-exchanges.mjs';
import { sourceText, visibleThinking } from '../pi-adapter.mjs';
import { colors, frame, heading, plain, vertical } from '../frames.mjs';
import { copySource } from './clipboard.mjs';

// The ONLY private transcript dependency; verified against Pi 1.8.0 and 1.10.0 components.
export function locateTranscript(tui, version = VERSION, onUnsupported) {
  const doc = tui.children?.[0];
  let reason;
  if (!['1.8.0', '1.10.0'].includes(version)) reason = 'unsupported version; supported: 1.8.0, 1.10.0';
  else if (!doc) reason = 'document missing at root child 0';
  else if (doc.constructor !== Container) reason = `expected native Container at root child 0; found ${doc.constructor?.name ?? typeof doc} (constructor mismatch)`;
  else if (!Array.isArray(doc.children)) reason = 'expected document children array';
  else if (doc.children.length !== 3) reason = `expected 3 document containers; found ${doc.children.length}`;
  else {
    const index = doc.children.findIndex(child => child?.constructor !== Container);
    if (index !== -1) reason = `expected native Container at document child ${index}; found ${doc.children[index]?.constructor?.name ?? typeof doc.children[index]} (constructor mismatch)`;
  }
  if (reason) { onUnsupported?.(reason); return; }
  return doc.children[2];
}
function promptBody(row) {
  return {
    invalidate() { row.invalidate(); },
    render(width) {
      const markdown = row.children.find(child => child instanceof Markdown);
      if (!markdown?.defaultTextStyle?.bgColor) return row.render(width);
      const style = markdown.defaultTextStyle;
      try {
        markdown.defaultTextStyle = { ...style, bgColor: undefined };
        markdown.invalidate();
        return row.render(width);
      } finally {
        markdown.defaultTextStyle = style;
        markdown.invalidate();
      }
    },
  };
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

function partialResponse(row) {
  const content = row.contentContainer, last = content.children.at(-1);
  // Pi appends this Text only when the error is not delegated to a tool row.
  if (!(last instanceof Text) || !/^Error:/.test(stripTerminalSequences(last.text))) return row;
  const end = content.children.at(-2) instanceof Spacer ? -2 : -1;
  return vertical(row.children.map(child => child === content ? vertical(content.children.slice(0, end)) : child));
}

function liveErrorAnchor(children) {
  const pending = [];
  let tail;
  for (let i = children.length - 1; i >= 0; i--) {
    const row = children[i];
    if (row instanceof Spacer) continue;
    tail ??= row;
    // Pi renders tool rows before their assistant message finishes streaming.
    if (row instanceof ToolExecutionComponent && row.executionStarted === false && !row.result) {
      pending.push(row.toolCallId);
      continue;
    }
    if (row instanceof AssistantMessageComponent && row.isStreaming && pending.every(id =>
      row.lastMessage?.content.some(block => block.type === 'toolCall' && block.id === id))) return row;
    break;
  }
  return tail;
}

function framedNotice(row, makeFrame) {
  if (!(row instanceof Text)) return row;
  let card;
  return {
    invalidate() { row.invalidate(); },
    render(width) {
      const native = row.render(width); // ThemedText refreshes its source on render.
      const text = stripTerminalSequences(row.text);
      const match = /^(Error|Warning):\s*/.exec(text);
      card = match ? makeFrame(text.slice(match[0].length), match[1]) : undefined;
      return card ? card.render(width) : native;
    },
    handleMouse(event) { return card ? card.handleMouse(event) : row.handleMouse?.(event); },
  };
}

export function mountTranscript(tui, ctx, { version = VERSION, copy = copySource } = {}) {
  const chat = locateTranscript(tui, version, reason => ctx.ui.notify(`pi-visual-clarity: transcript disabled: Pi ${version}; ${reason}. Native view retained.`, 'warning'));
  if (!chat) return;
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
        const m = row.lastMessage, failed = m.stopReason === 'error';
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
              const stopReason = failed ? 'stop' : m.stopReason;
              handles.set(segmentKey, new AssistantMessageComponent({ ...m, content, stopReason }, row.hideThinkingBlock, row.markdownTheme, '', row.outputPad, row.markdownTransformers, row.messageId, row.timestamp));
              records.push({ ...descriptor, id: segmentKey, text: segment, thinking: index === 0 ? descriptor.thinking : '' });
            }
            if (error) records.push(error.record);
            start = end;
          }
        } else {
          if (failed) handles.set(key, partialResponse(row));
          records.push(descriptor);
          saved.forEach(error => records.push(error.record));
        }
        if (failed) {
          // Place one full provider error after all partial text and chronological process logs.
          const errorKey = `${key}:provider-error`;
          const text = stripTerminalSequences(m.errorMessage || 'Unknown error');
          handles.set(errorKey, copyFrame(errorKey, text, plain(text), { title: 'Error', color: colors.error }));
          records.push({ id: errorKey, kind: 'notice' });
        }
      } else if (row instanceof ToolExecutionComponent) {
        const exchange = exchangeTool(row.toolName, row.args, row.result, row.isPartial);
        records.push(exchange ? { id: key, kind: 'exchange', ...exchange } : { id: key, kind: 'tool' });
      } else if (row instanceof CustomMessageComponent && row.message) {
        const exchange = exchangeMessage(row.message);
        records.push(exchange ? { id: key, kind: 'exchange', ...exchange, wake: wakes.has(row.message.details) } : { id: key, kind: 'notice' });
      } else {
        const exchange = exchangeReply(row.entry);
        records.push(exchange ? { id: key, kind: 'exchange', ...exchange } : { id: key, kind: 'notice' });
      }
      if (!(row instanceof AssistantMessageComponent)) for (const error of errors.filter(e => e.anchor === row)) records.push(error.record);
    }
    return records;
  }
  function expanded(key) { return overrides.get(key) ?? globalExpanded; }
  const toggle = key => { overrides.set(key, !expanded(key)); tui.requestRender(); };
  function copyFrame(key, text, child, options) {
    if (copies.get(key)?.text !== text) copies.delete(key);
    return frame(child, { ...options, source: () => text,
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
      const text = [r.message, `Logged to ${r.path}`, ...(r.stack ? [r.stack] : [])].join('\n');
      const card = copyFrame(r.id, text, body, { title: ' Pi error', color: colors.error, inset: true });
      return { ...card, handleMouse(event) {
        if (r.stack && event.type === 'click' && event.button === 'left' && event.y === 1) { toggle(r.id); return { handled: true }; }
        return card.handleMouse(event);
      } };
    }
    if (r.kind === 'exchange') {
      // Recognized text exchanges have one disclosure owner, not a nested native toggle.
      const content = vertical([new Spacer(1), plain(stripTerminalSequences(r.body ?? r.text)),
        ...(r.resultText ? [new Spacer(1), plain('Result:'), plain(stripTerminalSequences(r.resultText))] : [])]);
      const body = heading(r.headline, true, () => expanded(r.id), () => toggle(r.id), content, '176;176;176');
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
      if (s.kind === 'prompt') return copyFrame(s.id, s.text, promptBody(handles.get(s.id)), { title: 'User prompt', color: colors.prompt });
      if (s.kind === 'answer') return copyFrame(s.id, s.text, part(handles.get(s.id), 'text'), { title: 'Agent answer', color: colors.answer });
      if (s.kind === 'activity') return frame(vertical(s.items.map(item)), { title: 'Agent activity', color: colors.activity });
      if (s.kind === 'exchange') return item(s);
      return framedNotice(handles.get(s.id), (text, title) => copyFrame(s.id, text, plain(text), {
        title, color: colors[title.toLowerCase()],
      })); // Keep native content; frame only explicit Error/Warning text.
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
      const anchor = liveErrorAnchor(chat.children);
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
