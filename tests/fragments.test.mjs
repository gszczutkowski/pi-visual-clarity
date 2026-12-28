import test from 'node:test';
import assert from 'node:assert/strict';
import { Markdown, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { AssistantMessageComponent, getMarkdownTheme } from '@earendil-works/pi-coding-agent';
import { fragments, fragmentMarkdown } from '../src/transcript/fragments.mjs';
import { harness, message } from './helpers.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(text, status = 'confirmed') {
  const copied = [], h = harness(async value => { copied.push(value); return status; });
  const source = message(text), before = JSON.stringify(source);
  h.chat.addChild(new AssistantMessageComponent(source));
  return { h, copied, source, before, bridge: h.mount() };
}
function click(h, label, width) {
  const lines = h.chat.render(width).map(stripTerminalSequences);
  const y = lines.findIndex(line => line.includes(label) && /󰆏|/.test(line));
  assert.ok(y >= 0, `Missing copy header: ${label}`);
  const icon = lines[y].search(/󰆏|/u);
  const x = visibleWidth(lines[y].slice(0, icon));
  return h.chat.handleMouse({ type: 'click', button: 'left', x, y, width, height: lines.length });
}

test('existing fences and quotes are parsed without inventing blocks for prose or inline code', () => {
  const text = 'Prose `inline`\n\n~~~powershell\nGet-Date\n~~~\n\n> Paste **this**\n> second line\n\n    indented code\n';
  assert.deepEqual(fragments(text).map(({ title, text }) => ({ title, text })), [
    { title: 'powershell', text: 'Get-Date' },
    { title: 'Tekst do skopiowania', text: 'Paste **this**\nsecond line' },
    { title: 'code', text: 'indented code\n' },
  ]);
  assert.deepEqual(fragments('A plain prompt without special markup.'), []);
});

test('nested list fences copy one original long command despite screen wraps and resize', async () => {
  const command = "pi --no-extensions -e 'C:/long/path/to/index.js' --session-dir 'E:/Temp/pi/sessions'";
  const text = `1. Run:\n   \`\`\`powershell\n   ${command}\n   \`\`\`\n\nDone.`;
  const { h, copied, source, before, bridge } = setup(text);
  for (const width of [100, 45, 80]) {
    assert.match(h.paint(width), /powershell/);
    assert.equal(click(h, 'powershell', width)?.handled, true);
    await tick();
    assert.equal(copied.at(-1), command);
    assert.match(h.paint(width), /powershell /);
    for (const line of h.chat.render(width)) assert.ok(visibleWidth(line) <= width);
  }
  await bridge.copyLatest('answer');
  assert.equal(copied.at(-1), text);
  assert.equal(JSON.stringify(source), before);
  bridge.dispose();
  assert.doesNotMatch(h.paint(), /Agent answer|╭─ powershell/);
});

test('code copy preserves tabs, indentation, genuine line breaks and trailing blank lines', async () => {
  const code = '\tfirst\n  second\n\n';
  const text = `1. Run:\n   \`\`\`text\n${code.split('\n').map(line => '   ' + line).join('\n')}\n   \`\`\``;
  const { h, copied, bridge } = setup(text);
  assert.equal(fragments(text)[0].text, code);
  click(h, 'text', 55); await tick();
  assert.equal(copied.at(-1), code);
  bridge.dispose();
});

test('quote copy removes quote markers but preserves original Markdown and real line breaks', async () => {
  const text = '> Continue **TASK-1**, ' + 'long prompt '.repeat(15) + '\n> next line\n>\n> last paragraph';
  const { h, copied, bridge } = setup(text);
  click(h, 'Tekst do skopiowania', 50); await tick();
  assert.equal(copied.at(-1), text.replace(/^> ?/gm, ''));
  bridge.dispose();
});

test('duplicate blocks have separate hit targets and numbered keyboard copies use document order', async () => {
  const { h, copied, bridge } = setup('```sh\none\n```\n\n```sh\ntwo\n```\n\n> three');
  const lines = h.chat.render(70).map(stripTerminalSequences);
  const y = lines.findIndex(line => line.includes('╭─ sh'));
  const secondY = lines.findIndex((line, i) => i > y && line.includes('╭─ sh'));
  const x = visibleWidth(lines[secondY].split('󰆏')[0]);
  h.chat.handleMouse({ type: 'click', button: 'left', x, y: secondY, width: 70, height: lines.length });
  await tick(); assert.equal(copied.at(-1), 'two');
  await bridge.copyLatestBlock(1); assert.equal(copied.at(-1), 'one');
  await bridge.copyLatestBlock(3); assert.equal(copied.at(-1), 'three');
  await bridge.copyLatestBlock(4); assert.equal(copied.length, 3);
  bridge.dispose();
});

test('separate assistant text parts keep the same fragment ordering for mouse and keyboard', async () => {
  const h = harness(async () => 'confirmed');
  const source = message('> first');
  source.content.push({ type: 'text', text: '> second' });
  h.chat.addChild(new AssistantMessageComponent(source));
  const bridge = h.mount();
  await bridge.copyLatestBlock(2);
  const lines = h.chat.render(70).map(stripTerminalSequences).filter(line => line.includes('╭─ Tekst'));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /󰆏/);
  assert.match(lines[1], //);
  bridge.dispose();
});

test('regular mode leaves the mouse to the terminal; block command still copies', async () => {
  const { h, copied, bridge } = setup('```sh\necho ok\n```');
  h.tui.mode = 'regular';
  assert.equal(click(h, 'sh', 70), undefined);
  assert.equal(copied.length, 0);
  await bridge.copyLatestBlock(1); assert.equal(copied[0], 'echo ok');
  bridge.dispose();
});

test('copy failure/unconfirmed never shows success and changed source resets feedback', async () => {
  for (const status of ['failed', 'unconfirmed', 'confirmed']) {
    const { h, bridge } = setup('```sh\necho ok\n```', status);
    click(h, 'sh', 70); await tick();
    assert.equal(h.paint(70).includes(''), status === 'confirmed');
    h.chat.children[0].updateContent(message('```sh\necho changed\n```'));
    assert.doesNotMatch(h.paint(70), //);
    bridge.dispose();
  }
});

test('narrow widths remain bounded and transformed Markdown retains native rendering', () => {
  const { h, bridge } = setup('```sh\n' + '界'.repeat(30) + '\n```\n\n> quoted');
  for (const width of [1, 5, 10, 25, 45, 100]) {
    for (const line of h.chat.render(width)) assert.ok(visibleWidth(line) <= width, `width ${width}`);
  }
  bridge.dispose();
  const native = new Markdown('original', 1, 0, getMarkdownTheme(), undefined, { transform: () => '```sh\nchanged\n```' });
  const decorated = fragmentMarkdown(native, () => { throw new Error('Transformed text must not be copied as source'); });
  assert.deepEqual(decorated.render(60), native.render(60));
});
