// Public Pi data acquisition. Private component access stays in ui-bridge.mjs.
export const sourceText = content => typeof content === 'string' ? content : Array.isArray(content)
  ? content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n') : '';
export const visibleThinking = content => Array.isArray(content) ? content.filter(b => b?.type === 'thinking' && !b.redacted && typeof b.thinking === 'string').map(b => b.thinking).join('\n\n') : '';

export class PiAdapter {
  constructor(ctx) { this.reset(ctx); }
  reset(ctx) {
    this.ctx = ctx;
    this.scope = { sessionId: ctx.sessionManager.getSessionId(), leaf: ctx.sessionManager.getLeafId() };
    this.entries = ctx.sessionManager.getBranch();
    this.toolCalls = new Set(); this.envelopes = [];
    const launches = new Map();
    this.input = this.output = undefined;
    for (const entry of this.entries) {
      if (entry.type === 'custom_message' && entry.customType === 'subagent-notify') this.envelopes.push({ notification: true, details: entry.details });
      if (entry.type !== 'message') continue;
      const message = entry.message;
      if (message.role === 'assistant') {
        for (const b of message.content ?? []) if (b.type === 'toolCall' && b.name === 'subagent') {
          this.toolCalls.add(b.id); launches.set(b.id, b.arguments);
        }
        if (typeof message.usage?.input === 'number') this.input = (this.input ?? 0) + message.usage.input;
        if (typeof message.usage?.output === 'number') this.output = (this.output ?? 0) + message.usage.output;
      }
      if (message.role === 'toolResult' && message.toolName === 'subagent') this.envelopes.push({ toolCallId: message.toolCallId, args: launches.get(message.toolCallId), details: message.details });
      if (message.role === 'custom' && message.customType === 'subagent-notify') this.envelopes.push({ notification: true, details: message.details });
    }
  }
  facts(provider) {
    const usage = this.ctx.getContextUsage();
    return { cwd: this.ctx.cwd, branch: provider?.getGitBranch(), model: this.ctx.model?.id,
      thinking: this.ctx.thinkingLevel, input: this.input, output: this.output,
      contextPercent: usage?.percent == null ? undefined : usage.percent };
  }
}
