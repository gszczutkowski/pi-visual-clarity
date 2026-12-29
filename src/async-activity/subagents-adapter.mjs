import { randomUUID } from 'node:crypto';
import { list, record, nativeId, stageId, launchInput, launchMode, incompleteOutput, runFields, snapshotRows } from './run-fields.mjs';
import { attempt, effect, isRecord } from '../compat.mjs';
export { runFields, snapshotRows };

const modes = new Set(['single', 'parallel', 'chain', 'workflow']);
const stepKey = value => Number.isSafeInteger(value) && value >= 0 ? `step:${value}` : undefined;
// pi-subagents 0.90–0.91 scripted-workflow.js KEY_PATTERN, not the generic stage ID grammar.
const workflowKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const orphan = 'orphan notification omitted; no branch launch anchor';
const unavailable = 'observer RPC unavailable; evidenced branch history only';
const invalidReply = Symbol('incompatible observer reply');
const eventKeys = ['jobsChanged', 'childStatus', 'asyncStarted', 'asyncComplete', 'processTerminal'];
const optionalArray = value => value === undefined || Array.isArray(value);
// Count outstanding removals across independent loads; the registry holds no session or relay.
const blockedBuses = globalThis[Symbol.for('pi-visual-clarity.bus-removals')] ??= new WeakMap();
const relay = slot => value => slot.receive?.(value);
const holdBus = bus => blockedBuses.set(bus, (blockedBuses.get(bus) ?? 0) + 1);
function releaseListener(bus, remove, failed) {
  effect(() => {
    const finished = result => {
      if (result === false) { failed?.(); return; }
      const count = blockedBuses.get(bus);
      if (count === 1) blockedBuses.delete(bus);
      else blockedBuses.set(bus, count - 1);
    };
    const result = remove();
    if (typeof result?.then === 'function') return Promise.resolve(result).then(finished);
    finished(result);
  }, failed);
}
function removeBusRelay(bus, name, dispatch) {
  releaseListener(bus, () => {
    const remove = typeof bus.off === 'function' ? bus.off : bus.removeListener;
    return typeof remove === 'function' && remove.call(bus, name, dispatch);
  });
}
function discardBusRegistration(bus, name, dispatch, registration) {
  holdBus(bus);
  const remove = () => removeBusRelay(bus, name, dispatch);
  const then = attempt(() => registration?.then);
  if (typeof then !== 'function') { remove(); return; }
  // Removing before registration settles can miss a relay that has not attached yet.
  void Promise.resolve({ then: (resolve, reject) => Reflect.apply(then, registration, [resolve, reject]) })
    .then(off => typeof off === 'function' ? releaseListener(bus, off, remove) : remove(), remove);
}
function removeBusListener(bus, name, dispatch, off, warning) {
  releaseListener(bus, off, () => {
    removeBusRelay(bus, name, dispatch);
    attempt(() => warning.deref()?.('pi-subagents observer', 'Pi event subscription cleanup failed.'));
  });
}

export class SubagentsAdapter {
  constructor(bus, store, changed, { timeoutMs = 1500, debounceMs = 250, launches, readNested, warning = () => {} } = {}) {
    this.bus = bus; this.store = store; this.generation = store.generation;
    const report = reason => attempt(() => warning('pi-subagents observer', reason));
    this.warn = reason => { if (this.current()) report(reason); };
    this.cleanupWarning = new WeakRef(warning);
    this.changed = () => { if (this.current()) effect(changed, () => this.warn('activity update callback failed.')); };
    this.timeoutMs = timeoutMs; this.debounceMs = debounceMs;
    this.pending = new Set(); this.historyReasons = new Set();
    this.launches = launches; this.modes = new Map(); this.asyncRoots = new Set(); this.early = new Map();
    this.snapshotIds = new Set();
    this.readNested = readNested; this.receipts = new Map(); this.resultReads = new Map();
  }
  current() { return !this.disposed && this.generation === this.store.generation; }
  listen(name, receive) {
    const bus = this.bus;
    if (blockedBuses.has(bus)) throw new TypeError('Event bus cannot unsubscribe');
    const slot = {}, dispatch = relay(slot);
    const off = attempt(() => bus.on(name, dispatch));
    if (typeof off !== 'function') {
      discardBusRegistration(bus, name, dispatch, off);
      throw new TypeError('Invalid event unsubscribe');
    }
    slot.receive = receive;
    const warning = this.cleanupWarning;
    return () => {
      if (!slot.receive) return;
      slot.receive = undefined;
      holdBus(bus);
      removeBusListener(bus, name, dispatch, off, warning);
    };
  }
  disconnectChanges() {
    const changes = this.changeDisposers;
    this.changeDisposers = undefined; this.enriched = false; this.eventMapIncomplete = false;
    clearTimeout(this.debounce); this.debounce = undefined; this.trailing = false;
    for (const off of changes ?? []) off();
  }
  unavailable(reason) {
    if (!this.current()) return;
    this.store.reasons.add(unavailable);
    if (reason) this.warn(reason);
    this.changed();
  }
  request(method) {
    if (!this.current()) return;
    const requestId = randomUUID();
    return new Promise(resolve => {
      let done = false, timer, off;
      const finish = value => {
        if (done) return; done = true; clearTimeout(timer); this.pending.delete(cancel);
        off?.(); resolve(this.current() ? value : undefined);
      };
      const cancel = () => finish(undefined);
      const fault = () => { if (!done) { this.warn('Pi event bus failed; observer reply unavailable.'); cancel(); } };
      this.pending.add(cancel);
      try {
        off = this.listen(`subagents:rpc:v1:reply:${requestId}`, reply => attempt(() => {
          if (!isRecord(reply) || reply.version !== 1 || reply.requestId !== requestId || typeof reply.success !== 'boolean') finish(invalidReply);
          else finish(reply.success ? (isRecord(reply.data) ? reply.data : invalidReply) : undefined);
        }, () => finish(invalidReply)));
        if (done) { off(); return; }
        timer = setTimeout(cancel, this.timeoutMs);
        effect(() => this.bus.emit('subagents:rpc:v1:request', { version: 1, requestId, method, params: {} }), fault);
      } catch { fault(); }
    });
  }
  async start() {
    if (!this.current() || this.readyOff) return;
    if (!this.bus) { this.unavailable(); return; }
    if (typeof this.bus.on !== 'function' || typeof this.bus.emit !== 'function') {
      this.unavailable('Pi event bus hooks unavailable.'); return;
    }
    try {
      this.readyOff = this.listen('subagents:rpc:v1:ready', () => {
        if (!this.current() || !this.readyOff) return;
        if (this.connecting) this.readyDuringConnect = true;
        else void this.connect();
      });
      await this.connect();
    } catch { this.unavailable('Pi event bus subscription failed; using branch evidence.'); }
  }
  async connect() {
    if (!this.current() || this.connecting) return;
    this.connecting = true;
    this.disconnectChanges();
    try {
      const ping = await this.request('ping');
      if (!this.current()) return;
      if (ping === undefined) { this.unavailable(); return; }
      if (!isRecord(ping.capabilities) || ping.capabilities.asyncStatusSnapshot?.version !== 1 ||
          ping.session !== undefined && (!isRecord(ping.session) ||
            ['sessionId', 'sessionFile'].some(key => ping.session[key] != null && typeof ping.session[key] !== 'string'))) {
        this.unavailable('incompatible v1 ping reply; using branch evidence.'); return;
      }
      if (ping.session?.sessionId && ping.session.sessionId !== this.store.scope?.sessionId ||
          ping.session?.sessionFile && ping.session.sessionFile !== this.store.scope?.sessionFile) { this.unavailable(); return; }
      const details = ping.capabilities.asyncActivityDetails;
      this.enriched = details?.version === 1;
      if (details !== undefined && !this.enriched) this.warn('incompatible activity details capability; using baseline v1.');
      const changes = this.changeDisposers = [];
      this.eventMapIncomplete = ping.events !== undefined && !isRecord(ping.events);
      for (const key of eventKeys) {
        const name = ping.events?.[key];
        if (name === undefined) continue;
        if (typeof name !== 'string' || !name.startsWith('subagent:')) { this.eventMapIncomplete = true; continue; }
        changes.push(this.listen(name, event => {
          if (!this.current() || this.changeDisposers !== changes) return;
          attempt(() => {
            if (key === 'jobsChanged' || key === 'processTerminal') {
              if (!isRecord(event) || event.version !== 1 || key === 'processTerminal' && !nativeId(event.runId)) { this.badEvent(); return; }
              // Runner termination is invalidation, never evidence of a successful task.
              if (key === 'processTerminal' && !this.store.anchors.has(event.runId)) return;
            } else this.live(key, event);
            this.invalidate();
          }, () => this.badEvent());
        }));
      }
      if (this.eventMapIncomplete) this.warn('incompatible v1 event map; event updates omitted.');
      await this.refresh();
    } catch {
      this.disconnectChanges(); this.unavailable('observer connection failed; using branch evidence.');
    } finally {
      this.connecting = false;
      if (this.readyDuringConnect && this.current()) { this.readyDuringConnect = false; void this.connect(); }
    }
  }
  invalidate() {
    if (!this.current()) return;
    if (this.inFlight) { this.trailing = true; return; }
    if (!this.debounce) this.debounce = setTimeout(() => { this.debounce = undefined; void this.refresh(); }, this.debounceMs);
  }
  async refresh() {
    if (!this.current()) return;
    if (this.inFlight) { this.trailing = true; return; }
    this.inFlight = true;
    const changes = this.changeDisposers;
    try {
      const data = await this.request('status');
      if (!this.current() || changes !== this.changeDisposers) return;
      if (data === undefined) { this.unavailable(); return; }
      const snapshot = data?.asyncSnapshot;
      const result = snapshotRows(snapshot, this.store.anchors, this.store.runs, this.modes, this.enriched);
      if (result.incompatible) this.warn('incompatible v1 snapshot; invalid data omitted.');
      if (this.eventMapIncomplete) result.reasons.push('observer event updates incomplete');
      for (const [from, to] of result.aliases ?? []) {
        this.store.anchors.add(to); this.store.alias(from, to);
      }
      if ([...this.store.aliases.values()].includes(null)) result.reasons.push('ambiguous stage identity');
      const present = new Set([...list(snapshot?.runs).map(r => r?.id), ...result.rows.map(r => r.id), ...(result.aliases ?? []).map(([, id]) => id)]);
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
    } catch { this.unavailable('snapshot update failed; prior evidence retained.'); }
    finally {
      this.inFlight = false;
      if (this.trailing && this.current()) { this.trailing = false; this.invalidate(); }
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
    if (!this.current()) return;
    try { await this.readScopedVerdict(id); }
    catch {
      this.warn('nested result read failed; prior evidence retained.');
    }
  }
  async readScopedVerdict(id) {
    const row = this.store.runs.get(id), dir = this.receipts.get(row?.parentId);
    if (!dir || row.workOutcome || row.role === 'other' || !nativeId(id) ||
        !['complete', 'completed', 'failed', 'partial', 'stopped', 'rejected'].includes(row.executionState)) return;
    // A terminal snapshot can race publication. Allow one further attempt on a later update.
    const first = !this.resultReads.has(id);
    if (!first && this.resultReads.get(id) !== 'retry') return;
    this.resultReads.set(id, 'claimed');
    const fields = await this.readNested(row, dir, this.store.scope?.sessionFile);
    if (!this.current()) return;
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
      incompleteOutput(child, () => this.badEvent());
      if (modes.has(child.mode)) this.modes.set(id, child.mode);
      const steps = list(child.steps);
      const single = (!child.mode || child.mode === 'single') && steps.length <= 1;
      if (single) {
        const step = record(steps[0]);
        rows.push({ ...this.resultFields({ ...child, ...step, status: child.state ?? step.status }, id, parentId, 2, 'metadata'), mode: child.mode });
        rows.push(...this.recoverNested(step.children, id, id, seen));
      } else {
        for (const [index, step] of steps.entries()) {
          if (!step?.agent) { this.historyReasons.add('malformed nested step omitted'); continue; }
          const stage = stageId(id, stepKey(index));
          rows.push(this.resultFields(step, stage, parentId, 2, 'metadata'));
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
  badEvent() {
    const reason = 'malformed observer data omitted';
    if (this.historyReasons.has(reason)) return;
    this.historyReasons.add(reason); this.store.reasons.add(reason);
    this.warn('incompatible event or branch activity data; invalid data omitted.');
    this.changed();
  }
  live(key, event) {
    if (!this.current()) return;
    if (!isRecord(event)) { this.badEvent(); return; }
    if (key === 'childStatus') {
      if (event.type !== 'subagent.child-status' || event.version !== 1 || !nativeId(event.runId)) { this.badEvent(); return; }
      if (!this.store.anchors.has(event.runId) || this.modes.get(event.runId) !== 'workflow') return;
      const child = nativeId(event.childRunId), key = event.workflowKey ?? event.childId;
      if (typeof event.status !== 'string' || event.childRunId !== undefined && !child || !child && !stageId(event.runId, key)) { this.badEvent(); return; }
      const id = this.stage(event.runId, key, child);
      if (id) this.commit([runFields({ agent: event.agent, label: event.label, state: event.status === 'started' ? 'running' : event.status }, id)]);
      return;
    }
    if (!['asyncComplete', 'asyncStarted'].includes(key)) return;
    const scope = this.store.scope;
    if (typeof event.sessionId !== 'string' || !event.sessionId) { this.badEvent(); return; }
    if (event.sessionId !== scope?.sessionId && event.sessionId !== scope?.sessionFile) return;
    const id = nativeId(Object.hasOwn(event, 'runId') ? event.runId : event.id);
    if (!id || Object.hasOwn(event, 'id') && event.id !== id || event.mode !== undefined && !modes.has(event.mode)) { this.badEvent(); return; }
    if (!this.store.anchors.has(id) && !event.parentWorkflowRunId && this.launches?.has(event.toolCallId)) {
      const args = this.launches.get(event.toolCallId), mode = launchMode(args);
      if (!mode) this.badEvent();
      if (modes.has(mode) || mode === 'resume') this.observe({ toolCallId: event.toolCallId, args,
        details: { asyncId: id, mode: event.mode ?? (mode === 'resume' ? 'single' : mode) } }, this.launches);
    }
    if (this.modes.get(event.parentWorkflowRunId) === 'workflow') this.stage(event.parentWorkflowRunId, event.workflowKey, id);
    if (!this.store.anchors.has(id)) return;
    if (key === 'asyncComplete') this.results(id, event, {}, 'async-complete');
    else if (event.mode === 'single') this.commit([runFields({ agent: event.agent, description: event.description }, id)]);
  }
  validRunRow(row) {
    if (isRecord(row) && (!Object.hasOwn(row, 'runId') || nativeId(row.runId))) return true;
    this.badEvent(); return false;
  }
  notice(run) {
    const hasRun = Object.hasOwn(run, 'runId'), hasWorkflow = Object.hasOwn(run, 'workflowRunId');
    if (!hasRun && !hasWorkflow) { this.historyReasons.add('notification identity unavailable'); return; }
    const runId = hasRun ? nativeId(run.runId) : undefined;
    const workflowId = hasWorkflow ? nativeId(run.workflowRunId) : undefined;
    if (hasRun && !runId || hasWorkflow && !workflowId || runId && workflowId && runId !== workflowId) { this.badEvent(); return; }
    const id = runId ?? workflowId;
    // Only notification children use this sentinel, and only with a producer workflow key.
    const children = list(run.childRuns).filter(child => {
      if (!isRecord(child) || child.runId !== 'unavailable') return this.validRunRow(child);
      if (Object.hasOwn(child, 'workflowKey') && typeof child.workflowKey === 'string' && workflowKeyPattern.test(child.workflowKey)) return true;
      this.badEvent(); return false;
    });
    if (!this.store.anchors.has(id)) {
      // A completion can precede its launch receipt. Retain only display evidence, never previews or paths.
      this.early.set(id, { runId: id, agent: run.agent, status: run.status, durationMs: run.durationMs,
        childRuns: children.map(c => ({ ...(nativeId(c.runId) ? { runId: c.runId } : {}),
          workflowKey: c.workflowKey ?? c.childId, agent: c.agent, status: c.status })) });
      return;
    }
    const rows = [];
    const mode = this.modes.get(id);
    if ((!mode || mode === 'single') && run.agent !== 'workflow') rows.push(runFields({ agent: run.agent, status: run.status, durationMs: run.durationMs }, id, undefined, 2));
    for (const child of children) {
      if (mode === 'single' && child.runId === id) continue;
      const childId = this.stage(id, child.workflowKey ?? child.childId, nativeId(child.runId));
      if (childId && childId !== id) rows.push(runFields({ agent: child.agent, status: child.status }, childId, mode === 'single' ? id : undefined, 2));
      else this.historyReasons.add('notification child identity unavailable');
    }
    this.store.merge(rows);
  }
  resultFields(raw, id, parentId, rank, source) {
    if (['stopped', 'detached'].some(key => raw[key] !== undefined && typeof raw[key] !== 'boolean')) this.badEvent();
    return runFields(raw, id, parentId, rank, source, () => this.badEvent());
  }
  results(id, d, launch, source, partial = false) {
    const rows = [], mode = this.modes.get(id) ?? d.mode ?? (this.store.runs.has(id) ? 'single' : undefined);
    const incomplete = incompleteOutput(d, () => this.badEvent());
    const single = mode === 'single', rank = source === 'wait' ? 3 : 4;
    const inventory = d.workflowChildren;
    if (!optionalArray(d.results) || !optionalArray(d.nestedChildren) || !optionalArray(d.progress) ||
        inventory !== undefined && (!isRecord(inventory) || inventory.version !== 1 || !optionalArray(inventory.children))) this.badEvent();
    if (inventory?.version === 1 && inventory.workflowRunId === id) {
      if (typeof inventory.inventoryComplete !== 'boolean') this.badEvent();
      if (inventory.inventoryComplete !== true && !partial) this.historyReasons.add('incomplete workflow inventory');
      for (const child of list(inventory.children)) {
        if (!this.validRunRow(child)) continue;
        const key = this.stage(id, child.childId, nativeId(child.runId));
        if (key) rows.push(this.resultFields(child, key, undefined, 2, 'metadata'));
      }
    }
    if (single && source !== 'tool') rows.push(runFields({ agent: d.agent, state: d.state, timedOut: d.timedOut, durationMs: d.durationMs, totalTokens: d.totalTokens }, id, undefined, rank));
    const results = list(d.results).filter(result => this.validRunRow(result));
    if (results.every(r => stepKey(r.index))) results.sort((a, b) => a.index - b.index);
    const requests = launch.tasks ?? list(launch.chain).flatMap(step => Array.isArray(step?.parallel) ? step.parallel : [step]);
    const attached = new Set();
    for (const result of results) {
      if (!optionalArray(result.children)) this.badEvent();
      const native = Object.hasOwn(result, 'runId') ? nativeId(result.runId) : undefined;
      const index = stepKey(result.index);
      const own = single && (!native || native === id);
      if (own && results.length !== 1 || source === 'tool' && !index && !native) {
        this.historyReasons.add('result identity unavailable'); continue;
      }
      const key = own ? id : this.stage(id, result.workflowKey ?? index, native);
      if (!key) { this.historyReasons.add('stage identity unavailable'); continue; }
      const request = single && own ? launch : record(requests[result.index]);
      const progress = result.progress ?? list(d.progress).find(p => p?.index === result.index);
      const fields = this.resultFields({ ...result, progress, exitCode: partial ? undefined : result.exitCode,
        label: request.label ?? result.label, sessionName: result.sessionName ?? progress?.sessionName, agent: result.agent ?? request.agent,
        requestedModel: result.requestedModel ?? request.model ?? launch.model, thinking: result.thinking ?? progress?.thinking ?? request.thinking ?? launch.thinking },
        key, single && !own ? id : undefined, partial ? 1 : rank, partial || incomplete ? 'metadata' : source);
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
  observe(envelope, branchToolCalls) {
    if (!this.current()) return;
    attempt(() => this.observeBranch(envelope, branchToolCalls), () => this.badEvent());
  }
  observeBranch({ toolCallId, notification, slash, requestId, details, args, partial, order }, branchToolCalls) {
    if (slash && (typeof requestId !== 'string' || !requestId.trim())) { this.badEvent(); return; }
    if (!notification && !slash && !branchToolCalls.has(toolCallId)) return;
    if (details !== undefined && !isRecord(details)) { this.badEvent(); return; }
    const d = record(details), launch = record(launchInput('subagent', args));
    if (notification) {
      if (!optionalArray(d.runs) || !optionalArray(d.completions)) this.badEvent();
      for (const run of list(d.runs)) {
        if (!isRecord(run) || !optionalArray(run.childRuns)) { this.badEvent(); continue; }
        this.notice(run);
      }
      for (const completion of list(d.completions)) {
        if (!isRecord(completion)) { this.badEvent(); continue; }
        const id = nativeId(completion.runId);
        if (id && this.store.anchors.has(id)) this.results(id, completion, {}, 'wait');
        else this.historyReasons.add('unbound wait result omitted');
      }
      this.commit([]); return;
    }
    if (d.mode === 'management') return;
    const inferred = slash ? 'single' : launchMode(launch);
    if (!inferred) { this.badEvent(); return; }
    if (inferred === 'management') return;
    if (d.mode !== undefined && !modes.has(d.mode) || ['asyncId', 'runId'].some(key => d[key] !== undefined && !nativeId(d[key]))) {
      this.badEvent(); return;
    }
    if (d.toolCallId !== undefined && toolCallId && d.toolCallId !== toolCallId) {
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
    const mode = d.mode ?? (inferred === 'resume' ? 'single' : inferred);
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
    this.disposed = true; this.disconnectChanges();
    for (const cancel of [...this.pending]) cancel();
    this.readyOff?.(); this.readyOff = undefined;
  }
}
