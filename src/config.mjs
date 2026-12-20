import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const defaults = Object.freeze({ enabled: true, transcript: true, footer: true, promptNavigation: true,
  asyncActivity: Object.freeze({ enabled: true, reducedMotion: false, nestedResults: true }), diagnostics: Object.freeze({ enabled: false }) });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function validate(value, schema = defaults, prefix = '') {
  if (!object(value)) throw Error(`${prefix || 'config'} must be an object`);
  for (const [key, val] of Object.entries(value)) {
    if (!Object.hasOwn(schema, key)) throw Error(`Unknown key ${prefix}${key}`);
    if (object(schema[key])) validate(val, schema[key], `${prefix}${key}.`);
    else if (typeof val !== 'boolean') throw Error(`${prefix}${key} must be a boolean`);
  }
  return value;
}
function merge(base, patch) {
  return Object.fromEntries(Object.keys(base).map(key => [key, object(base[key]) ? merge(base[key], patch[key] ?? {}) : patch[key] ?? base[key]]));
}
export function resolveConfig(base = {}, project = {}, trusted = false, warn = () => {}) {
  let value = merge(defaults, {});
  for (const [label, patch] of [['extension', base], ['project', project]]) {
    try {
      validate(patch);
      if (label === 'project' && !trusted && patch.diagnostics?.enabled === true && !value.diagnostics.enabled) {
        warn('Untrusted project cannot enable private diagnostics');
        value = merge(value, { ...patch, diagnostics: { ...patch.diagnostics, enabled: false } });
      } else value = merge(value, patch);
    } catch (error) { warn(`${label} config ignored: ${error.message}`); }
  }
  if (!trusted) value.asyncActivity.nestedResults = false;
  return value;
}
export function loadConfig(directory, cwd, trusted, warn, configDir = '.pi') {
  const read = path => {
    try { return JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') warn(`Cannot read ${path}: ${error.message}`); return {}; }
  };
  return resolveConfig(read(join(directory, 'config.json')), read(join(cwd, configDir, 'pi-visual-clarity', 'config.json')), trusted, warn);
}
