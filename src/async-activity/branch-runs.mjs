const terminal = new Set(['complete', 'completed', 'failed', 'partial', 'stopped', 'rejected']);

export class BranchRuns {
  generation = 0;
  runs = new Map();
  anchors = new Set();
  reasons = new Set();
  aliases = new Map();
  reset(scope, anchors = []) {
    this.generation++;
    this.scope = scope;
    this.runs.clear(); this.anchors = new Set(anchors); this.reasons.clear(); this.aliases.clear();
    return this.generation;
  }
  alias(from, to) {
    if (from === to) return;
    // A reused workflow key is no longer proof of a particular attempt.
    if (this.aliases.has(from) && this.aliases.get(from) !== to) {
      this.aliases.set(from, null);
      this.reasons.add('ambiguous stage identity');
      return;
    }
    this.aliases.set(from, to);
    if (this.runs.has(from)) {
      const row = this.runs.get(from);
      this.runs.delete(from); this.merge([{ ...row, id: to }]);
      for (const child of this.runs.values()) if (child.parentId === from) child.parentId = to;
    }
  }
  merge(rows, generation = this.generation) {
    if (generation !== this.generation) return false;
    for (const observed of rows) {
      if (this.aliases.get(observed.id) === null) { this.reasons.add('ambiguous stage identity'); continue; }
      const id = this.aliases.get(observed.id) ?? observed.id;
      const parentId = this.aliases.get(observed.parentId) ?? observed.parentId;
      const previous = this.runs.get(id) ?? {};
      const next = { ...previous, id };
      if (parentId && parentId !== id && !previous.parentId) next.parentId = parentId;
      // Field provenance is independent: a receipt with a label knows nothing about a later result.
      if (!previous.label || observed.labelRank > previous.labelRank) {
        next.label = observed.label; next.labelRank = observed.labelRank;
      }
      if (!previous.role || previous.role === 'other') next.role = observed.role;
      if (observed.workOutcome && (!previous.workOutcome || observed.outcomeRank > previous.outcomeRank)) {
        next.workOutcome = observed.workOutcome;
        if (previous.workOutcome !== next.workOutcome) next.explanation = undefined;
        next.outcomeSource = observed.outcomeSource; next.outcomeRank = observed.outcomeRank;
      }
      if (observed.workOutcome === next.workOutcome && observed.explanation &&
          (!next.explanation || observed.outcomeRank >= next.outcomeRank)) next.explanation = observed.explanation;
      if (observed.executionState && (!terminal.has(previous.executionState) ||
          terminal.has(observed.executionState) && observed.stateRank > previous.stateRank)) {
        next.executionState = observed.executionState; next.stateRank = observed.stateRank;
      }
      if (observed.model && (!previous.model || observed.modelRank > previous.modelRank)) {
        next.model = observed.model; next.modelId = observed.modelId; next.modelRank = observed.modelRank;
      }
      for (const key of ['featureId', 'mode', 'selfStep', 'startedAt', 'order', 'requestedModel', 'thinking', 'timedOut'])
        if (observed[key] !== undefined) next[key] ??= observed[key];
      for (const key of ['turns', 'tokens', 'durationMs'])
        if (observed[key] !== undefined) next[key] = Math.max(previous[key] ?? 0, observed[key]);
      for (const key of ['acceptance', 'parentDecision']) if (observed[key] !== undefined) next[key] = observed[key];
      this.runs.set(id, next);
    }
    return true;
  }
  counts() {
    const rows = [...this.runs.values()];
    const steps = rows.filter(r => r.role !== 'coordinator');
    return { features: new Set(rows.filter(r => r.role === 'coordinator').map(r => r.featureId ? `task:${r.featureId}` : `run:${r.id}`)).size,
      steps: steps.length, done: steps.filter(r => ['complete', 'completed'].includes(r.executionState)).length,
      incomplete: this.reasons.size > 0 };
  }
}
