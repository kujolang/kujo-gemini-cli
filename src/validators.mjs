import { lstat, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { readBinding, writeBinding } from './operator-binding.mjs';
import { productOperations } from './products.mjs';
import { verifySourceTree } from './source-integrity.mjs';

import lock from '../catalog/review-dependencies.json' with { type: 'json' };
const bindings = new Map([
  ['kujo.spec.contract.validate', ['spec', 'spec.kujo']],
  ['kujo.dispatch.workflow.validate', ['dispatch', 'dispatch_validate.kujo']],
  ['kujo.workcell.definition.validate', ['workcell', 'workcell.kujo']],
  ['kujo.workcell.definition.inspect', ['workcell', 'workcell.kujo']],
  ['kujo.gemini.mcp.manifest.validate-inline', ['mcp', 'mcp_validate.kujo']],
  ['kujo.gemini.eval.inline', ['eval', 'eval.kujo']],
  ['kujo.foreman.release.judge', ['kujo-foreman', 'foreman-judge.kujo']],
  ['kujo.dossier.records.validate', ['dossier', 'dossier.kujo']],
  ['kujo.versionseal.records.validate', ['versionseal', 'versionseal.kujo']],
  ['kujo.redact.document.scan', ['redact', 'redact-inline.kujo', 'scan']],
  ['kujo.redact.document.sanitize', ['redact', 'redact-inline.kujo', 'sanitize']]
]);
export const validatorIds = [...bindings.keys()];
const fail = (code, message) => ({ ok: false, code, message });

async function pinnedSource(cache, product, signal) {
  const pin = lock.sources[product];
  const root = join(cache, pin.sha256);
  if (!await verifySourceTree(root, pin, signal)) throw Error('Unverified validator source');
  return { root, revision: pin.revision };
}

async function outsideWorkspace(workspace, selected) {
  const cache = await realpath(selected);
  const rel = relative(workspace, cache);
  if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')) || /[:\\\r\n]/.test(cache)) {
    throw Error('Source cache overlaps the workspace or has an invalid path.');
  }
  return cache;
}

async function validatorCache(context, directory) {
  const parent = join(context.state, 'validators');
  await directory(context.state, false);
  await directory(parent, false);
  const config = await readBinding(join(parent, context.workspace_id + '.json'));
  if (await outsideWorkspace(context.workspace, config.cache) !== config.cache) throw Error('Cache changed.');
  return config.cache;
}

export async function boundProductSource(context, directory, product, signal) {
  let cache;
  try { cache = await validatorCache(context, directory); }
  catch { return fail('approval_required', 'Bind the pinned validators in the operator terminal.'); }
  try { return { ok: true, ...await pinnedSource(cache, product, signal) }; }
  catch { return fail('validator_dependency_unavailable', 'The pinned product source is unavailable or modified.'); }
}

export async function validators(operation, input, context, host) {
  const parent = join(context.state, 'validators');
  const record = join(parent, context.workspace_id + '.json');
  if (operation === 'validator-bind') {
    try {
      const cache = await outsideWorkspace(context.workspace, input.cache);
      for (const product of new Set(['ability', ...[...bindings.values(), ...productOperations.values()].map(([name]) => name)])) await pinnedSource(cache, product, host.signal);
      if (!await host.verifiedRuntime(host.runtime)) throw Error('The runtime is unverified.');
      if (host.signal.aborted) return fail('cancelled', 'Validator setup was cancelled.');
      await host.directory(context.state, true);
      await host.directory(parent, true);
      await writeBinding(record, { cache });
      return { ok: true, validator_authorization: 'bound' };
    } catch { return fail('validator_dependency_unavailable', 'Use a verified external cache and the official Kujo runtime.'); }
  }
  if (operation === 'validator-revoke') {
    try {
      await host.directory(context.state, false);
      await host.directory(parent, false);
      await unlink(record);
    } catch (error) {
      if (error.code !== 'ENOENT') return fail('state_unavailable', 'Validator authorization could not be removed.');
    }
    return { ok: true, validator_authorization: 'revoked' };
  }
  const productCall = operation === "kujo_execute";
  const selected = (productCall ? productOperations : bindings).get(input.id);
  if (!selected) return fail('invalid_input', 'Select an exact supported validator ID.');
  let cache;
  try {
    cache = await validatorCache(context, host.directory);
  } catch { return fail('approval_required', 'Bind the pinned validators in the operator terminal.'); }
  const [product, entry, mode] = selected;
  try {
    const source = await pinnedSource(cache, product, host.signal);
    const runtime = await host.verifiedRuntime(host.runtime);
    if (!runtime || runtime !== host.runtimeIdentity(await lstat(host.runtime, { bigint: true }))) {
      return fail('validator_dependency_unavailable', 'The pinned Kujo runtime could not be verified.');
    }
    if (productCall) {
      const ability = entry === 'mcp_profile.kujo' ? await pinnedSource(cache, 'ability', host.signal) : null;
      return await host.productWorker(entry, source, typeof mode === 'function' ? mode(input) : mode, input.id, ability);
    }
    return await host.worker(entry, source, { document: input.document, action: input.action ?? null, mode });
  } catch { return fail('validator_dependency_unavailable', 'The pinned validator sources or runtime are unavailable.'); }
}
