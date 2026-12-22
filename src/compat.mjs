export const MIN_PI_VERSION = '1.8.0';

export function supportsPiVersion(version) {
  const match = typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  if (!match || match[0] !== version) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return [major, minor, patch].every(Number.isSafeInteger) && (major > 1 || major === 1 && minor >= 8);
}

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
