import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { VERSION } from '@earendil-works/pi-coding-agent';
test('installed Jiti resolves .mjs modules against host aliases with native class identity (no extension loaded in Pi)', () => {
  const child = spawnSync(process.execPath, ['tests/jiti-module.mjs'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(child.status, 0, child.stderr); assert.match(child.stdout, /passed/);
});
test('Pi 1.10.0 bundled virtual modules preserve transcript class identity (no extension loaded in Pi)', { skip: VERSION !== '1.10.0' }, () => {
  const child = spawnSync(process.execPath, ['tests/bundled-module.mjs'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(child.status, 0, child.stderr); assert.match(child.stdout, /passed/);
});
