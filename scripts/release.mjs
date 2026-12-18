import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function publishRelease({ version, changelog, ref, sha, repository, tagsProtected, run }) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const tag = `v${version}`;
  assert.ok(ref === 'refs/heads/main' || ref === `refs/tags/${tag}`, 'Release requires main or a tag matching package.json');
  assert.ok(changelog.split(/\r?\n/).includes(`## [${version}]`), 'Missing changelog entry');
  assert.match(sha, /^[a-f0-9]{40}$/);
  const releases = run('gh', ['api', `repos/${repository}/releases`, '--paginate', '--jq', '.[] | select(.draft == false) | .tag_name']);
  if (releases.split(/\r?\n/).includes(tag)) return false;

  // GitHub Release creation has no compare-and-set on tag SHA. The repo must forbid tag moves/deletion.
  assert.equal(tagsProtected, true, 'Protect v* tags from updates and deletion before enabling releases');
  const api = `repos/${repository}/git`;
  let response;
  try {
    // Create only: GitHub rejects the request if a concurrent writer already created this ref.
    response = run('gh', ['api', '--method', 'POST', `${api}/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`]);
  } catch (createError) {
    try { response = run('gh', ['api', `${api}/ref/tags/${tag}`]); }
    catch { throw createError; }
  }
  let remote = JSON.parse(response).object;
  while (remote?.type === 'tag' && /^[a-f0-9]{40}$/.test(remote.sha)) {
    remote = JSON.parse(run('gh', ['api', `${api}/tags/${remote.sha}`])).object;
  }
  assert.ok(remote?.type === 'commit' && remote.sha === sha, 'Remote tag does not point to the checked commit');
  run('gh', ['release', 'create', tag, '--repo', repository, '--verify-tag', '--title', tag, '--generate-notes']);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const published = publishRelease({
    version: JSON.parse(readFileSync('package.json', 'utf8')).version,
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
    ref: process.env.GITHUB_REF,
    sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    repository: process.env.GITHUB_REPOSITORY,
    tagsProtected: process.env.RELEASE_TAGS_PROTECTED === 'true',
    run: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
  });
  console.log(published ? 'Release published' : 'Release already published; skipped');
}
