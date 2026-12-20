import { CustomEditor, VERSION } from '@earendil-works/pi-coding-agent';
import { Container, sliceByColumn, visibleWidth, stripTerminalSequences } from '@earendil-works/pi-tui';

// Native editor owns draft, paste metadata, history, undo and autocomplete.
export class NavigationEditor extends CustomEditor {
  hits = [];
  constructor(tui, theme, keys) { super(tui, theme, keys, { embedWorkingStatus: true }); }
  render(width) {
    this.hits = []; this.renderWidth = width; this.renderRows = this.tui.terminal.rows;
    return super.render(width);
  }
  border(width, count, down) {
    const native = () => down ? super.renderBottomBorder(width, count) : super.renderTopBorder(width, count);
    if (!count || typeof this.pageScroll !== 'function') return native();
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
    this.hits.push({ y, x: left + 1, end: left + 1 + visibleWidth(jump), direction: direction * Number.MAX_SAFE_INTEGER });
    const x = left + 1 + visibleWidth(jump) + 2;
    this.hits.push({ y, x, end: x + visibleWidth(page), direction });
    return prefix + this.borderColor(label + '─'.repeat(width - left - size));
  }
  renderTopBorder(width, count) { return this.border(width, count, false); }
  renderBottomBorder(width, count) { return this.border(width, count, true); }
  handleMouse(event) {
    if (this.tui.mode !== 'fullscreen') return;
    if (event.width === this.renderWidth && this.tui.terminal.rows === this.renderRows && event.type === 'click' && event.button === 'left') {
      const hit = this.hits.find(h => h.y === event.y && event.x >= h.x && event.x < h.end);
      if (hit && typeof this.pageScroll === 'function') {
        this.pageScroll(hit.direction); this.tui.requestRender(); return { handled: true, focus: true };
      }
    }
    return super.handleMouse(event);
  }
}

export function mountNavigation(ctx, tui) {
  if (!['1.8.0', '1.10.0'].includes(VERSION) || typeof ctx.ui.getEditorComponent !== 'function') return () => {};
  if (ctx.ui.getEditorComponent()) {
    ctx.ui.notify('pi-visual-clarity: navigation skipped; another extension owns the editor', 'warning');
    return () => {};
  }
  // Pi 1.8.0 and 1.10.0 retain the regular component tree in both modes. Never call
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
      if (waiting && slot.children[0] !== editor) {
        waiting = false; restore();
        unmount = mountNavigation(ctx, tui);
      }
      return original.apply(this, args);
    }
    slot.render = render;
    return () => { waiting = false; restore(); unmount?.(); };
  }
  const names = ['render', 'renderTopBorder', 'renderBottomBorder', 'handleMouse', 'border'];
  if (slot?.constructor !== Container || editor?.constructor !== CustomEditor || typeof editor.pageScroll !== 'function'
    || Object.hasOwn(editor, 'hits') || names.some(name => name !== 'border' && editor[name] !== CustomEditor.prototype[name])) {
    ctx.ui.notify('pi-visual-clarity: native editor navigation hooks unavailable; editing retained', 'warning');
    return () => {};
  }
  let active = true;
  const previous = new Map(), wrappers = new Map();
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(editor, name), original = editor[name];
    previous.set(name, descriptor);
    const wrapper = function(...args) { return active ? NavigationEditor.prototype[name].apply(this, args) : original?.apply(this, args); };
    wrappers.set(name, wrapper); editor[name] = wrapper;
  }
  editor.hits = [];
  tui.requestRender();
  return () => {
    if (!active) return; active = false;
    for (const name of names) if (editor[name] === wrappers.get(name)) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(editor, name, descriptor); else delete editor[name];
    }
    delete editor.hits; delete editor.renderWidth; delete editor.renderRows;
    tui.requestRender();
  };
}
