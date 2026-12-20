import { randomUUID } from 'node:crypto';
import { list, record, nativeId, stageId, runFields, snapshotRows } from './run-fields.mjs';
export { runFields, snapshotRows };

const modes = new Set(['single', 'parallel', 'chain', 'workflow']);
const stepKey = value => Number.isSafeInteger(value) && value >= 0 ? `step:${value}` : undefined;
const isLaunch = args => !args?.action || args.action === 'resume';
const orphan = 'orphan notification omitted; no branch launch anchor';

export class SubagentsAdapter {
  constructor(bus, store, changed, { timeoutMs = 1500, debounceMs = 250, launches, readNested } = {}) {
    this.bus = bus; this.store = store; this.changed = changed; this.timeoutMs = timeoutMs; this.debounceMs = debounceMs;
    this.disposers = []; this.pending = new Set(); this.disposed = false; this.historyReasons = new Set();
    this.launches = launches; this.modes = new Map(); this.asyncRoots = new Set(); this.early = new Map();
    this.snapshotIds = new Set();
    this.readNested = readNested; this.receipts = new Map(); this.resultReads = new Map();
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
    this.disposers.push(this.bus.on('subagents:rpc:v1:ready', () => {
      if (this.connecting) this.readyDuringConnect = true;
      else void this.connect();
    }));
    await this.connect();
  }
  async connect() {
    if (this.disposed || this.connecting) return;
    this.connecting = true;
    try {
      const ping = await this.request('ping');
      if (this.disposed) return;
      if (ping?.capabilities?.asyncStatusSnapshot?.version !== 1 ||
          ping.session?.sessionId && ping.session.sessionId !== this.store.scope?.sessionId ||
          ping.session?.sessionFile && ping.session.sessionFile !== this.store.scope?.sessionFile) {
        this.store.reasons.add('observer RPC unavailable; evidenced branch history only'); this.changed(); return;
      }
      this.enriched = ping.capabilities.asyncActivityDetails?.version === 1;
      for (const off of this.changeDisposers ?? []) off();
      this.changeDisposers = [];
      for (const [key, name] of Object.entries(record(ping.events))) {
        if (typeof name !== 'string' || !name.startsWith('subagent:')) continue;
        this.changeDisposers.push(this.bus.on(name, event => {
          this.live(key, event); this.invalidate();
        }));
      }
      await this.refresh();
    } finally {
      this.connecting = false;
      if (this.readyDuringConnect && !this.disposed) { this.readyDuringConnect = false; void this.connect(); }
    }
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
      const snapshot = data?.asyncSnapshot;
      const result = snapshotRows(snapshot, this.store.anchors, this.store.runs, this.modes, this.enriched);
      const present = new Set(list(snapshot?.runs).map(r => r?.id));
      if ([...this.asyncRoots].some(id => !present.has(id))) result.reasons.push('branch launches missing from snapshot');
      const seen = new Set();
      for (const row of result.rows) {
        if (nativeId(row.id)) this.store.anchors.add(row.id);
        if (row.selfStep) {
          for (const key of ['step:0', row.id]) {
            const local = stageId(row.id, key), prior = this.store.runs.get(local);
            if (prior && (prior.role === row.role || prior.role === 'other')) this.store.alias(local, row.id);
          }
        }
        seen.add(this.store.aliases.get(row.id) ?? row.id);
      }
      if ([...this.snapshotIds].some(id => !seen.has(this.store.aliases.get(id) ?? id))) result.reasons.push('previous rows missing from snapshot');
      for (const id of seen) this.snapshotIds.add(id);
      this.store.reasons = new Set(result.reasons);
      this.commit(result.rows);
    } finally {
      this.inFlight = false;
      if (this.trailing && !this.disposed) { this.trailing = false; this.invalidate(); }
    }
  }
  commit(rows) {
    this.store.merge(rows);
    for (const reason of this.historyReasons) this.store.reasons.add(reason);
    for (const [id, run] of this.early) if (this.store.anchors.has(id)) { this.early.delete(id); this.notice(run); }
    if (this.early.size) this.store.reasons.add(orphan); else this.store.reasons.delete(orphan);
    this.changed();
    if (this.readNested && !this.enriched) for (const { id } of rows) void this.readVerdict(id);
  }
  async readVerdict(id) {
    const row = this.store.runs.get(id), dir = this.receipts.get(row?.parentId);
    if (!dir || row.workOutcome || row.role === 'other' || !nativeId(id) ||
        !['complete', 'completed', 'failed', 'partial', 'stopped', 'rejected'].includes(row.executionState)) return;
    // A terminal snapshot can race publication. Allow one further attempt on a later update.
    const first = !this.resultReads.has(id);
    if (!first && this.resultReads.get(id) !== 'retry') return;
    this.resultReads.set(id, 'claimed');
    const generation = this.store.generation;
    const fields = await this.readNested(row, dir, this.store.scope?.sessionFile);
    if (this.disposed || generation !== this.store.generation) return;
    if (!fields) { if (first) this.resultReads.set(id, 'retry'); return; }
    const current = this.store.runs.get(id);
    if (current?.parentId !== row.parentId || current.executionState !== row.executionState || current.workOutcome) return;
    this.store.merge([fields]); this.changed();
  }
  stage(owner, key, runId) {
    const local = stageId(owner, key);
    if (!runId || runId === owner) return local;
    this.store.anchors.add(runId);
    if (local) this.store.alias(local, runId);
    if (!key || /^step:\d+$/.test(key)) this.store.alias(stageId(owner, runId), runId);
    return runId;
  }
  recoverNested(children, parentId, nativeOwner, seen = new Set([nativeOwner])) {
    const rows = [];
    for (const child of list(children)) {
      const id = nativeId(child?.id);
      if (!id || seen.has(id) || child.parentRunId !== nativeOwner) {
        this.historyReasons.add('incomplete or conflicting nested history omitted'); continue;
      }
      seen.add(id); this.store.anchors.add(id);
      if (modes.has(child.mode)) this.modes.set(id, child.mode);
      const steps = list(child.steps);
      const single = (!child.mode || child.mode === 'single') && steps.length <= 1;
      if (single) {
        const step = record(steps[0]);
        rows.push({ ...runFields({ ...child, ...step, status: child.state ?? step.status }, id, parentId, 2, 'metadata'), mode: child.mode });
        rows.push(...this.recoverNested(step.children, id, id, seen));
      } else {
        for (const [index, step] of steps.entries()) {
          if (!step?.agent) { this.historyReasons.add('malformed nested step omitted'); continue; }
          const stage = stageId(id, stepKey(index));
          rows.push(runFields(step, stage, parentId, 2, 'metadata'));
          rows.push(...this.recoverNested(step.children, stage, id, seen));
        }
      }
      for (const nested of list(child.children)) {
        const index = nested?.parentStepIndex;
        const parent = single ? id : steps[index] ? stageId(id, stepKey(index)) : parentId;
        rows.push(...this.recoverNested([nested], parent, id, seen));
      }
    }
    return rows;
  }
  live(key, event) {
    if (!event || this.disposed) return;
    if (key === 'childStatus' && event.type === 'subagent.child-status' && event.version === 1 &&
        this.store.anchors.has(event.runId) && this.modes.get(event.runId) === 'workflow') {
      const id = this.stage(event.runId, event.workflowKey ?? event.childId, nativeId(event.childRunId));
      if (id) this.commit([runFields({ agent: event.agent, label: event.label, state: event.status === 'started' ? 'running' : event.status }, id)]);
      return;
    }
    if (!['asyncComplete', 'asyncStarted'].includes(key)) return;
    const scope = this.store.scope;
    if (!event.sessionId || event.sessionId !== scope?.sessionId && event.sessionId !== scope?.sessionFile) return;
    const id = nativeId(event.runId ?? event.id);
    if (!id || event.id && event.id !== id) return;
    const launch = this.launches?.get(event.toolCallId);
    if (!this.store.anchors.has(id) && launch && isLaunch(launch) && !event.parentWorkflowRunId && event.mode === 'single') {
      this.observe({ toolCallId: event.toolCallId, args: launch, details: { asyncId: id, mode: 'single' } }, this.launches);
    }
    if (this.modes.get(event.parentWorkflowRunId) === 'workflow') this.stage(event.parentWorkflowRunId, event.workflowKey, id);
    if (!this.store.anchors.has(id)) return;
    if (key === 'asyncComplete') this.results(id, event, {}, 'async-complete');
    else if (event.mode === 'single') this.commit([runFields({ agent: event.agent, description: event.description }, id)]);
  }
  notice(run) {
    const id = nativeId(run?.runId ?? run?.workflowRunId);
    if (!id) { this.historyReasons.add('notification identity unavailable'); return; }
    if (!this.store.anchors.has(id)) {
      // A completion can precede its launch receipt. Retain only display evidence, never previews or paths.
      this.early.set(id, { runId: id, agent: run.agent, status: run.status, durationMs: run.durationMs,
        childRuns: list(run.childRuns).map(c => ({ runId: c?.runId, workflowKey: c?.workflowKey, agent: c?.agent, status: c?.status })) });
      return;
    }
    const rows = [];
    const mode = this.modes.get(id);
    if ((!mode || mode === 'single') && run.agent !== 'workflow') rows.push(runFields({ agent: run.agent, status: run.status, durationMs: run.durationMs }, id, undefined, 2));
    for (const child of list(run.childRuns)) {
      if (mode === 'single' && child?.runId === id) continue;
      const childId = this.stage(id, child?.workflowKey, nativeId(child?.runId));
      if (childId && childId !== id) rows.push(runFields({ agent: child.agent, status: child.status }, childId, mode === 'single' ? id : undefined, 2));
      else this.historyReasons.add('notification child identity unavailable');
    }
    this.store.merge(rows);
  }
  results(id, d, launch, source, partial = false) {
    const rows = [], mode = this.modes.get(id) ?? d.mode ?? (this.store.runs.has(id) ? 'single' : undefined);
    const single = mode === 'single', rank = source === 'wait' ? 3 : 4;
    const inventory = d.workflowChildren;
    if (inventory?.version === 1 && inventory.workflowRunId === id) {
      if (!inventory.inventoryComplete && !partial) this.historyReasons.add('incomplete workflow inventory');
      for (const child of list(inventory.children)) {
        const key = this.stage(id, child?.childId, nativeId(child?.runId));
        if (key) rows.push(runFields(child, key, undefined, 2, 'metadata'));
      }
    }
    if (single && source !== 'tool') rows.push(runFields({ agent: d.agent, state: d.state, timedOut: d.timedOut, durationMs: d.durationMs, totalTokens: d.totalTokens }, id, undefined, rank));
    const results = list(d.results).slice();
    if (results.every(r => stepKey(r?.index))) results.sort((a, b) => a.index - b.index);
    const requests = launch.tasks ?? list(launch.chain).flatMap(step => Array.isArray(step?.parallel) ? step.parallel : [step]);
    const attached = new Set();
    for (const result of results) {
      const native = nativeId(result?.runId);
      const index = stepKey(result?.index);
      const own = single && (!native || native === id);
      if (!result || own && results.length !== 1 ||
          source === 'tool' && !index && !native || result.runId && !native) {
        this.historyReasons.add('result identity unavailable'); continue;
      }
      const key = own ? id : this.stage(id, result.workflowKey ?? index, native);
      if (!key) { this.historyReasons.add('stage identity unavailable'); continue; }
      const request = single && own ? launch : record(requests[result.index]);
      const progress = result.progress ?? list(d.progress).find(p => p?.index === result.index);
      const fields = runFields({ ...result, progress, exitCode: partial ? undefined : result.exitCode,
        label: request.label ?? result.label, sessionName: result.sessionName ?? progress?.sessionName, agent: result.agent ?? request.agent,
        requestedModel: result.requestedModel ?? request.model, thinking: result.thinking ?? progress?.thinking ?? request.thinking },
        key, single && !own ? id : undefined, partial ? 1 : rank, partial ? 'metadata' : source);
      rows.push(fields);
      for (const child of list(result.children)) attached.add(child?.id);
      rows.push(...this.recoverNested(result.children, key, native ?? id));
    }
    for (const child of list(d.nestedChildren)) if (!attached.has(child?.id)) {
      const parent = single ? id : stageId(id, stepKey(child?.parentStepIndex));
      rows.push(...this.recoverNested([child], parent, id));
    }
    this.commit(rows);
  }
  observe({ toolCallId, notification, slash, details, args, partial, order }, branchToolCalls) {
    if (this.disposed || !notification && !slash && !branchToolCalls.has(toolCallId)) return;
    const d = record(details), launch = record(args);
    if (notification) {
      for (const run of list(d.runs)) this.notice(run);
      for (const completion of list(d.completions)) {
        const id = nativeId(completion?.runId);
        if (id && this.store.anchors.has(id)) this.results(id, completion, {}, 'wait');
        else this.historyReasons.add('unbound wait result omitted');
      }
      this.commit([]); return;
    }
    if (!isLaunch(launch) || d.mode === 'management') return;
    if (d.toolCallId && toolCallId && d.toolCallId !== toolCallId) {
      this.historyReasons.add('conflicting tool identity'); this.commit([]); return;
    }
    const id = nativeId(d.asyncId ?? d.runId);
    if (!id || d.asyncId && d.runId && d.asyncId !== d.runId) {
      if (!partial && (launch.agent || d.runId || d.asyncId)) { this.historyReasons.add('launch identity unavailable'); this.commit([]); }
      return;
    }
    const fresh = !this.store.anchors.has(id);
    this.store.anchors.add(id);
    if (d.asyncId) this.asyncRoots.add(id);
    const mode = modes.has(d.mode) ? d.mode : launch.tasks ? 'parallel' : launch.chain ? 'chain' : launch.workflow ? 'workflow' : 'single';
    this.modes.set(id, mode);
    if (mode === 'single') {
      if (this.readNested && !this.enriched && !partial && d.asyncId === id && d.runId === id &&
          typeof d.asyncDir === 'string' && !this.receipts.has(id)) {
        this.receipts.set(id, d.asyncDir);
        // asyncStarted can admit the tree before the tool receipt identifies its directory.
        if (!fresh) for (const child of this.store.runs.values()) if (child.parentId === id) void this.readVerdict(child.id);
      }
      const { agent, label, sessionName, model, thinking, planTask } = launch;
      this.store.merge([{ ...runFields({ agent, label, sessionName, model, thinking, planTask }, id), order, mode }]);
    }
    this.results(id, d, launch, 'tool', partial);
    if (fresh && this.changeDisposers?.length) this.invalidate();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; clearTimeout(this.debounce);
    for (const cancel of [...this.pending]) cancel();
    for (const off of [...this.disposers, ...this.changeDisposers ?? []]) off();
    this.disposers = []; this.changeDisposers = [];
  }
}
