import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR_NAME } from '@earendil-works/pi-coding-agent';
import { loadConfig } from './src/config.mjs';
import { attempt, compatibilityWarnings, effect, isRecord, notify, syncResult } from './src/compat.mjs';
import { PiAdapter, branchEntries, branchScope, customActivity, footerFacts, validScope } from './src/pi-adapter.mjs';
import { BranchRuns } from './src/async-activity/branch-runs.mjs';
import { SubagentsAdapter } from './src/async-activity/subagents-adapter.mjs';
import { isLaunchTool, isWaitTool } from './src/async-activity/run-fields.mjs';
import { nestedResult } from './src/async-activity/nested-results.mjs';
import { mountTranscript } from './src/transcript/ui-bridge.mjs';
import { renderFooter } from './src/footer/render-footer.mjs';
import { QuotaMonitor } from './src/footer/quota.mjs';
import { mountNavigation } from './src/editor.mjs';
import { AsyncView } from './src/async-activity/async-view.mjs';
import { activateDiagnostics } from './src/diagnostics.mjs';

const widgetKey = 'pi-visual-clarity.async';
// Pi can retain the provider while reloading every extension module.
const registeredBranchHooks = globalThis[Symbol.for('pi-visual-clarity.branch-hooks')] ??= new WeakSet();
const branchRelay = slot => () => slot.redraw?.();

function removeFooterBranchHook(provider, off, warning) {
  const failed = () => warning.deref()?.('footer', 'Pi branch redraw cleanup failed; footer updates on Pi redraws.');
  const removed = result => { if (result === false) failed(); else registeredBranchHooks.delete(provider); };
  effect(() => {
    const result = off();
    if (typeof result?.then === 'function') return Promise.resolve(result).then(removed);
    removed(result);
  }, failed);
}

function watchFooterBranch(provider, redraw, warn) {
  const unavailable = () => warn('footer', 'Pi branch redraw hook unavailable; footer still updates on Pi redraws.');
  return attempt(() => {
    if (typeof provider?.onBranchChange !== 'function') { unavailable(); return; }
    if (registeredBranchHooks.has(provider)) return;
    // Registration can attach even if it fails. Do not retry until removal is confirmed.
    const slot = {};
    registeredBranchHooks.add(provider);
    const off = syncResult(provider.onBranchChange(branchRelay(slot)));
    if (typeof off !== 'function') throw new TypeError('Invalid branch unsubscribe');
    slot.redraw = redraw;
    const warning = new WeakRef(warn);
    return () => {
      slot.redraw = undefined;
      removeFooterBranchHook(provider, off, warning);
    };
  }, unavailable);
}

const sameSession = (a, b) => a?.sessionId === b.sessionId && a?.sessionFile === b.sessionFile;
const continues = (scope, data) => sameSession(scope, data.scope) && (scope.leaf === null || scope.leaf === data.scope.leaf ||
  data.entries.some(entry => entry.id === scope.leaf));
const validData = data => validScope(data.scope) && Array.isArray(data.entries) && data.toolCalls instanceof Map;
const interactive = context => context?.mode === 'tui' && isRecord(context.ui) && typeof context.cwd === 'string' &&
  Boolean(context.cwd) && typeof context.isProjectTrusted === 'function';

// Composition/lifecycle only. No session writes, model hooks or pi-subagents settings changes.
export default function visualClarity(pi) {
  let ctx, warningContext, config, data, observer, bridge, panel, diagnostics, unmountEditor, quota, failPanel, failQuota, mountId;
  const store = new BranchRuns(), surfaces = new Set(), replaced = new Set();
  const warn = compatibilityWarnings(() => warningContext);
  const rememberWarningTarget = context => attempt(() => {
    const ui = context?.ui;
    if (context?.mode === 'tui' && typeof ui?.notify === 'function') warningContext = { ui };
  });
  const changed = () => attempt(() => panel?.update(store), failPanel);
  function dispose() {
    mountId = undefined;
    for (const clear of surfaces) clear();
    surfaces.clear();
    attempt(() => diagnostics?.dispose(), () => warn('diagnostics', 'cleanup failed.'));
    attempt(() => observer?.dispose(), () => warn('pi-subagents observer', 'cleanup failed.'));
    attempt(() => bridge?.dispose(), () => warn('transcript', 'cleanup failed.'));
    attempt(() => unmountEditor?.(), () => warn('prompt navigation', 'cleanup failed.'));
    quota = diagnostics = observer = panel = bridge = unmountEditor = data = undefined;
  }
  function replay(envelopes) {
    if (!Array.isArray(envelopes)) throw new TypeError('Invalid branch replay');
    const valid = envelopes.filter(envelope => {
      if (isRecord(envelope) && ['notification', 'slash'].every(key => envelope[key] === undefined || typeof envelope[key] === 'boolean') &&
          (envelope.notification || envelope.slash || typeof envelope.toolCallId === 'string')) return true;
      observer.badEvent(); return false;
    });
    for (const notification of [false, true]) for (const envelope of valid)
      if (Boolean(envelope.notification) === notification) observer.observe(envelope, data.toolCalls);
  }
  function bindBranch(next, retain) {
    observer?.dispose(); observer = undefined; data = next;
    if (retain) store.scope = next.scope;
    else store.reset(next.scope);
    if (config.asyncActivity.enabled) {
      const bus = attempt(() => pi.events, () => warn('pi-subagents observer', 'Pi event bus unavailable; using branch evidence.'));
      const adapter = observer = new SubagentsAdapter(bus, store, changed, { launches: data.toolCalls, warning: warn,
        readNested: config.asyncActivity.nestedResults ? (row, dir, file) => nestedResult(row, dir, file, undefined,
          () => { if (adapter.current()) adapter.badEvent(); }) : undefined });
      replay(data.envelopes);
      effect(() => adapter.start(), () => {
        if (observer === adapter) warn('pi-subagents observer', 'observer startup failed; using branch evidence.');
      });
    }
    changed();
  }
  function clearBranch() {
    observer?.dispose(); observer = data = undefined;
    store.reset(undefined); store.reasons.add('Pi branch evidence unavailable'); changed();
  }
  function branchFailed() {
    clearBranch();
    warn('branch data', 'Pi session or replay shape incompatible; branch activity and token totals unavailable.');
  }
  function updateBranch(context) {
    if (!data) {
      const next = new PiAdapter(context);
      if (!validData(next)) throw new TypeError('Invalid Pi adapter');
      bindBranch(next, false); return;
    }
    const previous = data.scope, added = syncResult(data.reset(context));
    if (!validData(data) || observer && !Array.isArray(added)) throw new TypeError('Invalid Pi reset');
    if (!continues(previous, data)) { bindBranch(data, false); return; }
    store.scope = data.scope;
    if (observer) replay(added);
  }

  // Pi signals replacement through component disposal; never clear a slot after losing it.
  function surface(name, set, build) {
    if (replaced.has(name)) return false;
    const id = mountId;
    let owned = false, broken = false, cleanup;
    const release = () => { const off = cleanup; cleanup = undefined; effect(() => off?.(), cleanupFailed); };
    const cleanupFailed = () => warn(name, 'Pi component cleanup failed.');
    const clear = () => {
      if (!owned) return;
      owned = false;
      effect(() => set(undefined), cleanupFailed); release();
    };
    const fail = () => {
      if (broken || id !== mountId) return;
      broken = true; release();
      warn(name, 'Pi component hooks unavailable or callback failed; custom view disabled.');
      queueMicrotask(clear);
    };
    surfaces.add(clear);
    effect(() => set((...args) => {
      const empty = { render: () => [], invalidate() {} };
      if (id !== mountId || broken) return empty;
      owned = true;
      const component = attempt(() => build(fail, off => { cleanup = off; }, ...args), fail);
      return {
        render(width) {
          if (!owned || broken) return [];
          return attempt(() => {
            const lines = syncResult(component.render(width));
            if (!Array.isArray(lines) || lines.includes(undefined) || !lines.every(line => typeof line === 'string')) throw new TypeError('Invalid view lines');
            return lines;
          }, fail) ?? [];
        },
        invalidate() { if (owned && !broken) attempt(() => syncResult(component.invalidate?.()), fail); },
        handleMouse(event) { if (owned && !broken) return attempt(() => syncResult(component.handleMouse?.(event)), fail); },
        dispose() {
          if (owned && id === mountId) replaced.add(name);
          owned = false; release();
        },
      };
    }), fail);
    return owned && !broken;
  }
  function mount(context, compact = false) {
    if (!mountId && ['rpc', 'json', 'print'].includes(context?.mode)) return;
    const ui = context?.ui;
    if (!warningContext) rememberWarningTarget(context);
    const skip = reason => {
      // A missed lifecycle callback cannot establish that the previously observed branch is still active.
      if (mountId) clearBranch();
      warn('Pi context', `${reason}; view setup skipped. Retry with /clarity on.`);
    };
    if (!interactive(context)) { skip('interactive context hooks unavailable'); return; }
    const trusted = attempt(() => syncResult(context.isProjectTrusted()));
    if (typeof trusted !== 'boolean') { skip('project trust state unavailable'); return; }
    const warnings = new Set();
    const nextConfig = loadConfig(dirname(fileURLToPath(import.meta.url)), context.cwd, trusted, warning => warnings.add(warning), CONFIG_DIR_NAME);
    dispose(); ctx = context; rememberWarningTarget(context); config = nextConfig;
    if (!config.enabled) return;
    mountId = {};
    attempt(() => {
      const next = new PiAdapter(ctx);
      if (!validData(next)) throw new TypeError('Invalid Pi adapter');
      bindBranch(next, compact && continues(store.scope, next));
    }, branchFailed);

    // Public factories supply TUI access without replacing editor/focus or opening a dialog.
    let connected = false;
    const connect = tui => {
      if (connected) return;
      connected = Boolean(tui && typeof tui.requestRender === 'function');
      if (config.transcript) attempt(() => {
        bridge = mountTranscript(tui, ctx, { warn });
        if (bridge) {
          const idle = attempt(() => syncResult(ctx.isIdle()));
          if (typeof idle === 'boolean') bridge.setBusy(!idle);
          else warn('transcript', 'Pi idle state unavailable; initial live activity state omitted.');
        }
      }, () => warn('transcript', 'Pi transcript mount failed; native view retained.'));
      if (config.promptNavigation) attempt(() => { unmountEditor = mountNavigation(ctx, tui, warn); },
        () => warn('prompt navigation', 'Pi editor mount failed; native editing retained.'));
    };
    const hasFooter = config.footer && surface('footer', factory => ui.setFooter(factory), (fail, cleanup, tui, _theme, provider) => {
      connect(tui);
      let off;
      const redraw = () => { if (quota === monitor) effect(() => tui.requestRender(), fail); };
      const monitor = quota = new QuotaMonitor(redraw);
      failQuota = fail;
      cleanup(() => {
        if (quota === monitor) quota = undefined;
        attempt(() => monitor.dispose(), () => warn('footer', 'account monitor cleanup failed.'));
        return off?.();
      });
      if (typeof tui.requestRender !== 'function') throw new TypeError('Invalid footer hooks');
      off = watchFooterBranch(provider, redraw, warn);
      monitor.update(ctx);
      return { render: width => renderFooter({ ...footerFacts(ctx, provider, data, warn), quota: monitor.facts(ctx.model) }, width).lines };
    });
    if (config.asyncActivity.enabled || (config.transcript || config.promptNavigation) && !hasFooter)
      surface('Async activity', factory => ui.setWidget(widgetKey, factory), (fail, cleanup, tui) => {
        connect(tui);
        if (config.asyncActivity.enabled) {
          const view = panel = new AsyncView(tui, { ...config.asyncActivity, onFailure: fail, isQualifiedModel: (provider, id) => attempt(() => {
            const found = id => {
              const result = syncResult(ctx.modelRegistry?.find?.(provider, id));
              if (result == null) return false;
              if (!isRecord(result) || result.id !== id) throw new TypeError('Invalid Pi model lookup');
              return true;
            };
            const base = id.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, '');
            return found(id) || base !== id && found(base);
          }, () => warn('Async activity', 'Pi model lookup failed; full model labels retained.')) });
          failPanel = fail;
          cleanup(() => { if (panel === view) panel = undefined; view.dispose(); });
          changed();
        }
        return { render: width => panel?.render(width) ?? [], handleMouse: event => panel?.handleMouse(event) };
      });
    diagnostics = attempt(() => activateDiagnostics({ enabled: config.diagnostics.enabled, cwd: ctx.cwd, savedError: record => bridge?.savedError(record) }),
      () => warn('diagnostics', 'capture hooks unavailable.'));
    for (const warning of warnings) notify(ctx, `pi-visual-clarity: ${warning}`, 'warning');
  }
  const mountFailed = () => warn('Pi context', 'extension mount failed; check the Pi version and configuration.');
  const on = (name, handler) => pi.on(name, (...args) => attempt(() => handler(...args), () => {
    if (name === 'session_start' || name === 'session_tree' || name === 'session_compact') mountFailed();
    else warn('Pi events', `incompatible ${name} callback data; update skipped.`);
  }));
  on('session_start', (_event, context) => mount(context));
  on('session_shutdown', dispose);
  on('session_tree', (_event, context) => { if (mountId) mount(context); });
  on('session_compact', (_event, context) => { if (mountId) mount(context, true); });
  on('before_agent_start', (event, context) => {
    if (!mountId || !bridge) return;
    bridge.setBusy(true);
    if (event.messageType === 'custom' && event.message?.customType === 'subagent-notify') {
      const previous = branchEntries(context).findLast(e => e.type === 'message' && ['user', 'assistant', 'toolResult'].includes(e.message.role));
      if (previous?.message.role === 'assistant' && !previous.message.content.some(b => b.type === 'toolCall')) bridge.observeWake(event.message);
    }
  });
  function settle(context) {
    attempt(() => updateBranch(context), branchFailed);
    if (typeof context?.cwd === 'string') attempt(() => quota?.update(context), failQuota);
  }
  on('agent_settled', (_event, context) => {
    if (!mountId) return;
    bridge?.setBusy(false); settle(context);
  });
  on('model_select', (_event, context) => {
    if (!mountId) return;
    if (interactive(context)) { ctx = context; rememberWarningTarget(context); }
    settle(context);
  });
  on('tool_call', (event, context) => {
    if (!observer || !event.parentToolCallId && !isLaunchTool(event.toolName)) return;
    const scope = branchScope(context), entries = branchEntries(context, scope);
    if (!continues(data.scope, { scope, entries })) return;
    if (event.parentToolCallId) {
      const root = data.calls.get(event.parentToolCallId)?.rootToolCallId ?? event.parentToolCallId;
      const entry = entries.findLast(e => e.type === 'message' && e.message.role === 'assistant' &&
        e.message.content.some(b => b.type === 'toolCall' && b.id === root));
      if (entry) {
        for (const call of entry.message.content) data.remember(call);
        data.rememberNested(event);
      }
      return;
    }
    const entry = entries.findLast(e => e.type === 'message' && e.message.role === 'assistant' && e.message.content.some(b => b.type === 'toolCall' && b.id === event.toolCallId && b.name === event.toolName));
    if (entry && typeof event.toolCallId === 'string') {
      for (const call of entry.message.content) data.remember(call, call.id === event.toolCallId ? event.input : undefined);
    }
  });
  for (const name of ['tool_execution_update', 'tool_execution_end']) on(name, event => {
    if (!observer || event.parentToolCallId && !data.calls.has(event.parentToolCallId)) return;
    const details = (event.partialResult ?? event.result)?.details;
    if (isWaitTool(event.toolName) && details?.mode === 'management') observer.observe({ notification: true, details }, data.toolCalls);
    const call = data.calls.get(event.toolCallId);
    const root = event.parentToolCallId && (data.calls.get(event.parentToolCallId)?.rootToolCallId ?? event.parentToolCallId);
    if (!isLaunchTool(event.toolName) || call?.name !== event.toolName || call.rootToolCallId !== (root || undefined)) return;
    const envelope = data.toolEnvelope(event.toolCallId, details, event.args, name === 'tool_execution_update');
    if (envelope) observer.observe(envelope, data.toolCalls);
  });
  on('message_end', event => {
    if (!observer || event.message.role !== 'custom') return;
    const envelope = customActivity(event.message);
    if (envelope) observer.observe(envelope, data.toolCalls);
  });
  pi.registerCommand('clarity', {
    description: 'Visual clarity: on | off | copy prompt/answer/block N | activity up/down/hide/show/details',
    handler: async (args, context) => {
      try {
        const [action, target, index] = args.trim().split(/\s+/);
        if (action === 'off') { dispose(); return; }
        if (action === 'on') { attempt(() => mount(context), mountFailed); return; }
        if (action === 'copy' && ['prompt', 'answer'].includes(target)) { await bridge?.copyLatest(target); return; }
        if (action === 'copy' && target === 'block' && /^[1-9]\d*$/.test(index ?? '') && Number.isSafeInteger(Number(index))) {
          await bridge?.copyLatestBlock(Number(index)); return;
        }
        if (action === 'activity' && mountId && config.asyncActivity.enabled) {
          if (target === 'up' || target === 'down') attempt(() => panel?.scroll(target === 'up' ? -1 : 1), failPanel);
          else if (target === 'hide' || target === 'show') attempt(() => panel?.setVisible(target === 'show'), failPanel);
          else if (target === 'details') {
            const current = observer, rows = [...store.runs.values()];
            const choice = await context.ui.select('Observed branch work (execution ≠ outcome ≠ acceptance)', rows.map(r => `${r.id} · ${r.label}`));
            if (observer !== current || !mountId || typeof choice !== 'string') return;
            const row = rows.find(r => choice.startsWith(`${r.id} · `));
            if (row) await context.ui.select(row.label, Object.entries(row).filter(([key, value]) => value !== undefined && !key.endsWith('Rank') && !['order', 'featureId', 'selfStep'].includes(key)).map(([key, value]) => `${key}: ${value}`));
          }
          return;
        }
        notify(context, 'Use /clarity on|off|copy prompt|copy answer|copy block N|activity up|down|hide|show|details. Config changes apply on /reload.', 'info');
      } catch { warn('/clarity', 'command callback failed; affected action skipped.'); }
    },
  });
}
