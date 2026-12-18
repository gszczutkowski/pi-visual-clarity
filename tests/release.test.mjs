import test from 'node:test';
import assert from 'node:assert/strict';
import { publishRelease } from '../scripts/release.mjs';

const sha = 'a'.repeat(40);
const tag = 'v0.2.0', repo = 'owner/repo', api = `repos/${repo}/git`;
const gitObject = (type, sha) => JSON.stringify({ object: { type, sha } });
function fixture({ releases = '', existing, peeled, failCreate, failPublish, ...overrides } = {}) {
  const calls = [];
  return {
    calls,
    options: {
      version: '0.2.0', changelog: '# Changelog\n\n## [0.2.0]\n',
      ref: 'refs/heads/main', sha, repository: repo, tagsProtected: true,
      run(command, args) {
        calls.push([command, ...args]);
        assert.equal(command, 'gh');
        if (args[1] === `repos/${repo}/releases`) return releases;
        if (args[1] === '--method') {
          if (failCreate || existing) throw Error(failCreate ?? 'Tag already exists');
          return gitObject('commit', sha);
        }
        if (args[1] === `${api}/ref/tags/${tag}`) {
          if (!existing) throw Error('Tag not found');
          return existing;
        }
        if (args[1].startsWith(`${api}/tags/`) && peeled) return peeled;
        if (args[0] === 'release') {
          if (failPublish) throw Error(failPublish);
          return '';
        }
        assert.fail(`Unexpected command: ${args.join(' ')}`);
      },
      ...overrides,
    },
  };
}

test('main publishes missing version at the exact checked commit', () => {
  const { options, calls } = fixture();
  assert.equal(publishRelease(options), true);
  assert.deepEqual(calls.slice(1), [
    ['gh', 'api', '--method', 'POST', `${api}/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`],
    ['gh', 'release', 'create', tag, '--repo', repo, '--verify-tag', '--title', tag, '--generate-notes'],
  ]);
});

test('published version is a no-op on later main pushes and retries', () => {
  const { options, calls } = fixture({ releases: 'v0.1.0\nv0.2.0\n', tagsProtected: false });
  assert.equal(publishRelease(options), false);
  assert.deepEqual(calls, [['gh', 'api', 'repos/owner/repo/releases', '--paginate', '--jq', '.[] | select(.draft == false) | .tag_name']]);
});

test('matching existing lightweight and annotated tags are resolved remotely', () => {
  const annotation = 'b'.repeat(40);
  for (const [existing, peeled] of [[gitObject('commit', sha)], [gitObject('tag', annotation), gitObject('commit', sha)]]) {
    const { options, calls } = fixture({ ref: `refs/tags/${tag}`, existing, peeled });
    assert.equal(publishRelease(options), true);
    assert.deepEqual(calls[2], ['gh', 'api', `${api}/ref/tags/${tag}`]);
    if (peeled) assert.deepEqual(calls[3], ['gh', 'api', `${api}/tags/${annotation}`]);
    assert.ok(calls.at(-1).includes('--verify-tag'));
  }
});

test('refuses to publish if a competing create won the tag at another commit', () => {
  const { options, calls } = fixture({ existing: gitObject('commit', 'c'.repeat(40)) });
  assert.throws(() => publishRelease(options), /Remote tag does not point to the checked commit/);
  assert.deepEqual(calls.slice(1).map(call => call[2]), ['--method', `${api}/ref/tags/${tag}`]);
});

test('does not create a tag or publish without the protection precondition', () => {
  const { options, calls } = fixture({ tagsProtected: false });
  assert.throws(() => publishRelease(options), /Protect v\* tags/);
  assert.equal(calls.length, 1);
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

test('tag lookup and publication failures stop immediately', () => {
  const denied = fixture({ failCreate: 'Tag creation denied' });
  assert.throws(() => publishRelease(denied.options), /Tag creation denied/);
  assert.deepEqual(denied.calls.at(-1), ['gh', 'api', `${api}/ref/tags/${tag}`]);
  const failed = fixture({ failPublish: 'Publication failed' });
  assert.throws(() => publishRelease(failed.options), /Publication failed/);
  assert.equal(failed.calls.length, 3);
});
