// The upstream Software Factory owns private grant validation and mission state.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { opendir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readBinding } from './operator-binding.mjs';

const exec = promisify(execFile);
const send = value => process.stdout.write(JSON.stringify(value) + '\n');

let request = '';
for await (const chunk of process.stdin) {
  request += chunk;
  if (request.length > 16384) process.exit(64);
}
const input = JSON.parse(request);
const submitting = input.tool === 'factory_control_submit';
const grantBytes = await readFile(input.grant);
if (createHash('sha256').update(grantBytes).digest('hex') !== input.grantDigest) process.exit(3);
const grant = JSON.parse(grantBytes);
if (submitting && !grant.actions?.includes('submit')) {
  send({ ok: false, code: 'approval_required', message: 'The native grant lacks submit authority.' });
  process.exit(0);
}
const { createControlSession } = await import(pathToFileURL(join(input.root, 'factory/control-mcp.mjs')).href);
const session = createControlSession({ capabilityFile: input.grant, allowActions: [submitting ? 'submit' : 'prepare'] });
const stop = new AbortController();
process.once('SIGTERM', () => stop.abort());

async function observedTimeout(result) {
  if (result.state !== 'interrupted' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(result.submissionId)) return false;
  const directory = join(grant.stateRoot, result.submissionId);
  try {
    const submitted = await readBinding(join(directory, 'submitted.json'));
    if (submitted.schema !== 'kujo.factory.control-submit/v1' || submitted.uid !== grant.uid ||
        submitted.missionSha256 !== result.missionSha256 || typeof submitted.sessionId !== 'string') return false;
    let remaining = 128;
    for await (const candidate of await opendir(directory)) {
      if (--remaining < 0) return false;
      if (!candidate.isFile() || !/^[a-f0-9-]{36}\.receipt\.json$/.test(candidate.name)) continue;
      const receipt = await readBinding(join(directory, candidate.name)).catch(() => null);
      if (receipt?.schema === 'kujo.factory.control-receipt/v1' && receipt.type === 'cancellation-requested' &&
          receipt.reason === 'mission-timeout' && receipt.grantSha256 === input.grantDigest &&
          receipt.sessionId === submitted.sessionId && receipt.submissionId === result.submissionId) return true;
    }
  } catch {}
  return false;
}

async function run() {
  if (submitting) {
    const before = await session.call('factory_control_status', { submissionId: input.parameters.preparedId });
    if (before.state !== 'prepared' || before.missionSha256 !== input.parameters.missionSha256) {
      send({ ok: false, code: 'approval_required', message: 'The frozen mission identity or submission state changed.' });
      return;
    }
    try {
      await exec(process.execPath, [join(input.root, 'scripts/doctor.mjs'), '--offline'], {
        cwd: input.root, signal: stop.signal, timeout: 45000, maxBuffer: 131072
      });
    } catch {
      send({ ok: false, code: 'factory_preflight_blocked', message: 'Run the canonical Software Factory offline doctor and resolve its blocking checks before submitting.' });
      return;
    }
  }
  if (stop.signal.aborted) return;
  let result = await session.call(input.tool, input.parameters);
  if (input.tool === 'factory_control_read_artifact') {
    result = { path: result.path, sha256: result.sha256 };
  }
  if (submitting) {
    const submissionId = result.submissionId;
    do {
      await setTimeout(500, undefined, { signal: stop.signal });
      result = await session.call('factory_control_status', { submissionId });
    } while (result.state === 'running');
  }
  if (await observedTimeout(result)) result.interruptionReason = 'mission-timeout';
  send({ ok: true, result });
}
try {
  await run();
} finally { await session.close(); }
