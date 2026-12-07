import { lstat, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { readBinding, writeBinding } from './operator-binding.mjs';

export const factoryIds = ['software-factory', 'webops-factory', 'publishing-house-factory', 'product-launch-factory', 'videoops-factory'];
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = (code, message) => ({ ok: false, code, message });

async function exportRoot(workspace, requested) {
  const path = resolve(workspace, requested);
  const name = relative(workspace, path);
  if (!name || isAbsolute(name) || name.split('/').some(part => part.startsWith('.')) || await realpath(path) !== path) {
    throw Error('Export must be a non-hidden directory inside the workspace with no symlink components');
  }
  const info = await lstat(path, { bigint: true });
  if (!process.getuid || !info.isDirectory() || info.uid !== BigInt(process.getuid()) || (info.mode & 0o022n)) {
    throw Error('Export directory must be owned by the operator');
  }
  return { path, identity: [info.dev, info.ino].join(':') };
}

export async function factory(operation, input, context, host) {
  if (!factoryIds.includes(input.factory_id)) return fail('invalid_input', 'Select a supported factory ID.');
  const parent = join(context.state, 'factory-exports');
  const record = join(parent, context.workspace_id + '.' + input.factory_id + '.json');
  if (operation === 'factory-bind') {
    if (!validDigest(input.manifest_sha256)) return fail('invalid_input', 'Supply a reviewed lowercase SHA-256 manifest digest.');
    let root;
    try {
      await host.directory(parent, true);
      root = await exportRoot(context.workspace, input.export);
    } catch { return fail('factory_export_denied', 'Use an owned non-hidden export directory inside this workspace.'); }
    const binding = { factory_id: input.factory_id, manifest_sha256: input.manifest_sha256, export_root: root.path, identity: root.identity };
    const result = await host.worker('factory-preflight', binding);
    if (result.ok) await writeBinding(record, binding);
    return result;
  }
  if (operation === 'factory-revoke') {
    try {
      await host.directory(context.state, false);
      await host.directory(parent, false);
      await unlink(record);
    } catch (error) { if (error.code !== 'ENOENT') return fail('state_unavailable', 'Factory authorization could not be removed.'); }
    return { ok: true };
  }
  let binding;
  try {
    await host.directory(context.state, false);
    await host.directory(parent, false);
    binding = await readBinding(record);
    const root = await exportRoot(context.workspace, binding.export_root);
    if (root.path !== binding.export_root || root.identity !== binding.identity ||
        input.factory_id !== binding.factory_id || !validDigest(binding.manifest_sha256)) {
      throw Error('Factory binding changed');
    }
  } catch { return fail('approval_required', 'Bind a reviewed factory export from the operator terminal.'); }
  return host.worker(operation, {
    factory_id: binding.factory_id, manifest_sha256: binding.manifest_sha256, export_root: binding.export_root
  });
}
