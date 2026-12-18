import { Container, Text, visibleWidth, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';

const isImageLine = line => /\x1b(?:_G|\]1337;File=)/.test(line);
const COPY = '󰆏', COPIED = '';
const ink = (code, text) => `\x1b[38;2;${code}m${text}\x1b[0m`;
export const colors = { prompt: '100;170;225', answer: '88;165;104', activity: '167;139;202', exchange: '211;161;66', error: '220;72;72', warning: '184;134;11' };
export const plain = text => new Text(text, 0, 0);
export function vertical(children) { const result = new Container(); children.forEach(c => result.addChild(c)); return result; }

export function frame(child, { title, color = colors.activity, source, copy, feedback, inset = false, suffix = '' }) {
  let body = [], inner = 1, copyX = -1, widthSeen = 0;
  return {
    invalidate() { child.invalidate?.(); },
    render(width) {
      widthSeen = width;
      const outer = Math.max(1, width - (inset ? 0 : 2));
      inner = Math.max(1, outer - 4); copyX = -1;
      body = child.render(inner);
      if (!body.length) return [];
      if (outer < 6) return body.map(x => isImageLine(x) ? x : truncateToWidth(x, outer, ''));
      const icon = feedback?.() === 'confirmed' ? COPIED : COPY;
      let label = `─ ${title} `;
      if (source && copy && visibleWidth(label) + visibleWidth(icon) + 3 <= outer) {
        copyX = 1 + visibleWidth(label); label += `${icon} `;
      }
      const tail = suffix ? ` ${suffix} ─` : '';
      label = tail && visibleWidth(label + tail) + 1 <= outer - 2
        ? label + '─'.repeat(outer - 2 - visibleWidth(label + tail)) + tail
        : truncateToWidth(label + suffix, outer - 2, '');
      return [ink(color, `╭${label}${'─'.repeat(Math.max(0, outer - 2 - visibleWidth(label)))}╮`),
        ...body.map(line => {
          if (isImageLine(line)) return line; // Image transports must start at their native column.
          const fit = truncateToWidth(line, inner, '');
          return `${ink(color, '│')} ${fit}\x1b[0m${' '.repeat(Math.max(0, inner - visibleWidth(fit)))} ${ink(color, '│')}`;
        }), ink(color, `╰${'─'.repeat(outer - 2)}╯`)];
    },
    handleMouse(event) {
      if (event.width !== widthSeen) return undefined;
      if (event.type === 'click' && event.button === 'left' && event.y === 0 && copyX >= 0 && event.x >= copyX && event.x < copyX + visibleWidth(COPY)) {
        void copy(source()); return { handled: true };
      }
      if (event.y > 0 && event.y <= body.length && event.x >= 2 && event.x < inner + 2)
        return child.handleMouse?.({ ...event, x: event.x - 2, y: event.y - 1, width: inner, height: body.length });
    },
  };
}

// Marker column is reserved before wrapping, so continuation lines align with text.
export function heading(text, tools, expanded, toggle, child, gray) {
  let headerHeight = 0, bodyHeight = 0, seenWidth;
  return {
    invalidate() { child?.invalidate?.(); },
    render(width) {
      seenWidth = width;
      const marker = tools ? expanded() ? '▾' : '▸' : '';
      const lines = typeof text === 'string' ? wrapTextWithAnsi(text, Math.max(1, width - 2)) : text.render(Math.max(1, width - 2));
      headerHeight = lines.length;
      const body = tools && expanded() ? child.render(width) : [];
      bodyHeight = body.length;
      let first = true;
      return [...lines.map(x => {
        const show = first && x.trim();
        if (show) first = false;
        return ink(gray, `${show ? marker : ' '} ${x}`);
      }), ...body];
    },
    handleMouse(event) {
      if (event.width !== seenWidth) return;
      if (tools && event.type === 'click' && event.button === 'left' && event.y < headerHeight) { toggle(); return { handled: true }; }
      if (event.y >= headerHeight && bodyHeight) return child.handleMouse?.({ ...event, y: event.y - headerHeight, height: bodyHeight });
    },
  };
}
