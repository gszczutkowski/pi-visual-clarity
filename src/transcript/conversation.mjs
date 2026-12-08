// Local records only: no Pi types, components, session writes or RPC payloads.
export function conversation(records) {
  const sections = [];
  let frame, group, unnamed = 0;
  const close = () => { frame = group = undefined; unnamed = 0; };
  const activity = () => {
    if (!frame) { frame = { kind: 'activity', id: `activity:${recordId}`, items: [] }; sections.push(frame); }
    return frame;
  };
  let recordId;
  for (let i = 0; i < records.length; i++) {
    const r = records[i]; recordId = r.id;
    if (r.kind === 'separator') {
      let before = i - 1, after = i + 1;
      while (records[before]?.kind === 'separator') before--;
      while (records[after]?.kind === 'separator') after++;
      if (!records[before] || records[before].kind === 'notice' || ['notice', 'prompt'].includes(records[after]?.kind)) {
        close(); sections.push({ ...r, kind: 'notice' });
      }
      continue;
    }
    if (r.kind === 'prompt' || r.kind === 'notice' || r.wake || r.interrupted) {
      close(); sections.push(r);
      if (r.kind !== 'assistant') continue;
      if (r.interrupted) continue; // No inferred policy for interrupted partial answers.
      if (r.wake) continue;
    }
    if (r.kind === 'assistant') {
      let continued = r.hasTools;
      for (let j = i + 1; !continued && j < records.length; j++) {
        const next = records[j];
        if (next.kind === 'prompt' || next.wake) break;
        if (next.kind === 'assistant' || next.kind === 'tool' || next.kind === 'exchange') continued = true;
      }
      if (r.thinking) { activity().items.push({ kind: 'thinking', id: r.id }); }
      if (r.text?.trim()) {
        if (!continued) { close(); sections.push({ kind: 'answer', id: r.id, text: r.text }); }
        else {
          group = { kind: 'progress', id: r.id, text: r.text, tools: [] };
          activity().items.push(group);
        }
      }
    } else if (r.kind === 'tool') {
      if (!group) {
        group = { kind: 'progress', id: `tools:${r.id}`, text: unnamed++ === 0 ? 'Agent research' : 'AI tools', tools: [] };
        activity().items.push(group);
      }
      group.tools.push(r.id);
    } else if (r.kind === 'exchange' || r.kind === 'error') {
      activity().items.push(r); group = undefined;
    }
  }
  return sections;
}
