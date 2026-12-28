import * as tui from '@earendil-works/pi-tui';
import { colors, plain } from '../frames.mjs';

const normalized = text => text.replace(/\t/g, '   ');
const key = token => `${token.type}\0${normalized(token.text)}`;

// Parse existing Markdown locally; no prompt, session entry or model call is added.
export function fragments(text) {
  if (typeof tui.Marked !== 'function') return [];
  const result = [];
  // Marked expands tabs inside lists; protect literal tabs before extracting clipboard text.
  // shortcut: tab-indented Markdown structure can stay native; extend extraction if that layout is needed.
  let tab = '\uE000';
  while (text.includes(tab)) tab += '\uE000';
  const restore = value => value.replaceAll(tab, '\t');
  function visit(tokens) {
    for (const token of tokens) {
      if (token.type === 'code' || token.type === 'blockquote') {
        const value = restore(token.text);
        result.push({ index: result.length + 1, key: key({ ...token, text: value }), text: token.type === 'code' ? value : value.replace(/\n$/, ''),
          title: token.type === 'code' ? restore(token.lang ?? '').split(/\s/)[0] || 'code' : 'Tekst do skopiowania', type: token.type });
      } else if (token.type === 'list') {
        for (const item of token.items) visit(item.tokens);
      }
    }
  }
  visit(new tui.Marked().lexer(text.replaceAll('\t', tab)));
  return result;
}

// Use a separate native renderer: never patch the message or its Markdown component.
export function fragmentMarkdown(native, makeFrame) {
  if (typeof tui.Marked !== 'function' || typeof native.renderToken !== 'function') return native;
  let regions = [], candidates = [], sources = new Map(), widthSeen;
  const renderer = new tui.Markdown(native.text, native.paddingX, native.paddingY, native.theme, native.defaultTextStyle, {
    ...native.options,
    transform(text, width) {
      const transformed = native.options?.transform?.(text, width) ?? text;
      sources = new Map();
      // Foreign transformations are presentation, not an authoritative clipboard source.
      if (transformed === text) for (const fragment of fragments(text)) {
        if (!sources.has(fragment.key)) sources.set(fragment.key, []);
        sources.get(fragment.key).push(fragment);
      }
      return transformed;
    },
  });
  const renderToken = renderer.renderToken;
  renderer.renderToken = function (token, width, next, style) {
    const source = (token.type === 'code' || token.type === 'blockquote') && sources.get(key(token))?.shift();
    if (!source) return renderToken.call(this, token, width, next, style);
    const thisTheme = this.theme;
    const child = source.type === 'code' ? {
      render(inner) {
        const lines = thisTheme.highlightCode?.(source.text, token.lang) ?? source.text.split('\n').map(line => thisTheme.codeBlock(line));
        return lines.flatMap(line => tui.wrapTextWithAnsi(line, inner));
      },
    } : plain(source.text);
    const card = makeFrame(source, child, { title: source.title, color: colors.answer, inset: true });
    const lines = card.render(width);
    if (tui.stripTerminalSequences(lines[0] ?? '').includes('󰆏') || tui.stripTerminalSequences(lines[0] ?? '').includes(''))
      candidates.push({ card, header: tui.stripTerminalSequences(lines[0]), width });
    return [...lines, ...(next && next !== 'space' ? [''] : [])];
  };
  return {
    invalidate() { renderer.invalidate(); },
    render(width) {
      widthSeen = width; regions = []; candidates = [];
      renderer.text = native.text; renderer.theme = native.theme;
      renderer.defaultTextStyle = native.defaultTextStyle;
      renderer.invalidate();
      const lines = renderer.render(width);
      let start = 0;
      for (const candidate of candidates) {
        for (let y = start; y < lines.length; y++) {
          const line = tui.stripTerminalSequences(lines[y]);
          const index = line.indexOf(candidate.header);
          if (index < 0) continue;
          regions.push({ ...candidate, y, x: tui.visibleWidth(line.slice(0, index)) });
          start = y + 1; break;
        }
      }
      return lines;
    },
    handleMouse(event) {
      if (event.width !== widthSeen) return;
      const region = regions.find(r => r.y === event.y);
      if (region) return region.card.handleMouse({ ...event, x: event.x - region.x, y: 0, width: region.width });
      return native.handleMouse?.(event);
    },
  };
}
