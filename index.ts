import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR_NAME } from '@earendil-works/pi-coding-agent';
import { loadConfig } from './src/config.mjs';
import { PiAdapter, customActivity } from './src/pi-adapter.mjs';
import { BranchRuns } from './src/async-activity/branch-runs.mjs';
import { SubagentsAdapter } from './src/async-activity/subagents-adapter.mjs';
import { nestedResult } from './src/async-activity/nested-results.mjs';
import { mountTranscript } from './src/transcript/ui-bridge.mjs';
import { renderFooter } from './src/footer/render-footer.mjs';
import { QuotaMonitor } from './src/footer/quota.mjs';
import { mountNavigation } from './src/editor.mjs';
import { AsyncView } from './src/async-activity/async-view.mjs';
import { activateDiagnostics } from './src/diagnostics.mjs';

// Composition/lifecycle only. No session writes, model hooks or pi-subagents settings changes.
export default function visualClarity(pi) {
  let ctx, config, data, observer, bridge, panel, diagnostics, unmountEditor, quota, disposed = true;
  const store = new BranchRuns();
  const changed = () => panel?.update(store);
  function dispose() {
    if (disposed) return; disposed = true;
    quota?.dispose(); diagnostics?.dispose(); observer?.dispose(); panel?.dispose(); bridge?.dispose(); unmountEditor?.();
    if (ctx?.mode === 'tui') { ctx.ui.setWidget('pi-visual-clarity.async', undefined); if (config?.footer) ctx.ui.setFooter(undefined); }
    quota = diagnostics = observer = panel = bridge = unmountEditor = undefined;
  }
  function replay(envelopes) {
    for (const notification of [false, true]) for (const envelope of envelopes)
      if (Boolean(envelope.notification) === notification) observer.observe(envelope, data.toolCalls);
  }
  function updateBranch(context) {
    const added = data.reset(context);
    if (config.asyncActivity.enabled) replay(added);
  }
  function bindBranch(context, compact) {
    observer?.dispose(); bridge?.dispose();
    data = new PiAdapter(context);
    if (!compact || store.scope?.sessionId !== data.scope.sessionId || !data.entries.some(e => e.id === store.scope.leaf)) store.reset(data.scope);
    if (!config.asyncActivity.enabled) return;
    observer = new SubagentsAdapter(pi.events, store, changed, { launches: data.toolCalls,
      readNested: config.asyncActivity.nestedResults ? nestedResult : undefined });
    replay(data.envelopes);
    void observer.start();
  }
  function mount(context, compact = false) {
    dispose(); ctx = context;
    const warnings = new Set();
    config = loadConfig(dirname(fileURLToPath(import.meta.url)), ctx.cwd, ctx.isProjectTrusted(), warning => warnings.add(warning), CONFIG_DIR_NAME);
    if (!config.enabled || ctx.mode !== 'tui') return;
    disposed = false;
    bindBranch(ctx, compact);
    // Footer factory supplies TUI access without replacing editor/focus or opening a dialog.
    // A temporary widget factory is used when the footer is disabled.
    const connect = tui => {
      if (config.transcript && !bridge) {
        bridge = mountTranscript(tui, ctx);
        bridge?.setBusy(!ctx.isIdle());
      }
      if (config.promptNavigation && !unmountEditor) unmountEditor = mountNavigation(ctx, tui);
      if (config.asyncActivity.enabled && !panel) {
        panel = new AsyncView(tui, { ...config.asyncActivity, isQualifiedModel: (provider, id) => {
          const base = id.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, '');
          return Boolean(ctx.modelRegistry?.find?.(provider, id) ?? (base !== id && ctx.modelRegistry?.find?.(provider, base)));
        } });
        changed();
      }
    };
    if (config.footer) ctx.ui.setFooter((tui, _theme, provider) => {
      connect(tui);
      quota?.dispose();
      quota = new QuotaMonitor(() => tui.requestRender());
      quota.update(ctx);
      const monitor = quota, off = provider.onBranchChange(() => tui.requestRender());
      return { render: width => renderFooter({ ...data.facts(provider), quota: monitor.facts(ctx.model) }, width).lines,
        invalidate() {}, dispose() { monitor.dispose(); off(); } };
    });
    if (config.asyncActivity.enabled || (config.transcript || config.promptNavigation) && !config.footer) ctx.ui.setWidget('pi-visual-clarity.async', tui => {
      connect(tui);
      return { render: width => panel?.render(width) ?? [], handleMouse: event => panel?.handleMouse(event), invalidate() {}, dispose() { panel?.dispose(); } };
    });
    diagnostics = activateDiagnostics({ enabled: config.diagnostics.enabled, cwd: ctx.cwd, savedError: record => bridge?.savedError(record) });
    for (const warning of warnings) ctx.ui.notify(`pi-visual-clarity: ${warning}`, 'warning');
  }
  pi.on('session_start', (_event, context) => mount(context));
  pi.on('session_shutdown', dispose);
  pi.on('session_tree', (_event, context) => { if (!disposed) mount(context); });
  pi.on('session_compact', (_event, context) => { if (!disposed) mount(context, true); });
  pi.on('before_agent_start', (event, context) => {
    if (disposed) return;
    bridge?.setBusy(true);
    if (event.messageType === 'custom' && event.message?.customType === 'subagent-notify') {
      const previous = context.sessionManager.getBranch().findLast(e => e.type === 'message' && ['user', 'assistant', 'toolResult'].includes(e.message.role));
      if (previous?.message.role === 'assistant' && !previous.message.content.some(b => b.type === 'toolCall')) bridge?.observeWake(event.message);
    }
  });
  pi.on('agent_settled', (_event, context) => {
    if (disposed) return;
    bridge?.setBusy(false); updateBranch(context); quota?.update(context);
  });
  pi.on('model_select', (_event, context) => {
    if (!disposed) { ctx = context; updateBranch(context); quota?.update(context); }
  });
  pi.on('tool_call', (event, context) => {
    if (disposed || event.parentToolCallId || event.toolName !== 'subagent') return;
    const entry = context.sessionManager.getBranch().findLast(e => e.type === 'message' && e.message.role === 'assistant' && e.message.content.some(b => b.type === 'toolCall' && b.id === event.toolCallId && b.name === 'subagent'));
    if (entry) {
      for (const call of entry.message.content) data.remember(call);
      if (event.input) data.toolCalls.set(event.toolCallId, event.input);
    }
  });
  for (const name of ['tool_execution_update', 'tool_execution_end']) pi.on(name, event => {
    if (!observer || event.parentToolCallId) return;
    const details = (event.partialResult ?? event.result)?.details;
    if (event.toolName === 'bg_wait' && details?.mode === 'management') observer.observe({ notification: true, details }, data.toolCalls);
    if (event.toolName !== 'subagent') return;
    const envelope = data.toolEnvelope(event.toolCallId, details, event.args, name === 'tool_execution_update');
    if (envelope) observer.observe(envelope, data.toolCalls);
  });
  pi.on('message_end', event => {
    if (!observer || event.message.role !== 'custom') return;
    const envelope = customActivity(event.message);
    if (envelope) observer.observe(envelope, data.toolCalls);
  });
  pi.registerCommand('clarity', {
    description: 'Visual clarity: on | off | copy prompt/answer | activity up/down/hide/show/details',
    handler: async (args, context) => {
      const [action, target] = args.trim().split(/\s+/);
      if (action === 'off') { dispose(); return; }
      if (action === 'on') { mount(context); return; }
      if (action === 'copy' && ['prompt', 'answer'].includes(target)) { await bridge?.copyLatest(target); return; }
      if (action === 'activity' && observer) {
        if (target === 'up' || target === 'down') panel?.scroll(target === 'up' ? -1 : 1);
        else if (target === 'hide' || target === 'show') panel?.setVisible(target === 'show');
        else if (target === 'details') {
          const rows = [...store.runs.values()];
          const choice = await context.ui.select('Observed branch work (execution ≠ outcome ≠ acceptance)', rows.map(r => `${r.id} · ${r.label}`));
          const row = rows.find(r => choice?.startsWith(`${r.id} · `));
          if (row) await context.ui.select(row.label, Object.entries(row).filter(([key, value]) => value !== undefined && !key.endsWith('Rank') && !['order', 'featureId', 'selfStep'].includes(key)).map(([key, value]) => `${key}: ${value}`));
        }
        return;
      }
      context.ui.notify('Use /clarity on|off|copy prompt|copy answer|activity up|down|hide|show|details. Config changes apply on /reload.', 'info');
    },
  });
}
