import { visibleWidth, truncateToWidth, stripTerminalSequences } from '@earendil-works/pi-tui';
import { frame } from '../frames.mjs';
import { effect } from '../compat.mjs';
const icons = { coordinator: '󰒍', worker: '󰢻', reviewer: '󰛐', tester: '󰂕', documenter: '󰨸', scout: '󰆌', architect: '󰺾' };
const symbols = { queued: '', pending: '', running: '◐', failed: '', partial: '', paused: '', stopped: '', rejected: '' };
const outcomes = { complete: ['', 'wynik pozytywny'], passed: ['', 'zaliczono'], failed: ['', 'niepowodzenie'], partial: ['', 'wynik częściowy'], changes_required: ['󰝶', 'wymagane zmiany'], rejected: ['', 'odrzucono'], blocked: ['', 'zablokowano'], not_verified: ['', 'niezweryfikowano'], stopped: ['', 'zatrzymano'] };
export function stateLabel(row) {
  const state = row.executionState;
  if (['complete', 'completed', 'partial', 'failed', 'stopped', 'rejected'].includes(state) && Object.hasOwn(outcomes, row.workOutcome)) {
    const [symbol, fallback] = outcomes[row.workOutcome];
    const prefix = symbol === '' && row.explanation ? `${fallback}: ` : '';
    return { symbol, explanation: prefix + (row.explanation ?? fallback) };
  }
  if (['complete', 'completed', 'partial'].includes(state)) return { symbol: state === 'partial' ? '' : '?', explanation: 'wynik niedostępny' };
  if (state === 'failed' && row.timedOut) return { symbol: symbols.failed, explanation: 'przekroczono limit czasu' };
  return { symbol: Object.hasOwn(symbols, state) ? symbols[state] : '?' };
}
function requestedName(model, isQualifiedModel) {
  if (!model) return;
  // Match the longest provider prefix confirmed by the registry, not the first slash.
  for (let slash = model.lastIndexOf('/'); slash > 0; slash = model.lastIndexOf('/', slash - 1)) {
    const id = model.slice(slash + 1);
    const match = id && isQualifiedModel(model.slice(0, slash), id);
    if (match === undefined) break; // A failed lookup cannot rule out the longer prefix.
    if (match) return id;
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
  for (const siblings of children.values()) {
    const key = siblings.every(r => r.startedAt !== undefined) ? 'startedAt' : 'order';
    if (siblings.every(r => r[key] !== undefined)) siblings.sort((a, b) => a[key] - b[key]);
  }
  function walk(row, prefix = '', branch = '') {
    if (visited.has(row.id)) return;
    visited.add(row.id);
    const state = stateLabel(row), facts = [];
    if (row.role !== 'coordinator') {
      facts.push(row.modelId ?? row.model ?? requestedName(row.requestedModel, isQualifiedModel));
      facts.push(row.thinking, row.turns === undefined ? undefined : `${row.turns} turns`, row.tokens === undefined ? undefined : `${row.tokens} token`, row.durationMs === undefined ? undefined : `${Math.round(row.durationMs / 1000)}s`);
    }
    if ((row.acceptance === 'rejected' || row.parentDecision === 'rejected') && row.workOutcome !== 'rejected' && row.executionState !== 'rejected') facts.push('acceptance: rejected');
    const icon = Object.hasOwn(icons, row.role) ? icons[row.role] : '󱙺';
    const title = `${prefix}${branch}${icon} ${row.label}`;
    const metrics = facts.filter(Boolean);
    result.push({ id: row.id, running: row.executionState === 'running', ...state, title, metrics,
      text: [title, state.explanation, ...metrics].filter(Boolean).join(' · ') });
    const siblings = children.get(row.id) ?? [];
    siblings.forEach((child, i) => walk(child, prefix + (branch ? branch === '└─ ' ? '   ' : '│  ' : ''), i === siblings.length - 1 ? '└─ ' : '├─ '));
  }
  (children.get(undefined) ?? []).forEach(row => walk(row));
  // Malformed cycles must not hang or silently lose observed stages.
  all.filter(row => !visited.has(row.id)).forEach(row => walk(row));
  return result;
}
function fit(row, width) {
  if (visibleWidth(row.text) <= width) return row.text;
  const reserve = row.explanation && width >= 24 ? Math.min(20, visibleWidth(row.explanation) + 3, Math.floor(width / 3)) : 0;
  const title = truncateToWidth(row.title, Math.max(1, width - reserve), '…');
  let free = width - visibleWidth(title), suffix = '';
  for (const metric of row.metrics) {
    const cells = 3 + visibleWidth(metric);
    if (cells > free - reserve) break;
    suffix += ` · ${metric}`; free -= cells;
  }
  const feedback = row.explanation && free >= 7 ? ` · ${truncateToWidth(row.explanation, free - 3, '…')}` : '';
  return title + feedback + suffix;
}
export class AsyncView {
  offset = 0; phase = 0; rows = []; visible = true;
  constructor(tui, { reducedMotion = false, isQualifiedModel, onFailure, setInterval: start = setInterval, clearInterval: stop = clearInterval } = {}) {
    this.tui = tui; this.reducedMotion = reducedMotion; this.isQualifiedModel = isQualifiedModel; this.start = start; this.stop = stop;
    this.onFailure = onFailure;
  }
  update(store) {
    this.rows = prepareRows(store.runs, this.isQualifiedModel); this.counts = store.counts(); this.reasons = [...store.reasons];
    this.syncTimer(); this.redraw();
  }
  redraw() {
    if (!this.disposed) effect(() => this.tui.requestRender(), () => {
      if (!this.disposed) { this.dispose(); this.onFailure?.(); }
    });
  }
  pageSize() { return Math.max(2, Math.min(8, Math.floor(this.tui.terminal.rows / 4))); }
  slice() { return this.rows.slice(this.offset, this.offset + this.pageSize()); }
  syncTimer() {
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, this.rows.length - this.pageSize())));
    const animate = !this.disposed && this.visible && !this.reducedMotion && this.slice().some(row => row.running);
    if (animate && !this.timer) this.timer = this.start(() => {
      if (this.disposed) return;
      this.phase = (this.phase + 1) % 4;
      this.redraw();
    }, 100);
    if (!animate && this.timer) { this.stop(this.timer); this.timer = undefined; }
  }
  scroll(direction) { this.offset += direction * this.pageSize(); this.syncTimer(); this.redraw(); }
  setVisible(value) { this.visible = value; this.syncTimer(); this.redraw(); }
  render(width) {
    this.width = width; this.syncTimer();
    if (!this.visible || !this.rows.length && !this.reasons?.length) return [];
    const c = this.counts ?? { features: 0, steps: 0, done: 0 }, plus = c.incomplete ? '+' : '';
    const totals = `features ${c.features}${plus} · steps ${c.steps}${plus} · ${c.done}/${c.steps}${plus} done`;
    const above = this.offset, below = Math.max(0, this.rows.length - this.offset - this.pageSize());
    const body = { render: inner => {
      const text = this.slice().map(row => {
        const symbol = row.running ? ['◐', '◓', '◑', '◒'][this.phase] : row.symbol;
        return `${symbol} ${fit(row, inner - visibleWidth(symbol) - 1)}`;
      });
      if (above) text.unshift(truncateToWidth(`... ${above} above`, inner));
      if (below) text.push(truncateToWidth(`... ${below} below`, inner));
      if (this.reasons?.length) text.push(truncateToWidth(`Lower bounds: ${this.reasons.join('; ')}`, inner));
      return text;
    }, invalidate() {} };
    const title = ['Async activity', above ? '󰁝' : '', below ? '󰁅' : ''].filter(Boolean).join(' ');
    this.content = frame(body, { title, suffix: totals });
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
  dispose() {
    this.disposed = true; this.visible = false; this.hits = [];
    if (this.timer) { this.stop(this.timer); this.timer = undefined; }
  }
}
