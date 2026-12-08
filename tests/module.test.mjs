import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
test('installed Jiti resolves .mjs modules against host aliases with native class identity (no extension loaded in Pi)', () => {
  const child = spawnSync(process.execPath, ['tests/jiti-module.mjs'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(child.status, 0, child.stderr); assert.match(child.stdout, /passed/);
});
