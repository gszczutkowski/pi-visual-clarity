import { Container, stripTerminalSequences } from '@earendil-works/pi-tui';
import { mountTranscript } from '../src/transcript/ui-bridge.mjs';
export const message = (text, calls = []) => ({ role: 'assistant', content: [{ type: 'text', text }, ...calls], stopReason: calls.length ? 'toolUse' : 'stop', usage: { input: 1, output: 1, cost: { total: 0 } } });
export function harness(copy) {
  const chat = new Container(), doc = new Container();
  doc.addChild(new Container()); doc.addChild(new Container()); doc.addChild(chat);
  let expanded = false;
  const tui = { mode: 'fullscreen', children: [doc], requestRender() {}, terminal: { rows: 20 } };
  const ctx = { ui: { theme: { appearance: 'dark' }, notify() {}, getToolsExpanded: () => expanded } };
  return { chat, tui, ctx, mount: () => mountTranscript(tui, ctx, { copy }), expand(value) { expanded = value; }, paint: (width = 80) => chat.render(width).map(stripTerminalSequences).join('\n') };
}
export function bus() {
  const listeners = new Map();
  return { listeners, on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => { listeners.get(name)?.delete(fn); if (!listeners.get(name)?.size) listeners.delete(name); }; },
    emit(name, value) { for (const fn of [...listeners.get(name) ?? []]) fn(value); } };
}
