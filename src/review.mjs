// Canonical local repository review with pinned product sources.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { readBinding, writeBinding } from './operator-binding.mjs';
import { verifySourceTree } from './source-integrity.mjs';

import lock from '../catalog/review-dependencies.json' with { type: 'json' };
const names = {
  'kujo.patchbrief.changes.summarize': 'patchbrief',
  'kujo.changebucket.changes.measure': 'changebucket',
  'kujo.shipcheck.repository.scan': 'shipcheck',
  'kujo.foreman.change.analyze': 'kujo-foreman'
};
export const foremanChangeId = 'kujo.foreman.change.analyze';
export const reviewIds = Object.keys(names);
const fail = (code, message) => ({ ok: false, code, message });
const safePath = '/usr/bin:/bin:/usr/sbin:/sbin';

async function checkout(root) {
  const [directory, git] = await Promise.all([lstat(root, { bigint: true }), lstat(join(root, '.git'), { bigint: true })]);
  if (!process.getuid || !directory.isDirectory() || !git.isDirectory() ||
      [directory, git].some(info => info.uid !== BigInt(process.getuid()) || (info.mode & 0o022n))) {
    throw Error('Standalone checkout required');
  }
  for (const path of ['.gitmodules', '.git/commondir', '.git/gitdir', '.git/worktrees', '.git/modules',
    '.git/objects/info/alternates', '.git/objects/info/http-alternates']) {
    try { await lstat(join(root, path)); throw Error('Unsupported Git layout'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const path of ['.git/objects', '.git/refs']) {
    if (!(await lstat(join(root, path))).isDirectory()) throw Error('Unsupported Git metadata');
  }
  const config = await lstat(join(root, '.git/config'));
  if (!config.isFile() || config.nlink !== 1 || config.size > 65536) throw Error('Unsafe Git config');
  return [directory.dev, directory.ino, git.dev, git.ino].join(':');
}

async function shipcheckLayout(root) {
  const readable = new Set(['README.md', 'readme.md', 'README', 'README.txt', 'README.rst',
    'kennel.toml', 'VERSION', 'package.json', 'Cargo.toml', 'Makefile']);
  let count = 0;
  for await (const entry of await opendir(root)) {
    if (++count > 4096 || !(entry.isFile() || entry.isDirectory())) return false;
    if (entry.isFile() && (readable.has(entry.name) || entry.name.endsWith('.kujo'))) {
      const stat = await lstat(join(root, entry.name));
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1048576) return false;
    }
  }
  for (const name of ['tests', 'test', 'spec', '__tests__', '.github', '.github/workflows', '.circleci', 'examples', 'demo', 'docs']) {
    const path = join(root, name);
    let info;
    try { info = await lstat(path); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error; }
    if (info.isSymbolicLink()) return false;
    if (!info.isDirectory()) continue;
    count = 0;
    for await (const entry of await opendir(path)) {
      if (++count > 4096 || !(entry.isFile() || entry.isDirectory())) return false;
    }
  }
  return true;
}

function state(context) {
  const root = join(context.state, 'reviews');
  return { root, binding: join(root, context.workspace_id + '.json'), evidence: join(root, context.workspace_id) };
}

async function pack(cache, ship, signal) {
  if (!isAbsolute(cache) || /[:\\\r\n]/.test(cache) || await realpath(cache) !== cache) throw Error('Invalid source cache');
  const revisions = {};
  const sources = {};
  for (const name of ['ability', 'patchbrief', 'changebucket', ...(ship ? ['shipcheck'] : [])]) {
    const pin = lock.sources[name];
    const root = join(cache, pin.sha256);
    if (await verifySourceTree(root, pin, signal) !== true) throw Error('Pinned source not found or modified');
    revisions[name === 'ability' ? name : name + '.kujo'] = pin.revision;
    sources[name] = root;
  }
  return { sources, revisions };
}

export function pinnedRuntimeIdentity(info) {
  return [info.dev, info.ino, info.uid, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':');
}

export async function verifiedRuntime(path) {
  const target = (process.platform === 'darwin' ? 'macos' : process.platform) + '-' + process.arch;
  const pin = lock.runtimes[target];
  if (!pin) return null;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size !== BigInt(pin.binary_bytes) || (before.mode & 0o022n) ||
        !(before.mode & 0o111n) || ![0n, BigInt(process.getuid())].includes(before.uid)) return null;
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 256 * 1024, end: pin.binary_bytes - 1 })) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    return bytes === pin.binary_bytes && hash.digest('hex') === pin.binary_sha256 &&
      pinnedRuntimeIdentity(before) === pinnedRuntimeIdentity(await file.stat({ bigint: true })) ? pinnedRuntimeIdentity(before) : null;
  } finally { await file.close(); }
}

function within(root, path) {
  const rel = relative(root, path);
  return !rel || !(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel));
}

export async function review(operation, input, context, host) {
  const paths = state(context);
  if (operation === 'review-bind') {
    try {
      const cache = await realpath(input.cache);
      // Reviewed product source must live outside the repository under review.
      if (within(context.workspace, cache)) throw Error('Source cache overlaps checkout');
      const identity = await checkout(context.workspace);
      await pack(cache, input.ship, host.signal);
      if (!await verifiedRuntime(host.runtime)) return fail('review_runtime_unverified', 'Use the official pinned Kujo release binary.');
      for (const path of [context.state, paths.root, paths.evidence, join(paths.evidence, 'home'),
        join(paths.evidence, 'audit'), join(paths.evidence, 'canonical')]) await host.directory(path, true);
      if (identity !== await checkout(context.workspace)) throw Error('Checkout changed');
      await writeBinding(paths.binding, { schema: 1, cache, ship: input.ship, identity });
      return { ok: true, review_authorization: input.ship ? 'review_and_ship' : 'review' };
    } catch {
      return fail('review_setup_failed', 'Use an owned standalone Git checkout and the pinned sources in an external cache.');
    }
  }
  if (operation === 'review-revoke') {
    try {
      await host.directory(context.state, false);
      await host.directory(paths.root, false);
      await unlink(paths.binding);
    } catch (error) { if (error.code !== 'ENOENT') return fail('state_unavailable', 'Review authorization could not be removed.'); }
    return { ok: true, review_authorization: 'revoked' };
  }
  let binding;
  try {
    await host.directory(context.state, false);
    await host.directory(paths.root, false);
    binding = await readBinding(paths.binding);
    if (binding.schema !== 1 || typeof binding.ship !== 'boolean' || binding.identity !== await checkout(context.workspace)) {
      throw Error('Review authorization invalid');
    }
  } catch {
    return fail('approval_required', 'Bind the owned standalone checkout with review-bind.');
  }
  if (operation === 'review-status') return { ok: true, review_authorization: binding.ship ? 'review_and_ship' : 'review' };
  if (!reviewIds.includes(input.id)) return fail('invalid_input', 'Select an exact supported repository-review ID.');
  if (input.id === foremanChangeId &&
      ![input.base_ref, input.head_ref].every(value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value))) {
    return fail('invalid_input', 'Supply the full base and head Git commit IDs.');
  }
  if (names[input.id] === 'shipcheck') {
    if (!binding.ship) return fail('approval_required', 'Rebind with --ship to authorize ShipCheck.');
    if (!await shipcheckLayout(context.workspace)) return fail('checkout_layout_denied', 'The checkout contains unsupported ShipCheck scan paths.');
  }
  let source;
  try {
    if (input.id === foremanChangeId) {
      const pin = lock.sources['kujo-foreman'];
      const root = join(binding.cache, pin.sha256);
      if (!await verifySourceTree(root, pin, host.signal)) throw Error('Unverified Foreman source');
      source = { sources: { foreman: root }, revisions: { foreman: pin.revision } };
    } else {
      source = await pack(binding.cache, names[input.id] === 'shipcheck', host.signal);
    }
  } catch {
    return fail('review_dependency_unavailable', 'The pinned repository-review sources are unavailable or modified.');
  }
  const runtimeIdentity = await verifiedRuntime(host.runtime);
  if (!runtimeIdentity) return fail('review_runtime_unverified', 'Use the official pinned Kujo release binary.');
  for (const path of [paths.evidence, join(paths.evidence, 'home'), join(paths.evidence, 'audit'),
    join(paths.evidence, 'canonical'), join(context.state, 'receipts'), join(context.state, 'receipts', context.workspace_id)]) {
    await host.directory(path, false);
  }
  for (const [directory, limit] of [['canonical', 512], ['audit', 1024]]) {
    let count = 0;
    for await (const entry of await opendir(join(paths.evidence, directory))) {
      if (entry.name.endsWith('.json') && ++count >= limit) {
        return fail('evidence_capacity', 'Archive older canonical review evidence before running new reviews.');
      }
    }
  }
  const invocation = randomUUID();
  if (binding.identity !== await checkout(context.workspace) ||
      JSON.stringify(binding) !== JSON.stringify(await readBinding(paths.binding)) ||
      runtimeIdentity !== pinnedRuntimeIdentity(await lstat(host.runtime, { bigint: true }))) {
    return fail('authorization_changed', 'The repository or review binding changed before execution.');
  }
  return host.worker({
    id: input.id, invocation, evidence: paths.evidence, workspace: context.workspace, workspace_id: context.workspace_id,
    ...(input.id === foremanChangeId ? { base_ref: input.base_ref, head_ref: input.head_ref } : {}),
    state: context.state, pack: { ...source.sources, revisions: source.revisions,
      repository: context.workspace, kujo: host.runtime, git: '/usr/bin/git', path: safePath, home: join(paths.evidence, 'home') }
  }, source.sources.foreman ?? source.sources.ability, invocation);
}
