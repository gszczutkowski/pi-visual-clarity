// Resolve host-provided packages without installing or loading an extension in Pi.
import { registerHooks, createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const npmRoot = () => process.env.npm_execpath
  ? execFileSync(process.execPath, [process.env.npm_execpath, 'root', '-g'], { encoding: 'utf8' }).trim()
  : execFileSync(process.platform === 'win32' ? 'cmd.exe' : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', 'npm root -g'] : ['root', '-g'], { encoding: 'utf8' }).trim();
const root = process.env.PI_TEST_HOST ?? join(npmRoot(), '@earendil-works/pi-coding-agent');
process.env.PI_TEST_HOST = root;
const host = createRequire(join(root, 'package.json'));
const paths = new Map(['pi-tui'].map(name => [`@earendil-works/${name}`, host.resolve(`@earendil-works/${name}`)]));
paths.set('@earendil-works/pi-coding-agent', join(root, 'dist/index.js'));
registerHooks({ resolve(specifier, context, next) {
  if (paths.has(specifier)) {
    return { url: pathToFileURL(paths.get(specifier)).href, shortCircuit: true };
  }
  return next(specifier, context);
} });
const { initTheme } = await import('@earendil-works/pi-coding-agent');
initTheme('dark', false);
