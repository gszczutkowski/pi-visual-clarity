import { activateDiagnostics } from '../src/diagnostics.mjs';
const target = { error() {}, warn() {} };
const handle = activateDiagnostics({ enabled: true, cwd: process.argv[2], agentDir: process.argv[3], console: target });
for (let i = 0; i < 4; i++) target.error(`child ${process.pid} ${i}: ` + 'x'.repeat(600000));
process.send({ ready: true, path: handle.path });
process.on('message', () => { handle.dispose(); process.disconnect(); });
