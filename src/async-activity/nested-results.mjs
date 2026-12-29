import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { incompleteOutput, runFields } from './run-fields.mjs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const limit = 256 * 1024;

// pi-subagents 0.90–0.91 lifecycle v3. Never follow a path supplied by a report or snapshot.
function tempRoot() {
  const configured = process.env.PI_SUBAGENTS_TEMP_ROOT?.trim();
  if (configured) return isAbsolute(configured) ? resolve(configured) : undefined;
  if (process.getuid) return join(tmpdir(), `pi-subagents-uid-${process.getuid()}`);
  const user = (process.env.USERNAME || process.env.USER || process.env.LOGNAME)?.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (user) return join(tmpdir(), `pi-subagents-user-${user}`);
}

async function readRecord(root, parent, id) {
  const file = join(root, 'async-subagent-results', 'nested', parent, `${id}.json`);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > limit || await realpath(file) !== file) return;
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size !== stat.size || current.ino !== stat.ino || current.dev !== stat.dev) return;
    const buffer = Buffer.alloc(current.size + 1);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead === current.size) return JSON.parse(buffer.toString('utf8', 0, bytesRead));
  } finally { await handle.close(); }
}

export async function nestedResult(row, asyncDir, sessionFile, root = tempRoot(), malformed) {
  const { id, parentId } = row;
  if (!root || !uuid.test(parentId) || !uuid.test(id) || id === parentId || typeof sessionFile !== 'string' ||
      asyncDir !== join(root, 'async-subagent-runs', parentId) || !sessionFile.endsWith('.jsonl') || !isAbsolute(sessionFile)) return;
  const owner = join(sessionFile.slice(0, -'.jsonl'.length), parentId, 'run-0', 'session.jsonl');
  const state = row.executionState === 'completed' ? 'complete' : row.executionState;
  try {
    const data = await readRecord(root, parentId, id);
    if (data?.lifecycleArtifactVersion !== 3 || data.id !== id || data.sessionId !== owner || data.mode !== 'single' ||
        data.runId !== undefined && data.runId !== id || data.parentRunId !== undefined && data.parentRunId !== parentId ||
        data.asyncDir !== join(root, 'nested-subagent-runs', parentId, id) || data.state !== state ||
        !Array.isArray(data.results) || data.results.length !== 1) return;
    const result = data.results[0];
    if (typeof result?.agent !== 'string' || result.agent !== data.agent || result.runId !== undefined && result.runId !== id) return;
    const { outputPartial, structuredOutputFailed } = result;
    let invalidFlags = false;
    const markMalformed = () => { invalidFlags = true; };
    const outerIncomplete = incompleteOutput(data, markMalformed);
    const fields = runFields({ agent: result.agent, sessionName: result.sessionName,
      timedOut: data.timedOut === true || result.timedOut === true || result.execution?.timedOut === true,
      totalTokens: data.totalTokens, tokens: result.tokens, usage: result.usage, turnCount: result.turnCount,
      startedAt: result.startedAt, endedAt: result.endedAt, durationMs: result.durationMs,
      activity: { durationMs: data.durationMs }, progressSummary: result.progressSummary,
      structuredOutput: result.structuredOutput, outputPartial, structuredOutputFailed, acceptance: result.acceptance },
    id, parentId, 2, outerIncomplete ? 'metadata' : 'nested-result', markMalformed);
    if (fields.role !== row.role) return;
    if (invalidFlags) malformed?.();
    if (data.outputPartial !== true && data.structuredOutputFailed !== true) return fields;
  } catch { /* Missing, expired, unreadable or malformed results are not verdicts. */ }
}
