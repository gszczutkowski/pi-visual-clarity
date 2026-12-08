import * as fs from 'node:fs';
import { resolve, relative, dirname, basename, join, isAbsolute } from 'node:path';
import { formatWithOptions, inspect, stripVTControlCharacters, types } from 'node:util';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
const LIMIT = 1024 * 1024, RETAIN = 12;
const KEY = Symbol.for('pi-visual-clarity.diagnostics.v1');
const START = Symbol.for('pi-visual-clarity.process-start.v1');
const processStart = globalThis[START] ??= Math.floor(Date.now() - process.uptime() * 1000);
const clean = value => stripVTControlCharacters(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
function physical(path, io) {
  try { return io.realpathSync(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(physical(parent, io), basename(path));
  }
}
function inside(child, parent) { const rel = relative(parent, child); return !rel || !rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && rel !== '..' && !isAbsolute(rel); }
export function formatDiagnostic(args) {
  const text = formatWithOptions({ colors: false, depth: 6 }, ...args);
  const errors = args.filter(x => types.isNativeError(x));
  const details = errors.map(error => Object.fromEntries(['message', 'stack', 'code', 'errno', 'syscall', 'path'].filter(key => error[key] !== undefined).map(key => [key, error[key]])));
  const first = errors[0];
  const summary = first ? clean(`${first.code ? `${first.code}: ` : ''}${first.message}`) : clean(text).split('\n')[0];
  return { summary, text: clean(text + (details.length ? `\nError arguments: ${inspect(details, { colors: false, depth: 6 })}` : '')),
    stack: errors.map(error => error.stack).filter(Boolean).map(clean).join('\n\n').slice(0, 8192) || undefined };
}
function bounded(value) {
  if (Buffer.byteLength(value) <= LIMIT) return value;
  const marker = '\n[pi-visual-clarity: oversized diagnostic truncated]\n';
  return Buffer.from(value).subarray(0, LIMIT - Buffer.byteLength(marker)).toString('utf8').replace(/\uFFFD$/, '') + marker;
}
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; } // EPERM is not proof of an exited process.
}
export function pruneLogs(directory, { io = fs, isAlive = alive } = {}) {
  const exited = [];
  for (const name of io.readdirSync(directory)) {
    const match = /^pi-([1-9]\d*)-(\d+)\.log(?:\.[12])?$/.exec(name);
    if (!match || isAlive(Number(match[1]))) continue;
    const path = join(directory, name);
    const stat = io.lstatSync(path);
    if (stat.isFile() && !stat.isSymbolicLink()) exited.push({ path, time: stat.mtimeMs });
  }
  exited.sort((a, b) => b.time - a.time || a.path.localeCompare(b.path));
  for (const file of exited.slice(RETAIN)) io.unlinkSync(file.path);
}

export function activateDiagnostics({ enabled, cwd, agentDir = getAgentDir, savedError = () => {},
  console: target = console, io = fs, pid = process.pid, start = processStart, isAlive = alive,
  report = message => process.stderr.write(`${message}\n`) }) {
  if (!enabled) return { dispose() {} };
  target[KEY]?.dispose();
  let active = true, failed = false, capturing = false, path;
  const fail = error => {
    if (failed) return; failed = true;
    try { report(`pi-visual-clarity: diagnostics unavailable: ${clean(String(error?.message ?? error))}`); } catch { /* Never recurse into console. */ }
  };
  try {
    const destination = physical(resolve(typeof agentDir === 'function' ? agentDir() : agentDir, 'diagnostics', 'pi-visual-clarity'), io);
    if (inside(destination, physical(resolve(cwd), io))) throw Error('diagnostics destination is inside the project');
    io.mkdirSync(destination, { recursive: true, mode: 0o700 });
    path = join(destination, `pi-${pid}-${start}.log`);
    pruneLogs(destination, { io, isAlive });
  } catch (error) { fail(error); return { dispose() {} }; }
  const previous = { error: target.error, warn: target.warn }, wrappers = {};
  function write(level, args) {
    if (failed) return;
    const formatted = formatDiagnostic(args);
    const timestamp = new Date().toISOString();
    const entry = bounded(`${timestamp} pid=${pid} ${level.toUpperCase()} ${formatted.text}\n`);
    let size = 0;
    try {
      const stat = io.lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw Error('diagnostic destination is not a regular file');
      size = stat.size;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (size + Buffer.byteLength(entry) > LIMIT) {
      for (let i = 2; i >= 0; i--) {
        const from = i === 0 ? path : `${path}.${i}`;
        try {
          if (i === 2) io.unlinkSync(from);
          else io.renameSync(from, `${path}.${i + 1}`);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      pruneLogs(dirname(path), { io, isAlive });
    }
    io.appendFileSync(path, entry, { encoding: 'utf8', mode: 0o600 });
    if (level === 'error') {
      try { savedError({ timestamp, pid, level, summary: formatted.summary.slice(0, 300), text: formatted.text.slice(0, 2048), stack: formatted.stack, path }); }
      catch (error) { fail(error); }
    }
  }
  for (const level of ['error', 'warn']) {
    wrappers[level] = function(...args) {
      if (active && !capturing) {
        capturing = true;
        try { write(level, args); } catch (error) { fail(error); }
        finally { capturing = false; }
      }
      return previous[level].apply(this, args);
    };
    target[level] = wrappers[level];
  }
  const handle = {
    path,
    dispose() {
      if (!active) return; active = false;
      for (const level of ['error', 'warn']) if (target[level] === wrappers[level]) target[level] = previous[level];
      if (target[KEY] === handle) delete target[KEY];
    },
  };
  target[KEY] = handle;
  return handle;
}
export const diagnosticLimits = Object.freeze({ bytes: LIMIT, backups: 2, exitedFiles: RETAIN });
