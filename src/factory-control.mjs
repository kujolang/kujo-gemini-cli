import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { readBinding, writeBinding } from './operator-binding.mjs';

const revision = '8c9d6bc2c4716893fdc91d6e14815cd9f7eba92d';
const fail = (code, message) => ({ ok: false, code, message });
const uid = () => process.getuid?.();
const authId = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validPath = path => typeof path === 'string' && path.length <= 512 &&
  /^[A-Za-z0-9][a-zA-Z0-9_.-]*(\/[a-zA-Z0-9][a-zA-Z0-9_.-]*)*$/.test(path);
const allowed = { prepare: 'factory_control_prepare', status: 'factory_control_status',
  evidence: 'factory_control_read_evidence', artifact_digest: 'factory_control_read_artifact', submit: 'factory_control_submit' };

async function localGrant(path) {
  if (!isAbsolute(path) || await realpath(path) !== path) throw Error('Canonical grant path required');
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.uid !== uid() || (info.mode & 0o777) !== 0o600 ||
      info.size > 65536) throw Error('Private grant required');
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function checkout(root, context, host) {
  const location = relative(context.workspace, root);
  if (!isAbsolute(root) || await realpath(root) !== root || (!isAbsolute(location) &&
      location !== '..' && !location.startsWith('../'))) throw Error('Use an external trusted checkout');
  const [directory, metadata] = await Promise.all([lstat(root), lstat(join(root, '.git'))]);
  if ([directory, metadata].some(info => !info.isDirectory() || info.uid !== uid() || (info.mode & 0o022))) {
    throw Error('Use an owned standalone product checkout');
  }
  const options = { cwd: root, env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' },
    timeout: 5000, limit: 32768, signal: host.signal };
  const git = argv => host.worker('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...argv], options);
  const config = await git(['config', '--local', '--no-includes', '--name-only', '--list']);
  if (config.code !== 0 || config.stdout.split('\n').some(key => /^(include|includeif|filter|extensions)\./.test(key))) {
    throw Error('Unsupported tracked source configuration');
  }
  const [head, workingTree] = await Promise.all([git(['rev-parse', 'HEAD']), git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'])]);
  if (head.code !== 0 || head.stdout.trim() !== revision || workingTree.code !== 0 || workingTree.stdout.trim()) {
    throw Error('Pinned tracked source required');
  }
}

export async function factoryControl(mode, args, context, host) {
  const parent = join(context.state, 'factory-control');
  const path = join(parent, context.workspace_id + '.json');
  if (mode === 'factory-control-bind') {
    try {
      await checkout(args.root, context, host);
      const grantDigest = await localGrant(args.grant);
      await host.directory(context.state, true);
      await host.directory(parent, true);
      await writeBinding(path, { root: args.root, grant: args.grant, grantDigest });
      return { ok: true, source_revision: revision, scope: 'prepare_and_inspect' };
    } catch { return fail('factory_binding_unavailable', 'Use the pinned clean Software Factory checkout and an owner-only native grant.'); }
  }
  if (mode === 'factory-control-revoke') {
    try {
      await host.directory(context.state, false);
      await host.directory(parent, false);
      await unlink(path);
    } catch (error) { if (error.code !== 'ENOENT') return fail('state_unavailable', 'The factory binding could not be revoked.'); }
    return { ok: true };
  }
  const submitting = mode === 'factory-submit' && args.action === 'submit';
  const artifactDigest = args.action === 'artifact_digest';
  const needsRun = artifactDigest || args.action === 'evidence';
  if (!Object.hasOwn(allowed, args.action) || (args.action === 'submit' && !submitting) ||
      (submitting && !/^[a-f0-9]{64}$/.test(args.mission_sha256)) ||
      (args.action === 'prepare' && !validPath(args.mission_file)) ||
      (args.action !== 'prepare' && !authId.test(args.submission_id)) ||
      (needsRun && (typeof args.run_id !== 'string' || !/^factory-[A-Za-z0-9_-]{1,100}$/.test(args.run_id))) ||
      (!needsRun && Object.hasOwn(args, 'run_id')) ||
      (artifactDigest ? !validPath(args.artifact) || !args.artifact.startsWith('artifacts/') : Object.hasOwn(args, 'artifact'))) {
    return fail('invalid_input', 'Use an exact Software Factory action and scoped identifiers.');
  }
  let setup;
  try {
    await host.directory(context.state, false);
    await host.directory(parent, false);
    setup = await readBinding(path);
    await checkout(setup.root, context, host);
    if (setup.grantDigest !== await localGrant(setup.grant)) throw Error('Grant changed');
  } catch { return fail('approval_required', 'Bind the pinned local Software Factory checkout and reviewed grant first.'); }

  const parameters = submitting ? { preparedId: args.submission_id, missionSha256: args.mission_sha256 } :
    args.action === 'prepare' ? { missionFile: args.mission_file } :
    { submissionId: args.submission_id, ...(needsRun ? { runId: args.run_id } : {}),
      ...(artifactDigest ? { artifact: args.artifact } : {}) };
  const result = await host.worker(process.execPath, [join(host.extension, 'src/factory-control-worker.mjs')], {
    cwd: setup.root, stdin: JSON.stringify({ ...setup, tool: allowed[args.action], parameters }),
    timeout: submitting ? 7215000 : 15000, limit: 196608, signal: host.signal,
    ...(submitting ? { env: process.env, graceful: true } : {})
  });
  try {
    if (result.code === 0 && !result.reason) {
      const answer = JSON.parse(result.stdout);
      if (!answer.ok) return fail(answer.code, answer.message);
      return { ok: true, source_revision: revision, result: answer.result };
    }
  } catch {}
  return fail(result.reason ?? 'factory_control_unconfirmed', 'The canonical factory control did not confirm this request.');
}
