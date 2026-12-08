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
    this.aliases.set(from, to);
    if (this.runs.has(from)) { const row = this.runs.get(from); this.runs.delete(from); this.merge([{ ...row, id: to }]); }
  }
  merge(rows, generation = this.generation) {
    if (generation !== this.generation) return false;
    for (const observed of rows) {
      const row = { ...observed, id: this.aliases.get(observed.id) ?? observed.id };
      if (row.parentId) row.parentId = this.aliases.get(row.parentId) ?? row.parentId;
      const previous = this.runs.get(row.id) ?? {};
      const next = { ...previous };
      for (const [key, value] of Object.entries(row)) {
        if (value === undefined || key === 'role' && value === 'other' && previous.role || key === 'label' && value === row.id && previous.label) continue;
        const labelField = key === 'label' || key === 'labelRank';
        if (labelField && (row.labelRank ?? 0) < (previous.labelRank ?? 0)) continue;
        const placeholder = labelField && ((row.labelRank ?? 0) > (previous.labelRank ?? 0) || previous.label === row.id) || key === 'role' && previous.role === 'other';
        if (!placeholder && previous[key] !== undefined && (row.evidenceRank ?? 0) < (previous.evidenceRank ?? 0) && !['executionState', 'turns', 'tokens'].includes(key)) continue;
        if (key === 'executionState' && ['complete', 'completed', 'failed', 'partial', 'stopped', 'rejected'].includes(previous[key])) continue;
        next[key] = ['turns', 'tokens'].includes(key) && previous[key] !== undefined ? Math.max(value, previous[key]) : value;
      }
      this.runs.set(row.id, next);
    }
    return true;
  }
  counts() {
    const rows = [...this.runs.values()];
    const steps = rows.filter(r => r.role !== 'coordinator');
    return { features: new Set(rows.filter(r => r.role === 'coordinator').map(r => r.featureId ?? r.id)).size,
      steps: steps.length, done: steps.filter(r => ['complete', 'completed'].includes(r.executionState)).length,
      incomplete: this.reasons.size > 0 };
  }
}
