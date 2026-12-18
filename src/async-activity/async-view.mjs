import { visibleWidth, truncateToWidth, stripTerminalSequences } from '@earendil-works/pi-tui';
import { frame } from '../frames.mjs';
const icons = { coordinator: '󰒍', worker: '󰢻', reviewer: '󰛐', tester: '󰂕', documenter: '󰨸', scout: '󰆌', architect: '󰺾' };
const symbols = { queued: '', pending: '', running: '◐', complete: '', completed: '', failed: '', partial: '', paused: '', stopped: '', rejected: '' };
const outcomes = { complete: ['', 'wynik pozytywny'], failed: ['', 'niepowodzenie'], partial: ['', 'wynik częściowy'], changes_required: ['󰝶', 'wymagane zmiany'], rejected: ['', 'odrzucono'], blocked: ['', 'zablokowano'], not_verified: ['', 'niezweryfikowano'], stopped: ['', 'zatrzymano'] };
const finished = state => ['complete', 'completed', 'failed', 'partial', 'stopped', 'rejected'].includes(state);
const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
export function stateLabel(row) {
  if (finished(row.executionState) && outcomes[row.workOutcome]) return { symbol: outcomes[row.workOutcome][0], explanation: row.explanation ?? outcomes[row.workOutcome][1] };
  if (finished(row.executionState) && row.parentId) return { symbol: '?', explanation: 'wynik nieodnotowany' };
  return { symbol: symbols[row.executionState] ?? '?', explanation: row.message };
}
function requestedName(model, isQualifiedModel) {
  if (!model) return;
  // Match the longest provider prefix confirmed by the registry, not the first slash.
  for (let slash = model.lastIndexOf('/'); slash > 0; slash = model.lastIndexOf('/', slash - 1)) {
    const id = model.slice(slash + 1);
    if (id && isQualifiedModel(model.slice(0, slash), id)) return id;
  }
  return model;
}
export function prepareRows(runs, isQualifiedModel = () => false) {
  const all = [...runs.values()], children = new Map(), result = [], visited = new Set();
  for (const row of all) {
    const parent = runs.has(row.parentId) ? row.parentId : undefined;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  function walk(row, prefix = '', branch = '') {
    if (visited.has(row.id)) return;
    visited.add(row.id);
    const state = stateLabel(row), facts = [state.explanation];
    if (row.role !== 'coordinator') {
      facts.push(row.modelId ?? row.model ?? requestedName(row.requestedModel, isQualifiedModel));
      facts.push(row.thinking, row.turns === undefined ? undefined : `${row.turns} turns`, row.tokens === undefined ? undefined : `${row.tokens} token`, row.durationMs === undefined ? undefined : `${Math.round(row.durationMs / 1000)}s`);
    }
    if (row.acceptance === 'rejected' && row.workOutcome !== 'rejected' && row.executionState !== 'rejected') facts.push('acceptance: rejected');
    result.push({ id: row.id, running: row.executionState === 'running', symbol: state.symbol,
      text: `${prefix}${branch}${icons[row.role] ?? '󱙺'} ${clean(row.label)}${facts.filter(x => x !== undefined && x !== '').map(x => ` · ${clean(x)}`).join('')}` });
    const siblings = children.get(row.id) ?? [];
    siblings.forEach((child, i) => walk(child, prefix + (branch ? branch === '└─ ' ? '   ' : '│  ' : ''), i === siblings.length - 1 ? '└─ ' : '├─ '));
  }
  (children.get(undefined) ?? []).forEach(row => walk(row));
  // Malformed cycles must not hang or silently lose observed stages.
  all.filter(row => !visited.has(row.id)).forEach(row => walk(row));
  return result;
}
export class AsyncView {
  offset = 0; phase = 0; rows = []; visible = true;
  constructor(tui, { reducedMotion = false, isQualifiedModel, setInterval: start = setInterval, clearInterval: stop = clearInterval } = {}) {
    this.tui = tui; this.reducedMotion = reducedMotion; this.isQualifiedModel = isQualifiedModel; this.start = start; this.stop = stop;
  }
  update(store) {
    this.rows = prepareRows(store.runs, this.isQualifiedModel); this.counts = store.counts(); this.reasons = [...store.reasons];
    this.syncTimer(); this.tui.requestRender();
  }
  pageSize() { return Math.max(2, Math.min(8, Math.floor(this.tui.terminal.rows / 4))); }
  slice() { return this.rows.slice(this.offset, this.offset + this.pageSize()); }
  syncTimer() {
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, this.rows.length - this.pageSize())));
    const animate = !this.disposed && this.visible && !this.reducedMotion && this.slice().some(row => row.running);
    if (animate && !this.timer) this.timer = this.start(() => { this.phase = (this.phase + 1) % 4; this.tui.requestRender(); }, 100);
    if (!animate && this.timer) { this.stop(this.timer); this.timer = undefined; }
  }
  scroll(direction) { this.offset += direction * this.pageSize(); this.syncTimer(); this.tui.requestRender(); }
  setVisible(value) { this.visible = value; this.syncTimer(); this.tui.requestRender(); }
  render(width) {
    this.width = width; this.syncTimer();
    if (!this.visible || !this.rows.length && !this.reasons?.length) return [];
    const c = this.counts ?? { features: 0, steps: 0, done: 0 }, plus = c.incomplete ? '+' : '';
    const totals = `features ${c.features}${plus} · steps ${c.steps}${plus} · ${c.done}/${c.steps}${plus} done`;
    const hidden = this.offset || this.rows.length > this.pageSize() ? `${this.offset} above · ${Math.max(0, this.rows.length - this.offset - this.pageSize())} below` : '';
    const text = this.slice().map(row => `${row.running ? ['◐', '◓', '◑', '◒'][this.phase] : row.symbol} ${row.text}`);
    if (hidden) text.push(hidden);
    if (this.reasons?.length) text.push(`Lower bounds: ${this.reasons.join('; ')}`);
    const body = { render: inner => text.map(line => truncateToWidth(line, inner)), invalidate() {} };
    this.content = frame(body, { title: 'Async activity 󰁝 󰁅', suffix: totals });
    const lines = this.content.render(width), header = stripTerminalSequences(lines[0] ?? '');
    this.hits = ['󰁝', '󰁅'].flatMap((icon, index) => header.includes(icon) ? [{ x: visibleWidth(header.split(icon)[0]), end: visibleWidth(header.split(icon)[0]) + visibleWidth(icon), direction: index ? 1 : -1 }] : []);
    return lines;
  }
  handleMouse(event) {
    if (this.tui.mode !== 'fullscreen' || event.width !== this.width) return;
    const hit = this.hits?.find(h => event.x >= h.x && event.x < h.end);
    if (event.type === 'click' && event.button === 'left' && event.y === 0 && hit) {
      this.scroll(hit.direction); return { handled: true };
    }
    if (event.type === 'wheel' && event.wheelDelta) { this.scroll(event.wheelDelta > 0 ? 1 : -1); return { handled: true }; }
  }
  invalidate() {}
  dispose() { this.disposed = true; this.setVisible(false); }
}
