// Plain module smoke check, NOT Pi's extension loader and NOT a running Pi session.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const hostRoot = process.env.PI_TEST_HOST;
const require = createRequire(join(hostRoot, 'package.json'));
const { createJiti } = require('jiti');
const alias = { '@earendil-works/pi-coding-agent': join(hostRoot, 'dist/index.js'), '@earendil-works/pi-tui': require.resolve('@earendil-works/pi-tui') };
const jiti = createJiti(import.meta.url, { alias, moduleCache: false, fsCache: false });
const bridge = await jiti.import(resolve('src/transcript/ui-bridge.mjs'));
const { Container } = await import(pathToFileURL(alias['@earendil-works/pi-tui']).href);
const document = new Container(), chat = new Container();
document.addChild(new Container()); document.addChild(new Container()); document.addChild(chat);
assert.equal(bridge.locateTranscript({ children: [document] }), chat);
console.log('Jiti module aliases and native class identity: passed');
