import { randomUUID } from 'node:crypto';

const record = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const number = x => typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : undefined;
const string = x => typeof x === 'string' && x.length ? x : undefined;
const outcomes = new Set(['complete', 'failed', 'partial', 'changes_required', 'rejected', 'blocked', 'not_verified', 'stopped']);
function role(value) {
  const key = typeof value === 'string' ? value.toLowerCase().replace(/[ _]+/g, '-') : 'other';
  return ({ 'feature-coordinator': 'coordinator', implementer: 'worker', implementation: 'worker', review: 'reviewer', test: 'tester', 'ui-tester': 'tester', 'visual-tester': 'tester', 'tester/ui-tester': 'tester' })[key] ?? key;
}
export function runFields(raw, id, parentId, evidenceRank = 1) {
  const r = record(raw), output = record(r.structuredOutput);
  // Only an enumerated structured status, not exit code, prose or acceptance report.
  const outcome = !r.structuredOutputFailed && outcomes.has(output.status) && (string(output.summary) || string(output.reason)) ? output.status : undefined;
  const resolved = record(r.resolvedModel);
  const reply = Array.isArray(r.messages) ? r.messages.findLast(m => m?.role === 'assistant' && string(m.provider) && string(m.model)) : undefined;
  const resolvedId = string(resolved.provider) && string(resolved.model);
  const modelId = resolvedId ?? (reply && (string(reply.responseModel) ?? reply.model));
  const actual = modelId && `${resolvedId ? resolved.provider : reply.provider}/${modelId}`;
  const label = string(r.label) ?? string(r.sessionName) ?? string(r.name) ?? string(r.task) ?? string(r.description);
  // Sparse terminal evidence must not outrank a real name just because it arrived later.
  const labelRank = !label ? 0 : label === (r.agent ?? r.role) ? 1 : string(r.label) || string(r.sessionName) || string(r.name) ? 3 : 2;
  return { id, parentId, evidenceRank, role: role(r.agent ?? r.role), label: label ?? id, labelRank,
    featureId: string(r.planTask?.taskId), executionState: string(r.execution?.status) ?? string(r.status) ?? string(r.state),
    workOutcome: outcome, explanation: outcome ? string(output.summary) ?? string(output.reason) : undefined,
    acceptance: string(r.acceptance?.status), parentDecision: r.acceptance?.parentDecision,
    model: actual, modelId, requestedModel: string(r.requestedModel) ?? string(r.model), thinking: string(r.thinking),
    turns: number(r.turnCount) ?? number(r.activity?.turnCount) ?? number(r.progress?.turnCount) ?? number(r.usage?.turns),
    tokens: number(r.tokens?.total) ?? number(r.activity?.tokens) ?? number(r.progress?.tokens) ?? (number(r.usage?.input) !== undefined && number(r.usage?.output) !== undefined ? r.usage.input + r.usage.output : undefined),
    durationMs: number(r.durationMs) ?? number(r.activity?.durationMs) ?? number(r.progress?.durationMs) ?? number(r.progressSummary?.durationMs) ?? (number(r.endedAt) !== undefined && number(r.startedAt) !== undefined ? number(r.endedAt - r.startedAt) : undefined),
    message: string(r.error) };
}

export function snapshotRows(snapshot, anchors, knownRuns = new Map()) {
  const rows = [], reasons = [];
  if (snapshot?.kind !== 'pi-subagents.async-status-snapshot' || snapshot.version !== 1 || !Array.isArray(snapshot.runs)) return { rows, reasons: ['snapshot unavailable'] };
  if (snapshot.omitted?.runs || snapshot.omitted?.children || snapshot.omitted?.byteLimitExceeded) reasons.push('bounded snapshot; counters are lower bounds');
  const visited = new WeakSet();
  function walk(node, root, parentId, path) {
    if (!node || typeof node !== 'object' || typeof node.id !== 'string' || node.kind === 'host-step') return;
    if (visited.has(node)) { reasons.push('duplicate/cyclic snapshot node omitted'); return; }
    visited.add(node);
    const id = node.kind === 'step' && !anchors.has(node.id) ? `${path}/${node.id}` : node.id;
    const children = Array.isArray(node.children) ? node.children.filter(c => c && typeof c === 'object' && c.kind !== 'host-step') : [];
    const ownerRole = role(node.agent ?? node.role ?? knownRuns.get(id)?.role);
    if (node.kind === 'workflow' || node.kind === 'subagent' && children.length > 1 && ownerRole === 'other') { for (const c of children) walk(c, root, parentId, id); return; }
    if (node.kind === 'subagent' && children.length === 1 && children[0].kind === 'step'
      && (ownerRole === 'other' || role(children[0].agent ?? children[0].role) === ownerRole)) {
      const fields = runFields({ ...node, ...children[0], id: node.id }, node.id, parentId);
      rows.push(fields);
      for (const c of Array.isArray(children[0].children) ? children[0].children : []) walk(c, root, node.id, id);
      return;
    }
    rows.push(runFields({ ...node, role: node.role ?? knownRuns.get(id)?.role }, id, parentId));
    for (const c of children) walk(c, root, id, id);
  }
  for (const root of snapshot.runs) {
    if (anchors.has(root?.id)) walk(root, root.id, undefined, root.id);
    else reasons.push('unbound snapshot roots omitted; branch attribution unknown');
  }
  return { rows, reasons };
}

export class SubagentsAdapter {
  constructor(bus, store, changed, { timeoutMs = 1500, debounceMs = 250 } = {}) {
    this.bus = bus; this.store = store; this.changed = changed; this.timeoutMs = timeoutMs; this.debounceMs = debounceMs;
    this.disposers = []; this.pending = new Set(); this.disposed = false; this.historyReasons = new Set();
  }
  async request(method) {
    if (this.disposed) return;
    const generation = this.store.generation, requestId = randomUUID();
    return new Promise(resolve => {
      let done = false, timer, off;
      const finish = value => {
        if (done) return; done = true; clearTimeout(timer); off?.(); this.pending.delete(cancel);
        resolve(!this.disposed && generation === this.store.generation ? value : undefined);
      };
      const cancel = () => finish(undefined);
      this.pending.add(cancel);
      off = this.bus.on(`subagents:rpc:v1:reply:${requestId}`, reply => {
        if (reply?.version === 1 && reply.requestId === requestId) finish(reply.success === true ? reply.data : undefined);
      });
      timer = setTimeout(cancel, this.timeoutMs);
      try { this.bus.emit('subagents:rpc:v1:request', { version: 1, requestId, method, params: {} }); }
      catch { cancel(); }
    });
  }
  async start() {
    this.disposers.push(this.bus.on('subagents:rpc:v1:ready', () => { if (!this.connecting) void this.connect(); }));
    await this.connect();
  }
  async connect() {
    if (this.disposed || this.connecting) return;
    this.connecting = true;
    try {
      const ping = await this.request('ping');
      if (this.disposed) return;
      if (!ping || ping.capabilities?.asyncStatusSnapshot?.version !== 1) {
        this.store.reasons.add('observer RPC unavailable; evidenced branch history only'); this.changed(); return;
      }
      for (const off of this.changeDisposers ?? []) off();
      this.changeDisposers = [];
      // Subscribe BEFORE the initial status read. Events are invalidations, never records.
      for (const name of new Set(Object.values(record(ping.events)).filter(x => typeof x === 'string' && x.startsWith('subagent:'))))
        this.changeDisposers.push(this.bus.on(name, () => this.invalidate()));
      await this.refresh();
    } finally { this.connecting = false; }
  }
  invalidate() {
    if (this.disposed) return;
    if (this.inFlight) { this.trailing = true; return; }
    if (!this.debounce) this.debounce = setTimeout(() => { this.debounce = undefined; void this.refresh(); }, this.debounceMs);
  }
  async refresh() {
    if (this.disposed) return;
    if (this.inFlight) { this.trailing = true; return; }
    this.inFlight = true;
    const generation = this.store.generation;
    try {
      const data = await this.request('status');
      if (this.disposed || generation !== this.store.generation) return;
      const result = snapshotRows(data?.asyncSnapshot, this.store.anchors, this.store.runs);
      this.store.merge(result.rows, generation);
      this.store.reasons = new Set([...this.historyReasons, ...result.reasons]);
      this.changed();
    } finally {
      this.inFlight = false;
      if (this.trailing && !this.disposed) { this.trailing = false; this.invalidate(); }
    }
  }
  recoverNested(children, parentId, nativeOwner, seen = new Set()) {
    const rows = [];
    if (!Array.isArray(children)) return rows;
    for (const child of children) {
      const id = string(child?.id);
      if (!id || seen.has(id) || child.parentRunId && child.parentRunId !== nativeOwner) {
        this.historyReasons.add('incomplete or conflicting nested history omitted'); continue;
      }
      seen.add(id); this.store.anchors.add(id);
      const steps = Array.isArray(child.steps) ? child.steps.filter(s => s && typeof s === 'object' && !Array.isArray(s)) : [];
      if (steps.length !== (child.steps?.length ?? 0)) this.historyReasons.add('malformed nested steps omitted');
      if (steps.length === 1 && child.mode !== 'workflow') {
        rows.push(runFields({ ...child, ...steps[0], tokens: child.totalTokens }, id, parentId, 2));
        rows.push(...this.recoverNested(steps[0].children, id, id, seen));
      } else if (steps.length) {
        for (const [index, step] of steps.entries()) {
          const stageId = `${id}/step:${index}`;
          rows.push(runFields(step, stageId, parentId, 2));
          rows.push(...this.recoverNested(step.children, stageId, id, seen));
        }
      } else if (child.mode !== 'workflow') rows.push(runFields({ ...child, tokens: child.totalTokens }, id, parentId, 2));
      rows.push(...this.recoverNested(child.children, steps.length === 1 && child.mode !== 'workflow' ? id : parentId, id, seen));
    }
    return rows;
  }
  observe({ toolCallId, notification, details, args }, branchToolCalls) {
    if (this.disposed || !notification && !branchToolCalls.has(toolCallId)) return;
    const d = record(details), rows = [];
    const rootId = string(d.runId) ?? string(d.asyncId);
    if (rootId) this.store.anchors.add(rootId);
    const launch = record(args);
    const single = string(launch.agent) && !launch.tasks && !launch.chain && !launch.action;
    if (rootId && single) rows.push(runFields(launch, rootId, undefined, 2));
    if (Array.isArray(d.runs) && notification) {
      for (const run of d.runs) {
        const runId = string(run?.runId) ?? string(run?.workflowRunId);
        if (!runId) continue;
        if (!this.store.anchors.has(runId)) { this.historyReasons.add('orphan notification omitted; no branch launch anchor'); continue; }
        if (run.agent !== 'workflow') rows.push(runFields(run, runId, undefined, 2));
        for (const child of Array.isArray(run.childRuns) ? run.childRuns : []) if (string(child?.runId)) {
          this.store.anchors.add(child.runId); rows.push(runFields(child, child.runId, run.agent === 'workflow' ? undefined : runId, 2));
        }
      }
    }
    if (Array.isArray(d.results) && rootId) {
      for (const result of d.results) {
        if (!Number.isSafeInteger(result?.index) || result.index < 0) { this.historyReasons.add('foreground stage identity unavailable'); continue; }
        const runId = string(result.runId) ?? rootId;
        // Own native run identity is stronger than a scoped foreground index.
        const key = runId !== rootId || d.mode === 'single' || single ? runId : `${rootId}/step:${result.index}`;
        if (runId !== rootId) {
          this.store.anchors.add(runId);
          this.store.alias(`${rootId}/${result.workflowKey ?? `step:${result.index}`}`, runId);
          this.store.alias(`${rootId}/${runId}`, runId);
        }
        const request = single ? launch : record((launch.tasks ?? launch.chain)?.[result.index]);
        rows.push(runFields({ ...request, ...result }, key, undefined, 2));
        rows.push(...this.recoverNested(result.children, key, runId));
      }
    }
    this.store.merge(rows);
    for (const reason of this.historyReasons) this.store.reasons.add(reason);
    this.changed();
    if (rootId && this.changeDisposers?.length) this.invalidate();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; clearTimeout(this.debounce);
    for (const cancel of [...this.pending]) cancel();
    for (const off of [...this.disposers, ...this.changeDisposers ?? []]) off();
    this.disposers = []; this.changeDisposers = [];
  }
}
