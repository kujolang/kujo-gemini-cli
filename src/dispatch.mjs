import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { verifySourceTree } from './source-integrity.mjs';

import lock from '../catalog/review-dependencies.json' with { type: 'json' };
const pin = lock.sources.dispatch;
const fail = (code, message) => ({ ok: false, code, message });

async function readPlan(workspace, requested) {
  const path = resolve(workspace, requested);
  const name = relative(workspace, path);
  if (!name || isAbsolute(name) || name.split('/').some(part => part.startsWith('.')) || await realpath(path) !== path) {
    throw Error('Use a confined regular plan file');
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 32768) throw Error('Unsupported plan');
    const bytes = Buffer.alloc(32769);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== info.size) throw Error('Plan changed');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, bytesRead));
  } finally { await file.close(); }
}

export async function dispatchWorkflow(operation, input, context, host) {
  let plan;
  try { plan = await readPlan(context.workspace, input.plan); }
  catch { return fail('invalid_input', 'Use a regular JSON plan file inside the current workspace.'); }
  const run = operation === 'workflow-run';
  const digest = createHash('sha256').update(plan).digest('hex');
  if (run && digest !== input.digest) return fail('workflow_plan_changed', 'Review the current plan and supply its exact SHA-256 digest.');
  let source;
  let runtimeIdentity;
  try {
    const cache = await realpath(input.cache);
    const rel = relative(context.workspace, cache);
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')) || /[:\\\r\n]/.test(cache)) {
      throw Error('Invalid source cache');
    }
    source = join(cache, pin.sha256);
    runtimeIdentity = await host.verifiedRuntime(host.runtime);
    if (!await verifySourceTree(source, pin, host.signal) || !runtimeIdentity) throw Error('Unverified source');
  } catch { return fail('dispatch_dependency_unavailable', 'Provide the pinned Dispatch source cache and the official Kujo runtime.'); }
  const request = { operation, plan, plan_sha256: digest, repository: context.workspace,
    workspace_id: context.workspace_id, revision: pin.revision };
  if (run) {
    const state = join(context.state, 'workflows');
    const workspace = join(state, context.workspace_id);
    request.run_id = randomUUID();
    request.run_directory = join(workspace, request.run_id);
    for (const path of [context.state, state, workspace]) await host.directory(path, true);
    let count = 0;
    for await (const entry of await opendir(workspace)) {
      if (++count >= 512) return fail('evidence_capacity', 'Archive earlier workflow evidence before starting another run.');
    }
    await host.directory(request.run_directory, true);
  }
  if (runtimeIdentity !== host.runtimeIdentity(await lstat(host.runtime, { bigint: true }))) {
    return fail('dispatch_dependency_unavailable', 'The pinned runtime changed before Dispatch admission.');
  }
  return host.worker(request, source, run);
}
