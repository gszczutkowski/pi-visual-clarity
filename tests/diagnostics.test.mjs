import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, resolve } from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { activateDiagnostics, formatDiagnostic, pruneLogs, diagnosticLimits } from '../src/diagnostics.mjs';
function sandbox(t) {
  const base = resolve('tests/.tmp'); fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(join(base, 'diagnostics-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project'); fs.mkdirSync(cwd);
  return { root, cwd, agentDir: join(root, 'agent') };
}
function target() {
  const calls = [];
  const methods = { error(...args) { calls.push({ level: 'error', receiver: this, args }); }, warn(...args) { calls.push({ level: 'warn', receiver: this, args }); } };
  return { calls, methods };
}
test('disabled: no console hook, filesystem call, directory resolution or diagnostic timer', () => {
  const c = target(), original = c.methods.error;
  const unavailable = new Proxy({}, { get() { throw Error('I/O forbidden'); } });
  const handle = activateDiagnostics({ enabled: false, cwd: '.', console: c.methods, io: unavailable, agentDir() { throw Error('resolution forbidden'); } });
  assert.equal(c.methods.error, original); handle.dispose();
});
test('multi-argument EPERM formatting retains placeholders, stack and system fields, strips terminal controls only in copy', t => {
  const env = sandbox(t), c = target(), saved = [];
  const error = Object.assign(new Error('operation not permitted'), { code: 'EPERM', errno: -4048, syscall: 'open', path: 'private-path' });
  const handle = activateDiagnostics({ ...env, enabled: true, console: c.methods, savedError: x => saved.push(x) }); t.after(() => handle.dispose());
  const receiver = {}; const args = ['\x1b[31mindex %s\x1b[0m', 'failed', { item: 3 }, error, '\x1b]8;;https://invalid\x07link\x1b]8;;\x07'];
  c.methods.error.apply(receiver, args);
  assert.equal(c.calls.length, 1); assert.equal(c.calls[0].receiver, receiver); assert.deepEqual(c.calls[0].args, args);
  const log = fs.readFileSync(handle.path, 'utf8');
  for (const text of ['index failed', 'EPERM', '-4048', 'open', 'private-path', 'Error: operation not permitted', 'item: 3']) assert.ok(log.includes(text), text);
  assert.doesNotMatch(log, /\x1b/); assert.match(log, /^\d{4}-.*Z pid=\d+ ERROR /);
  assert.equal(saved.length, 1); assert.equal(saved[0].path, handle.path); assert.match(saved[0].summary, /EPERM: operation not permitted/);
  c.methods.warn('file-only warning'); assert.equal(saved.length, 1);
});
test('oversized UTF-8 entries and rotation: at most 1 MiB, current + two backups', t => {
  const env = sandbox(t), c = target();
  const handle = activateDiagnostics({ ...env, enabled: true, console: c.methods }); t.after(() => handle.dispose());
  for (let i = 0; i < 5; i++) c.methods.error('漢🙂'.repeat(250000));
  const files = fs.readdirSync(join(env.agentDir, 'diagnostics/pi-visual-clarity'));
  assert.equal(files.length, 3);
  for (const file of files) {
    const path = join(env.agentDir, 'diagnostics/pi-visual-clarity', file);
    assert.ok(fs.statSync(path).size <= diagnosticLimits.bytes);
    assert.match(fs.readFileSync(path, 'utf8'), /oversized diagnostic truncated/);
  }
});
test('retention prunes only known exited-process files, never live PIDs, directories or unrelated logs', t => {
  const env = sandbox(t), dir = join(env.root, 'logs'); fs.mkdirSync(dir);
  for (let i = 0; i < 20; i++) { const path = join(dir, `pi-${10000 + i}-100.log`); fs.writeFileSync(path, 'old'); fs.utimesSync(path, i + 1, i + 1); }
  fs.writeFileSync(join(dir, 'pi-123-100.log'), 'live'); fs.writeFileSync(join(dir, 'unrelated.log'), 'keep'); fs.mkdirSync(join(dir, 'pi-999-100.log'));
  pruneLogs(dir, { isAlive: pid => pid === 123 });
  const files = fs.readdirSync(dir);
  assert.equal(files.filter(x => /^pi-10\d+-/.test(x)).length, 12);
  for (const name of ['pi-123-100.log', 'unrelated.log', 'pi-999-100.log']) assert.ok(files.includes(name));
});
test('foreign console wrapper + reactivation/reload + disable: one saved record, original exactly once, old wrapper forward-only', t => {
  const env = sandbox(t), c = target(), saved = [];
  const original = c.methods.error;
  const a = activateDiagnostics({ ...env, enabled: true, console: c.methods, savedError: x => saved.push(x) });
  const old = c.methods.error;
  let foreignCalls = 0;
  const foreign = function(...args) { foreignCalls++; return old.apply(this, args); };
  c.methods.error = foreign; a.dispose(); assert.equal(c.methods.error, foreign);
  const b = activateDiagnostics({ ...env, enabled: true, console: c.methods, savedError: x => saved.push(x) }); t.after(() => b.dispose());
  c.methods.error('once'); assert.equal(saved.length, 1); assert.equal(c.calls.length, 1); assert.equal(foreignCalls, 1);
  b.dispose(); assert.equal(c.methods.error, foreign); c.methods.error('disabled');
  assert.equal(saved.length, 1); assert.equal(c.calls.length, 2);
  c.methods.error = original;
});
test('write failure reports once through non-console channel, forwarding continues, no saved UI record', t => {
  const env = sandbox(t), c = target(), warnings = [], saved = [];
  const io = { ...fs, appendFileSync() { throw Object.assign(Error('disk write denied'), { code: 'EACCES' }); } };
  const handle = activateDiagnostics({ ...env, enabled: true, console: c.methods, io, report: x => warnings.push(x), savedError: x => saved.push(x) });
  for (let i = 0; i < 3; i++) c.methods.error('not saved');
  assert.equal(warnings.length, 1); assert.equal(c.calls.length, 3); assert.equal(saved.length, 0); handle.dispose();
});
test('agent-dir override respected; destination inside the project rejected before mkdir/hook', t => {
  const env = sandbox(t), c = target(), reports = [];
  const original = c.methods.error;
  const rejected = activateDiagnostics({ enabled: true, cwd: env.cwd, agentDir: join(env.cwd, 'agent'), console: c.methods, report: x => reports.push(x) });
  assert.equal(c.methods.error, original); assert.equal(fs.existsSync(join(env.cwd, 'agent')), false); assert.equal(reports.length, 1); rejected.dispose();
  const accepted = activateDiagnostics({ ...env, enabled: true, console: c.methods });
  assert.ok(accepted.path.startsWith(env.agentDir)); accepted.dispose();
});
test('two real concurrent Node processes rotate their own logs; startup pruning leaves live process files alone', { timeout: 15000 }, async t => {
  const env = sandbox(t), children = [];
  t.after(() => { for (const child of children) if (child.exitCode === null) child.kill(); });
  const start = () => {
    const child = fork(new URL('./diagnostic-child.mjs', import.meta.url), [env.cwd, env.agentDir], { execArgv: ['--import', new URL('./host.mjs', import.meta.url).href], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    children.push(child); return child;
  };
  const a = start(), b = start();
  const ready = await Promise.all([once(a, 'message'), once(b, 'message')]);
  assert.ok(ready.every(([x]) => x.ready));
  const dir = join(env.agentDir, 'diagnostics/pi-visual-clarity');
  const before = fs.readdirSync(dir); pruneLogs(dir); assert.deepEqual(fs.readdirSync(dir), before);
  assert.equal(before.length, 6);
  for (const file of before) assert.ok(fs.statSync(join(dir, file)).size <= diagnosticLimits.bytes);
  const exits = children.map(child => once(child, 'exit')); children.forEach(child => child.send('exit'));
  await Promise.all(exits);
});
