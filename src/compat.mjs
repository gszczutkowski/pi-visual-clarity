// Only extension-owned boundaries use these guards; native fallbacks run outside them.
export function attempt(run, failed = () => {}) {
  try { return run(); } catch { failed(); }
}

export function effect(run, failed = () => {}) {
  attempt(() => { void Promise.resolve(run()).catch(failed); }, failed);
}

export function syncResult(value) {
  if (typeof value?.then !== 'function') return value;
  effect(() => value);
  throw new TypeError('Expected synchronous Pi result');
}

export function notify(ctx, text, level) {
  effect(() => ctx?.ui?.notify?.(text, level));
}

export function compatibilityWarnings(context) {
  const seen = new Set();
  return (feature, reason) => {
    const text = `pi-visual-clarity: ${feature}: ${reason}`;
    if (seen.has(text)) return;
    queueMicrotask(() => attempt(() => {
      const target = context();
      if (seen.has(text) || typeof target?.ui?.notify !== 'function') return;
      seen.add(text);
      notify(target, text, 'warning');
    }));
  };
}

export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
