import { basename, win32 } from 'node:path';
import { truncateToWidth, visibleWidth, stripTerminalSequences } from '@earendil-works/pi-tui';
const clean = value => stripTerminalSequences(String(value)).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
const fmt = n => n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`;
const known = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
export const variants = ['full', 'a', 'b', 'c', 'd', 'e', 'f'];
export function footerVariant(facts, variant) {
  const compact = variant === 'd', space = compact ? '' : ' ';
  const fullPath = clean(facts.cwd ?? '');
  const directory = ['d', 'e', 'f'].includes(variant) ? (fullPath.includes('\\') ? win32.basename(fullPath) : basename(fullPath)) : fullPath;
  const branch = facts.branch ? ` ( ${clean(facts.branch)})` : '';
  const fields = [];
  if (facts.model) fields.push(`${space}${clean(facts.model)}`);
  if (facts.thinking) fields.push(`${space}${clean(facts.thinking)}`);
  if (['full', 'a', 'b'].includes(variant)) {
    if (known(facts.input)) fields.push(`󰕒 ${fmt(facts.input)}`);
    if (known(facts.output)) fields.push(`󰇚 ${fmt(facts.output)}`);
  }
  if (variant !== 'f' && known(facts.contextPercent)) fields.push(`󰈸${space}${facts.contextPercent.toFixed(1)}%`);
  // Only callers with identified quota semantics may supply these; the Pi adapter does not invent them.
  const quota = facts.quota;
  if (!['e', 'f'].includes(variant) && known(quota?.percent)) {
    if (variant === 'full') {
      const bar = '▰'.repeat(Math.min(8, Math.max(0, Math.round(quota.percent * 8 / 100)))).padEnd(8, '▱');
      fields.push(`${[quota.label, quota.window].filter(Boolean).map(clean).join(' ')} [${bar}] ${quota.percent}%`.trim());
    } else fields.push(`${quota.percent}%`);
    if (['full', 'a'].includes(variant) && quota.resetIn) fields.push(`󰑐 ${clean(quota.resetIn)}`);
  }
  return [` ${directory}${branch}`, ...(fields.length ? [fields.join(' • ')] : [])];
}
export function renderFooter(facts, width) {
  width = Math.max(0, width);
  for (const variant of variants) {
    const lines = footerVariant(facts, variant);
    if (lines.every(line => visibleWidth(line) <= width)) return { variant, lines };
  }
  const lines = footerVariant(facts, 'f');
  // Below f: preserve branch when it fits, then clip explicitly rather than wrap.
  if (facts.branch) {
    const branch = ` ( ${clean(facts.branch)})`;
    if (visibleWidth(branch) + 2 < width) lines[0] = truncateToWidth(lines[0].slice(0, -branch.length), width - visibleWidth(branch)) + branch;
  }
  return { variant: 'clipped', lines: lines.map(line => truncateToWidth(line, width)) };
}
