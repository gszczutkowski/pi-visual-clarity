import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { isRecord } from '../compat.mjs';

export const list = x => Array.isArray(x) ? x : [];
export const record = x => isRecord(x) ? x : {};
export const nativeId = x => typeof x === 'string' && /^[\w.:-]{1,160}$/.test(x) && x !== 'unavailable' && !/^step:\d+$/.test(x) ? x : undefined;
export const stageId = (owner, key) => typeof key === 'string' && /^[\w.:-]{1,160}$/.test(key) ? `${owner}/${key}` : undefined;
const number = x => typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : undefined;
const text = x => typeof x === 'string' && x.trim() ? x.trim() : undefined;
const agentStep = step => isRecord(step) && text(step.agent) && (step.task === undefined || typeof step.task === 'string');
const steps = (value, valid) => Array.isArray(value) && value.length > 0 && Array.from(value).every(valid);
export const isLaunchTool = name => ['subagent', 'subagent_workflow', 'subagent_resume'].includes(name);
export const isWaitTool = name => name === 'subagent_wait' || name === 'bg_wait';

// Normalize only observed arguments; never evaluate workflow source or read its file.
export function launchInput(name, args) {
  if (!isLaunchTool(name) || !isRecord(args)) return;
  if (name === 'subagent') {
    // Older saved calls include unset placeholders and options.script.
    args = Object.fromEntries(Object.entries(args).filter(([key, value]) => value !== 'null' && !(key === 'workflow' && value === 'false')));
  }
  if (args.options !== undefined && !isRecord(args.options)) return;
  if (name === 'subagent_resume') {
    if (!text(args.id) || args.action !== undefined || args.message !== undefined && typeof args.message !== 'string' ||
        args.index !== undefined && (!Number.isSafeInteger(args.index) || args.index < 0)) return;
    return { ...args, action: 'resume' };
  }
  if (name === 'subagent_workflow') {
    if (['action', 'workflow', 'workflowScript', 'agent', 'tasks', 'chain'].some(key => args[key] !== undefined) ||
        args.validate !== undefined && typeof args.validate !== 'boolean') return;
    const sources = ['script', 'file', 'name'].filter(key => args[key] !== undefined);
    if (sources.length > 1 || sources.some(key => !text(args[key]))) return;
    return { ...args, ...(args.validate ? { action: 'validate' } : {}), workflow: args.name ?? args.file ?? true,
      workflowScript: args.script, model: args.options?.model, label: args.options?.label };
  }
  const chain = args.options?.chain;
  if (chain !== undefined) {
    if (args.chain !== undefined && !isDeepStrictEqual(args.chain, chain)) return;
    return { ...args, chain };
  }
  return args;
}

// An unknown argument shape cannot establish launch provenance.
export function launchMode(args) {
  args = launchInput('subagent', args);
  if (!args) return;
  const rawAction = args.action;
  if (rawAction !== undefined || Object.hasOwn(args, 'action')) {
    const action = text(rawAction);
    if (!action) return;
    if (action !== 'resume') return 'management';
    if (text(args.id ?? args.runId ?? args.dir)) return 'resume';
    return;
  }
  if (args.task !== undefined && typeof args.task !== 'string') return;
  const kinds = [];
  if (args.agent !== undefined) {
    if (!agentStep(args)) return;
    kinds.push('single');
  }
  if (args.tasks !== undefined) {
    if (!steps(args.tasks, step => agentStep(step) && typeof step.task === 'string')) return;
    kinds.push('parallel');
  }
  if (args.chain !== undefined) {
    if (!steps(args.chain, step => isRecord(step) && (step.parallel === undefined ? agentStep(step) :
      step.agent === undefined && steps(step.parallel, child => agentStep(child) && typeof child.task === 'string')))) return;
    kinds.push('chain');
  }
  const { options, workflow, workflowScript } = args;
  if (options !== undefined && !isRecord(options)) return;
  const script = options?.script === 'null' ? undefined : options?.script;
  if (script !== undefined) {
    if (!text(script) || workflowScript !== undefined || workflow !== undefined && workflow !== true && workflow !== 'true') return;
    kinds.push('workflow');
  } else if (workflow !== undefined || workflowScript !== undefined) {
    if (workflow !== true && !text(workflow) && !text(workflowScript)) return;
    kinds.push('workflow');
  }
  if (kinds.length === 1) return kinds[0];
}
const states = new Set(['queued', 'pending', 'running', 'complete', 'completed', 'failed', 'partial', 'paused', 'stopped', 'rejected', 'detached']);
const outcomes = new Set(['complete', 'passed', 'failed', 'partial', 'changes_required', 'rejected', 'blocked', 'not_verified', 'stopped']);
const ledger = new Set(['pending', 'not-required', 'claimed', 'attested', 'checked', 'verified', 'rejected', 'review-required', 'reviewed', 'accepted']);
const aliases = { 'feature-coordinator': 'coordinator', implementer: 'worker', implementation: 'worker', review: 'reviewer', test: 'tester', 'ui-tester': 'tester', 'visual-tester': 'tester', 'tester/ui-tester': 'tester' };
function role(value) {
  const key = text(value)?.toLowerCase().replace(/[ _]+/g, '-') ?? 'other';
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}
function clean(value) {
  if (typeof value !== 'string') return;
  return stripVTControlCharacters(value.slice(0, 2048)).replace(/[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/gu, ' ').replace(/\s+/gu, ' ').trim() || undefined;
}
// Decline suspicious display fields as a whole; never search prompts, logs or previews for a better fragment.
function display(value) {
  const line = clean(value);
  if (!line || /[{}\\]|^\[|```|(?:^|[\s("'`=])(?:~|\.{0,2})\/|:\/\/|\b[\w.-]+\/[\w./-]+\.\w+\b/.test(line)) return;
  if (/\b[\da-f]{24,}\b|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/i.test(line)) return;
  if (/\b(?:assignment|contract|launchContractDigest|prompt|api[_-]?key|password|token|secret)\s*[:=]|\bbearer\s+|\bsk-[\w-]{8,}|\S+@\S+\.\S+/i.test(line)) return;
  return stripVTControlCharacters(truncateToWidth(line, 160, '…'));
}
function feedback(value) {
  // A report may append paths or hashes after a safe opening sentence. Never skip an unsafe opening.
  const first = clean(value)?.match(/^.{1,320}?[.!?](?=\s)/u)?.[0];
  const line = (display(value) ?? display(first))?.replace(/^(?:summary|reason|podsumowanie|powód)\s*:\s*/i, '');
  if (!line || outcomes.has(line.toLowerCase().replace(/[.!]$/, ''))) return;
  if (/^(?:(?:agent|subagent|process|proces|task|run)\s+)?(?:exit(?:ed)?(?:\s+with)?(?:\s*code)?\b|completed\b|finished\b|zakończon[yo]\b)/i.test(line)) return;
  return line;
}
function title(r, id, agent) {
  for (const [value, rank] of [[r.label, 4], [r.sessionName, 3], [r.name, 3], [r.description, 2]]) {
    const label = display(value);
    if (label && label !== id && label.toLowerCase() !== agent?.toLowerCase() && !/^(?:subagent|workflow|single|parallel|chain|step(?::\d+)?|[a-f\d]{8,})$/i.test(label))
      return { label, labelRank: rank };
  }
  return { label: agent ?? id.slice(0, 8), labelRank: agent ? 1 : 0 };
}
const modelName = value => text(value) && /^[\w./:+@-]{1,160}$/.test(value) && !/^(?:\/|\.|[a-z]:\/)/i.test(value) ? value : undefined;

export function incompleteOutput(raw, malformed) {
  const flags = [raw.outputPartial, raw.structuredOutputFailed];
  if (flags.some(flag => flag !== undefined && typeof flag !== 'boolean')) malformed?.();
  return flags.some(flag => flag !== undefined && flag !== false);
}

export function runFields(raw, id, parentId, rank = 1, source = 'structuredOutput', malformed) {
  const r = record(raw), output = record(r.structuredOutput);
  const complete = !incompleteOutput(r, malformed);
  const valid = source !== 'metadata' && complete && outcomes.has(output.status) && (output.summary === undefined || typeof output.summary === 'string') &&
    (output.reason === undefined || typeof output.reason === 'string');
  const outcome = valid && (text(output.summary) || text(output.reason) || source === 'observer') ? output.status : undefined;
  const resolved = record(r.resolvedModel);
  const reply = list(r.messages).findLast(m => m?.role === 'assistant' && modelName(m.provider) && modelName(m.model));
  const resolvedId = modelName(resolved.provider) && modelName(resolved.model);
  const modelId = resolvedId ?? (reply && (modelName(reply.responseModel) ?? reply.model));
  const actual = modelId && `${resolvedId ? resolved.provider : reply.provider}/${modelId}`;
  const agent = display(r.agent) ?? display(r.role);
  const executionState = [r.execution?.status, r.status, r.state, r.progress?.status].find(s => states.has(s)) ??
    (r.stopped === true ? 'stopped' : r.detached === true ? 'detached' : Number.isInteger(r.exitCode) ? r.exitCode === 0 ? 'completed' : 'failed' : undefined);
  return { id, parentId, role: role(agent), ...title(r, id, agent), startedAt: number(r.startedAt),
    featureId: text(r.planTask?.taskId), executionState, stateRank: states.has(r.execution?.status) ? rank + 1 : rank,
    workOutcome: outcome, outcomeRank: rank, outcomeSource: outcome ? source : undefined,
    explanation: outcome ? feedback(output.summary) ?? feedback(output.reason) : undefined,
    timedOut: r.timedOut === true || r.execution?.timedOut === true ? true : undefined,
    acceptance: ledger.has(r.acceptance?.status) ? r.acceptance.status : undefined,
    parentDecision: ['accepted', 'rejected'].includes(r.acceptance?.parentDecision?.status) ? r.acceptance.parentDecision.status : undefined,
    model: actual, modelId, modelRank: resolvedId ? 2 : 1, requestedModel: modelName(r.requestedModel) ?? modelName(r.model), thinking: modelName(r.thinking),
    turns: number(r.turnCount) ?? number(r.activity?.turnCount) ?? number(r.progress?.turnCount) ?? number(r.usage?.turns),
    tokens: number(r.tokens?.total) ?? number(r.totalTokens?.total) ?? number(r.activity?.tokens) ?? number(r.progress?.tokens) ?? (number(r.usage?.input) !== undefined && number(r.usage?.output) !== undefined ? r.usage.input + r.usage.output : undefined),
    durationMs: number(r.durationMs) ?? number(r.activity?.durationMs) ?? number(r.progress?.durationMs) ?? number(r.progressSummary?.durationMs) ?? (number(r.endedAt) !== undefined && number(r.startedAt) !== undefined ? number(r.endedAt - r.startedAt) : undefined) };
}

export function snapshotRows(snapshot, anchors, knownRuns = new Map(), modes = new Map(), enriched = false) {
  const rows = [], aliases = [], reasons = new Set();
  if (snapshot?.kind !== 'pi-subagents.async-status-snapshot' || snapshot.version !== 1 || !Array.isArray(snapshot.runs))
    return { rows, reasons: ['snapshot unavailable'], incompatible: true };
  let incompatible = false;
  const malformed = () => { incompatible = true; reasons.add('invalid snapshot data omitted'); };
  const { omitted } = snapshot;
  if (omitted !== undefined && (!isRecord(omitted) || [omitted.runs, omitted.children].some(n => n !== undefined && number(n) === undefined) ||
      omitted.byteLimitExceeded !== undefined && typeof omitted.byteLimitExceeded !== 'boolean')) malformed();
  const limited = incompatible || Boolean(omitted?.children);
  if (omitted?.runs || limited || omitted?.byteLimitExceeded) reasons.add('bounded or incomplete snapshot; counters are lower bounds');
  const visited = new WeakSet();
  function validNode(node, owner) {
    if (!isRecord(node) || !['step', 'subagent', 'workflow'].includes(node.kind) ||
        !(node.kind === 'step' ? owner && stageId(owner, node.id) : nativeId(node.id)) ||
        node.kind === 'step' && Object.hasOwn(node, 'runId') && (!nativeId(node.runId) ||
          node.runId === owner && node.id !== 'step:0' && node.id !== owner)) { malformed(); return false; }
    return true;
  }
  function childrenOf(node, owner) {
    if (node.children !== undefined && !Array.isArray(node.children)) malformed();
    return list(node.children).filter(child => child?.kind !== 'host-step' && validNode(child, owner));
  }
  function walk(node, parentId, owner) {
    const step = node.kind === 'step';
    const id = step ? node.runId ?? stageId(owner, node.id) : nativeId(node.id);
    if (visited.has(node)) { malformed(); return; }
    visited.add(node);
    if (step && node.runId) aliases.push([stageId(owner, node.id), id]);
    const children = childrenOf(node, id);
    const steps = children.filter(c => c?.kind === 'step');
    const mode = modes.get(id) ?? knownRuns.get(id)?.mode ?? (enriched ? node.mode : undefined);
    const agent = node.agent ?? node.role ?? knownRuns.get(id)?.role;
    const multi = ['chain', 'parallel', 'workflow'].includes(mode);
    if (node.kind === 'workflow' || multi || node.kind === 'subagent' && !mode && steps.length > 1 && (!agent || agent === 'other')) {
      for (const c of children) walk(c, parentId, id);
      return;
    }
    // An explicit single launch owns step:0 even beside materialized child steps. Never match by title.
    const single = mode === 'single';
    const ownSteps = node.kind === 'subagent' && (single || steps.length === 1 && (!limited || knownRuns.get(id)?.selfStep))
      ? steps.filter(s => (s.id === 'step:0' || single && s.id === id) && (!s.runId || s.runId === id) &&
          (!agent || agent === 'other' || !s.agent || role(s.agent) === role(agent))) : [];
    const self = ownSteps[0];
    const data = self ?? node;
    let outcome;
    if (enriched) {
      const ownerIncomplete = incompleteOutput(node, malformed);
      const selfIncomplete = self && incompleteOutput(self, malformed);
      if (!ownerIncomplete && !selfIncomplete) outcome = node.outcome ?? data.outcome;
    }
    const fields = runFields({ agent: data.agent ?? node.agent ?? node.role,
      label: enriched && node.label !== node.agent ? node.label : self?.label ?? (step ? node.label : undefined),
      state: node.state ?? data.state, startedAt: data.startedAt ?? node.startedAt, endedAt: data.endedAt ?? node.endedAt,
      activity: data.activity ?? node.activity, model: data.model, thinking: data.thinking,
      structuredOutput: outcome }, id, parentId, 1, 'observer');
    if (self) fields.selfStep = true;
    rows.push(fields);
    for (const child of children) {
      if (ownSteps.includes(child)) {
        for (const nested of childrenOf(child, id)) walk(nested, id, id);
      } else walk(child, id, id);
    }
  }
  for (const root of snapshot.runs) {
    if (root?.kind === 'host-step' || !validNode(root)) continue;
    if (anchors.has(root.id)) walk(root);
    else reasons.add('unbound snapshot roots omitted; branch attribution unknown');
  }
  return { rows, aliases, reasons: [...reasons], incompatible };
}
