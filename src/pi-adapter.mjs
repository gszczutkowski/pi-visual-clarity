// Public Pi data acquisition. Private component access stays in ui-bridge.mjs.
import { attempt, isRecord, syncResult } from './compat.mjs';
import { launchMode } from './async-activity/run-fields.mjs';

function launchArgs(saved, live) {
  const mode = launchMode(saved);
  if (!mode) return;
  if (live === undefined) return saved;
  if (!isRecord(live)) return;
  const merged = { ...saved, ...live };
  if (launchMode(merged) === mode) return merged;
}

export function branchEntries(ctx, scope = branchScope(ctx)) {
  const entries = syncResult(ctx?.sessionManager?.getBranch?.());
  if (!Array.isArray(entries) || entries.includes(undefined) || !entries.every((entry, index) => isRecord(entry) && typeof entry.type === 'string' &&
      typeof entry.id === 'string' && Boolean(entry.id) && (index ? entry.parentId === entries[index - 1]?.id :
        entry.parentId === null || typeof entry.parentId === 'string') &&
      (entry.type !== 'message' || isRecord(entry.message) && typeof entry.message.role === 'string' &&
        (entry.message.role !== 'assistant' || Array.isArray(entry.message.content) &&
          !entry.message.content.includes(undefined) && entry.message.content.every(block => isRecord(block) && typeof block.type === 'string'))))) {
    throw new TypeError('Invalid Pi branch');
  }
  if ((entries.at(-1)?.id ?? null) !== scope.leaf) throw new TypeError('Pi branch leaf mismatch');
  return entries;
}

export function branchScope(ctx) {
  const manager = ctx?.sessionManager;
  const scope = { sessionId: syncResult(manager?.getSessionId?.()), sessionFile: syncResult(manager?.getSessionFile?.()),
    leaf: syncResult(manager?.getLeafId?.()) };
  if (!validScope(scope)) throw new TypeError('Invalid Pi branch scope');
  return scope;
}

export function validScope(scope) {
  return typeof scope?.sessionId === 'string' && Boolean(scope.sessionId) &&
    (scope.sessionFile == null || typeof scope.sessionFile === 'string') &&
    (scope.leaf === null || typeof scope.leaf === 'string' && Boolean(scope.leaf));
}

export function footerFacts(ctx, provider, data, warn) {
  const invalid = () => warn('footer', 'Pi footer facts unavailable; affected fields omitted.');
  const optionalText = value => {
    if (value == null || typeof value === 'string') return value ?? undefined;
    invalid();
  };
  const git = attempt(() => syncResult(provider.getGitBranch()), invalid);
  const usage = attempt(() => syncResult(ctx.getContextUsage()), invalid);
  const percent = usage?.percent;
  if (usage != null && (!isRecord(usage) || percent != null && !Number.isFinite(percent))) invalid();
  if (data?.invalidUsage) warn('footer', 'incomplete Pi branch usage; affected token totals omitted.');
  return { cwd: ctx.cwd, branch: optionalText(git), model: optionalText(ctx.model?.id),
    thinking: optionalText(ctx.thinkingLevel), input: data?.input, output: data?.output,
    contextPercent: Number.isFinite(percent) ? percent : undefined };
}
export const sourceText = content => typeof content === 'string' ? content : Array.isArray(content)
  ? content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n') : '';
export const visibleThinking = content => Array.isArray(content) ? content.filter(b => b?.type === 'thinking' && !b.redacted && typeof b.thinking === 'string').map(b => b.thinking).join('\n\n') : '';

export function customActivity(message) {
  const { customType, details } = message;
  if (customType === 'subagent-notify' || customType === 'subagent-wait-subscription') return { notification: true, details };
  if (customType === 'subagent-slash-result') {
    const result = details?.result?.details;
    if (result?.runId !== undefined || result?.asyncId !== undefined)
      return { slash: true, requestId: details.requestId, details: result };
  }
}

export class PiAdapter {
  toolCalls = new Map();
  order = new Map();
  remember(call, input) {
    if (call?.type !== 'toolCall' || call.name !== 'subagent' || typeof call.id !== 'string' || !call.id) return;
    if (!this.order.has(call.id)) this.order.set(call.id, this.order.size);
    this.toolCalls.set(call.id, launchArgs(call.arguments, input) ?? launchArgs(call.arguments));
  }
  toolEnvelope(toolCallId, details, args, partial = false) {
    if (!this.toolCalls.has(toolCallId)) return;
    return { toolCallId, details, args: launchArgs(this.toolCalls.get(toolCallId), args), partial, order: this.order.get(toolCallId) };
  }
  constructor(ctx) { syncResult(this.reset(ctx)); }
  reset(ctx) {
    const scope = branchScope(ctx), entries = branchEntries(ctx, scope);
    const previous = this.scope?.leaf;
    this.scope = scope;
    this.entries = entries;
    this.toolCalls.clear(); this.order.clear(); this.envelopes = [];
    const totals = { input: 0, output: 0 };
    let sawAssistant = false, previousCount = previous == null ? 0 : undefined;
    for (const entry of this.entries) {
      if (entry.parentId === previous && previous) previousCount = this.envelopes.length;
      const custom = entry.type === 'custom_message' ? entry : entry.type === 'message' && entry.message.role === 'custom' ? entry.message : undefined;
      const activity = custom && customActivity(custom);
      if (activity) this.envelopes.push(activity);
      if (entry.type !== 'message') continue;
      const message = entry.message;
      if (message.role === 'assistant') {
        for (const b of message.content) this.remember(b);
        sawAssistant = true;
        for (const key of ['input', 'output']) {
          const count = isRecord(message.usage) ? message.usage[key] : undefined;
          totals[key] = Number.isSafeInteger(count) && count >= 0 ? totals[key] + count : NaN;
        }
      }
      if (message.role === 'toolResult' && message.toolName === 'subagent') {
        const envelope = this.toolEnvelope(message.toolCallId, message.details);
        if (envelope) this.envelopes.push(envelope);
      }
      if (message.role === 'toolResult' && message.toolName === 'bg_wait' && message.details?.mode === 'management')
        this.envelopes.push({ notification: true, details: message.details });
    }
    this.input = sawAssistant && Number.isSafeInteger(totals.input) ? totals.input : undefined;
    this.output = sawAssistant && Number.isSafeInteger(totals.output) ? totals.output : undefined;
    this.invalidUsage = sawAssistant && (this.input === undefined || this.output === undefined);
    return previousCount === undefined ? [] : this.envelopes.slice(previousCount);
  }
}
