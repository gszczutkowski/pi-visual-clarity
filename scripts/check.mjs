import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const files = ['index.ts', ...readdirSync('src').filter(x => x.endsWith('.mjs')).map(x => `src/${x}`)];
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`Syntax: ${files.length} files checked`);
