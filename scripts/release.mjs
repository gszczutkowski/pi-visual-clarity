import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function publishRelease({ version, changelog, ref, sha, repository, run }) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const tag = `v${version}`;
  assert.ok(ref === 'refs/heads/main' || ref === `refs/tags/${tag}`, 'Release requires main or a tag matching package.json');
  assert.ok(changelog.split(/\r?\n/).includes(`## [${version}]`), 'Missing changelog entry');
  assert.match(sha, /^[a-f0-9]{40}$/);
  const releases = run('gh', ['api', `repos/${repository}/releases`, '--paginate', '--jq', '.[] | select(.draft == false) | .tag_name']);
  if (releases.split(/\r?\n/).includes(tag)) return false;

  // Never publish an existing tag from a different commit or move it.
  const tags = run('git', ['tag', '--list', tag]).trim();
  if (tags) {
    assert.equal(run('git', ['rev-parse', `${tag}^{commit}`]).trim(), sha, 'Existing tag points to another commit');
  }
  run('gh', ['release', 'create', tag, ...(tags ? ['--verify-tag'] : ['--target', sha]), '--title', tag, '--generate-notes']);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const published = publishRelease({
    version: JSON.parse(readFileSync('package.json', 'utf8')).version,
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
    ref: process.env.GITHUB_REF,
    sha: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY,
    run: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
  });
  console.log(published ? 'Release published' : 'Release already published; skipped');
}
