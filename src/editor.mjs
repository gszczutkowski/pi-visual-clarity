import { CustomEditor, VERSION } from '@earendil-works/pi-coding-agent';
import { Container, sliceByColumn, visibleWidth, stripTerminalSequences } from '@earendil-works/pi-tui';
import { attempt, compatibilityWarnings, effect, MIN_PI_VERSION, supportsPiVersion, syncResult } from './compat.mjs';

const geometry = new WeakMap();
function prepare(editor, width) {
  geometry.set(editor, { hits: [], width, rows: editor.tui.terminal.rows });
}

// Native editor owns draft, paste metadata, history, undo and autocomplete.
export class NavigationEditor extends CustomEditor {
  get hits() { return geometry.get(this)?.hits ?? []; }
  constructor(tui, theme, keys) { super(tui, theme, keys, { embedWorkingStatus: true }); }
  render(width) {
    prepare(this, width);
    return super.render(width);
  }
  border(width, count, down) {
    const native = () => down ? super.renderBottomBorder(width, count) : super.renderTopBorder(width, count);
    const hits = geometry.get(this)?.hits;
    if (!hits || !count || typeof this.pageScroll !== 'function') return native();
    const jump = down ? '󰞒' : '󰞕', page = down ? '󰁅' : '󰁝';
    const label = ` ${jump}  ${page} ${count} more `, size = visibleWidth(label);
    const left = Math.floor((width - size) / 2);
    if (left < 1 || size + 2 > width) return native();
    let prefix = this.borderColor('─'.repeat(left));
    if (!down) {
      const status = super.renderTopBorder(width, 0);
      const statusEnd = visibleWidth(stripTerminalSequences(status).replace(/─+$/, ''));
      if (statusEnd && statusEnd + 1 >= left) return native();
      prefix = sliceByColumn(status, 0, left);
    }
    const y = down ? this.renderedVisibleLineCount + 1 : 0;
    const direction = down ? 1 : -1;
    hits.push({ y, x: left + 1, end: left + 1 + visibleWidth(jump), direction: direction * Number.MAX_SAFE_INTEGER });
    const x = left + 1 + visibleWidth(jump) + 2;
    hits.push({ y, x, end: x + visibleWidth(page), direction });
    return prefix + this.borderColor(label + '─'.repeat(width - left - size));
  }
  renderTopBorder(width, count) { return this.border(width, count, false); }
  renderBottomBorder(width, count) { return this.border(width, count, true); }
  handleMouse(event, failed) {
    if (this.tui.mode !== 'fullscreen') return;
    const layout = geometry.get(this);
    if (layout && event.width === layout.width && this.tui.terminal.rows === layout.rows && event.type === 'click' && event.button === 'left') {
      const hit = layout.hits.find(h => h.y === event.y && event.x >= h.x && event.x < h.end);
      if (hit && typeof this.pageScroll === 'function') {
        syncResult(this.pageScroll(hit.direction));
        effect(() => this.tui.requestRender(), failed);
        return { handled: true, focus: true };
      }
    }
    return super.handleMouse(event);
  }
}

export function mountNavigation(ctx, tui, warn = compatibilityWarnings(() => ctx)) {
  const hooks = () => warn('prompt navigation', 'Pi editor hooks unavailable; native editing retained.');
  const failed = () => warn('prompt navigation', 'editor render or input hook failed; native editing retained.');
  const noop = () => {};
  if (!supportsPiVersion(VERSION)) {
    warn('prompt navigation', `Pi ${VERSION}; requires Pi >=${MIN_PI_VERSION} (stable); native editing retained.`);
    return noop;
  }
  if (typeof ctx.ui?.getEditorComponent !== 'function') { hooks(); return noop; }
  let factory;
  try { factory = syncResult(ctx.ui.getEditorComponent()); } catch { hooks(); return noop; }
  if (factory) { warn('prompt navigation', 'another extension owns the editor; existing editor retained.'); return noop; }
  // Guard the native component tree in both modes. Never call
  // setEditorComponent: it restores text but discards undo/history/paste state.
  const slot = tui?.children?.[4], editor = slot?.children?.[0];
  // During /reload Pi keeps a temporary Container here until after session_start.
  if (slot?.constructor === Container && editor?.constructor === Container && slot.render === Container.prototype.render) {
    const descriptor = Object.getOwnPropertyDescriptor(slot, 'render'), original = slot.render;
    let waiting = true, unmount;
    const restore = () => {
      if (slot.render !== render) return;
      if (descriptor) Object.defineProperty(slot, 'render', descriptor); else delete slot.render;
    };
    function render(...args) {
      attempt(() => {
        if (waiting && slot.children[0] !== editor) {
          waiting = false; restore();
          unmount = mountNavigation(ctx, tui, warn);
        }
      }, () => { waiting = false; attempt(restore, failed); failed(); });
      return original.apply(this, args);
    }
    try { slot.render = render; } catch { failed(); return noop; }
    return () => { waiting = false; attempt(restore, failed); unmount?.(); };
  }
  const names = ['render', 'renderTopBorder', 'renderBottomBorder', 'handleMouse', 'border'];
  if (slot?.constructor !== Container || slot.render !== Container.prototype.render || editor?.constructor !== CustomEditor ||
      typeof editor.pageScroll !== 'function' || typeof tui.requestRender !== 'function' ||
      names.some(name => editor[name] !== CustomEditor.prototype[name])) { hooks(); return noop; }
  let active = true;
  const previous = new Map(), wrappers = new Map();
  const ownsRender = () => editor.render === wrappers.get('render') && slot.render === Container.prototype.render &&
    tui.children[4] === slot && slot.children[0] === editor;
  function dispose() {
    if (!active) return; active = false;
    for (const [name, wrapper] of wrappers) attempt(() => {
      if (editor[name] !== wrapper) return;
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(editor, name, descriptor); else delete editor[name];
    }, failed);
    geometry.delete(editor);
  }
  function disable() { if (active) { dispose(); failed(); } }
  try {
    for (const name of names) {
      const original = editor[name];
      previous.set(name, Object.getOwnPropertyDescriptor(editor, name));
      const wrapper = function(...args) {
        if (active) {
          try {
            if (!ownsRender()) {
              geometry.delete(editor);
              if (name === 'handleMouse') return;
            } else if (name === 'render') prepare(this, args[0]);
            else if (name === 'handleMouse') return syncResult(NavigationEditor.prototype.handleMouse.call(this, args[0], disable));
            else return NavigationEditor.prototype[name].apply(this, args);
          } catch { disable(); if (name === 'handleMouse') return; }
        }
        return original?.apply(this, args);
      };
      wrappers.set(name, wrapper); editor[name] = wrapper;
    }
    effect(() => tui.requestRender(), disable);
  } catch { disable(); return noop; }
  return () => { if (active) { dispose(); effect(() => tui.requestRender(), failed); } };
}
