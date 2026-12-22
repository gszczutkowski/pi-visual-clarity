import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_PI_VERSION, supportsPiVersion } from '../src/compat.mjs';

test('Pi compatibility uses a stable minimum, not an exact-version allowlist', () => {
  assert.equal(MIN_PI_VERSION, '1.8.0');
  for (const version of [MIN_PI_VERSION, '1.8.1', '1.9.0', '1.10.0', '1.11.0', '1.100.0', '2.0.0', '10.0.0', '1.8.0+build.1']) {
    assert.equal(supportsPiVersion(version), true, version);
  }
  for (const version of ['0.99.0', '1.7.99', '1.8.0-rc.1', '2.0.0-beta.1', '1.8', 'v1.8.0', '01.8.0', '1.8.0\n', '1.8.0+bad_build', '9007199254740992.0.0', '', null, undefined, 1.8]) {
    assert.equal(supportsPiVersion(version), false, String(version));
  }
});
