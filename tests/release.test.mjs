import test from 'node:test';
import assert from 'node:assert/strict';
import { publishRelease } from '../scripts/release.mjs';

const sha = 'a'.repeat(40);
function fixture({ releases = '', tag = '', tagSha = sha, ...overrides } = {}) {
  const calls = [];
  return {
    calls,
    options: {
      version: '0.2.0', changelog: '# Changelog\n\n## [0.2.0]\n',
      ref: 'refs/heads/main', sha, repository: 'owner/repo',
      run(command, args) {
        calls.push([command, ...args]);
        if (command === 'gh' && args[0] === 'api') return releases;
        if (command === 'git' && args[0] === 'tag') return tag;
        if (command === 'git' && args[0] === 'rev-parse') return tagSha;
        return '';
      },
      ...overrides,
    },
  };
}

test('main publishes missing version at the exact checked commit', () => {
  const { options, calls } = fixture();
  assert.equal(publishRelease(options), true);
  assert.deepEqual(calls.at(-1), ['gh', 'release', 'create', 'v0.2.0', '--target', sha, '--title', 'v0.2.0', '--generate-notes']);
});

test('published version is a no-op on later main pushes and retries', () => {
  const { options, calls } = fixture({ releases: 'v0.1.0\nv0.2.0\n' });
  assert.equal(publishRelease(options), false);
  assert.equal(calls.length, 1);
});

test('matching existing tag is verified rather than recreated', () => {
  const { options, calls } = fixture({ ref: 'refs/tags/v0.2.0', tag: 'v0.2.0\n' });
  assert.equal(publishRelease(options), true);
  assert.ok(calls.at(-1).includes('--verify-tag'));
  assert.ok(!calls.at(-1).includes('--target'));
});

test('refuses to publish a tag pointing elsewhere', () => {
  const { options, calls } = fixture({ tag: 'v0.2.0', tagSha: 'b'.repeat(40) });
  assert.throws(() => publishRelease(options), /another commit/);
  assert.ok(!calls.some(call => call[1] === 'release'));
});

test('invalid version, missing changelog, wrong tag and non-main branch fail before API calls', () => {
  for (const overrides of [
    { version: '0.02.0' }, { changelog: '## [0.1.0]' },
    { ref: 'refs/tags/v0.1.0' }, { ref: 'refs/heads/feature' }, { sha: '' },
  ]) {
    const { options, calls } = fixture(overrides);
    assert.throws(() => publishRelease(options));
    assert.equal(calls.length, 0);
  }
});

test('API errors are failures, not permission to create a release', () => {
  const { options } = fixture({ run() { throw new Error('API unavailable'); } });
  assert.throws(() => publishRelease(options), /API unavailable/);
});
