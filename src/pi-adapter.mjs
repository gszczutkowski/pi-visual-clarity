// Public Pi data acquisition. Private component access stays in ui-bridge.mjs.
export const sourceText = content => typeof content === 'string' ? content : Array.isArray(content)
  ? content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n') : '';
export const visibleThinking = content => Array.isArray(content) ? content.filter(b => b?.type === 'thinking' && !b.redacted && typeof b.thinking === 'string').map(b => b.thinking).join('\n\n') : '';

export function customActivity(message) {
  const { customType, details } = message;
  if (customType === 'subagent-notify' || customType === 'subagent-wait-subscription') return { notification: true, details };
  if (customType === 'subagent-slash-result' && details?.requestId && (details.result?.details?.runId || details.result?.details?.asyncId))
    return { slash: true, details: details.result.details };
}

export class PiAdapter {
  toolCalls = new Map();
  order = new Map();
  remember(call) {
    if (call.type !== 'toolCall' || call.name !== 'subagent' || !call.id) return;
    if (!this.order.has(call.id)) this.order.set(call.id, this.order.size);
    this.toolCalls.set(call.id, call.arguments ?? {});
  }
  toolEnvelope(toolCallId, details, args, partial = false) {
    if (!this.toolCalls.has(toolCallId)) return;
    const launch = this.toolCalls.get(toolCallId);
    return { toolCallId, details, args: args ? { ...launch, ...args } : launch, partial, order: this.order.get(toolCallId) };
  }
  constructor(ctx) { this.reset(ctx); }
  reset(ctx) {
    this.ctx = ctx;
    const previous = this.scope?.leaf;
    this.scope = { sessionId: ctx.sessionManager.getSessionId(), sessionFile: ctx.sessionManager.getSessionFile?.(), leaf: ctx.sessionManager.getLeafId() };
    this.entries = ctx.sessionManager.getBranch();
    this.toolCalls.clear(); this.order.clear(); this.envelopes = [];
    this.input = this.output = undefined;
    let previousCount = previous == null ? 0 : undefined;
    for (const entry of this.entries) {
      if (entry.parentId === previous && previous) previousCount = this.envelopes.length;
      const custom = entry.type === 'custom_message' ? entry : entry.type === 'message' && entry.message.role === 'custom' ? entry.message : undefined;
      const activity = custom && customActivity(custom);
      if (activity) this.envelopes.push(activity);
      if (entry.type !== 'message') continue;
      const message = entry.message;
      if (message.role === 'assistant') {
        for (const b of message.content ?? []) this.remember(b);
        if (typeof message.usage?.input === 'number') this.input = (this.input ?? 0) + message.usage.input;
        if (typeof message.usage?.output === 'number') this.output = (this.output ?? 0) + message.usage.output;
      }
      if (message.role === 'toolResult' && message.toolName === 'subagent') {
        const envelope = this.toolEnvelope(message.toolCallId, message.details);
        if (envelope) this.envelopes.push(envelope);
      }
      if (message.role === 'toolResult' && message.toolName === 'bg_wait' && message.details?.mode === 'management')
        this.envelopes.push({ notification: true, details: message.details });
    }
    return previousCount === undefined ? [] : this.envelopes.slice(previousCount);
  }
  facts(provider) {
    const usage = this.ctx.getContextUsage();
    return { cwd: this.ctx.cwd, branch: provider?.getGitBranch(), model: this.ctx.model?.id,
      thinking: this.ctx.thinkingLevel, input: this.input, output: this.output,
      contextPercent: usage?.percent == null ? undefined : usage.percent };
  }
}
