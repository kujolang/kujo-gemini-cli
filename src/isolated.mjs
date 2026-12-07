import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, chmod, cp, lstat, mkdir, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { boundProductSource } from './validators.mjs';
import { readBinding } from './operator-binding.mjs';

const exec = promisify(execFile);
const safePath = '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const fail = (code, message) => ({ ok: false, code, message });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = /^[a-f0-9]{64}$/;
const oid = /^[a-f0-9]{40}$/;
const reserved = '.kujo-gemini-job';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
const plainPath = value => typeof value === 'string' && value.length <= 180 &&
  /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/.test(value);
const imageId = /^sha256:[a-f0-9]{64}$/;
const single = 'kujo.ssg.site.build';
const shards = 'kujo.ssg.site.build-shards';
const verification = 'kujo.foreman.verification.execute';
const repair = 'kujo.foreman.repair.apply-bounded';
const workcellRun = 'kujo.gemini.workcell.run';
const dispatchRun = 'kujo.dispatch.workflow.run';
const legacyDispatch = 'kujo.gemini.dispatch.isolated';
const isDispatch = id => id === dispatchRun || id === legacyDispatch;
export const isolatedIds = [single, shards, verification, repair, workcellRun, dispatchRun, legacyDispatch];

function validatePlan(id, plan) {
  if (!isolatedIds.includes(id) || !exactKeys(plan, ['source_commit', 'docker_context', 'image', 'input']) ||
      !oid.test(plan.source_commit) || typeof plan.docker_context !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,70}$/.test(plan.docker_context) ||
      typeof plan.image !== 'string' || !imageId.test(plan.image)) return false;
  const input = plan.input;
  if (isDispatch(id)) return exactKeys(input, ['workflow', 'topic']) &&
    plainPath(input.workflow) && input.workflow.endsWith('.json') &&
    typeof input.topic === 'string' && input.topic.length >= 1 && input.topic.length <= 200 &&
    !/^[\s-]|[\x00-\x1f\x7f]/.test(input.topic);
  if (id === workcellRun) return exactKeys(input, ['command', 'artifacts']) &&
    Array.isArray(input.command) && input.command.length >= 1 && input.command.length <= 32 &&
    input.command.every(arg => typeof arg === 'string' && arg.length <= 1500 && !arg.includes('\0')) &&
    Boolean(input.command[0]) && (input.artifacts === undefined ||
      (Array.isArray(input.artifacts) && input.artifacts.length <= 8 &&
        input.artifacts.every(path => plainPath(path) && /\.(json|txt|patch|tar)$/.test(path))));
  if (id === verification) return exactKeys(input, ['check_id', 'idempotency_key']) &&
    typeof input.check_id === 'string' && /^verify-[a-z-]{1,40}$/.test(input.check_id) &&
    validKey(input.idempotency_key);
  if (id === repair) return exactKeys(input, ['proposal', 'idempotency_key']) && validKey(input.idempotency_key) &&
    exactKeys(input.proposal, ['path', 'expected_digest', 'find', 'replace']) &&
    plainPath(input.proposal.path) && /\.(md|txt)$/.test(input.proposal.path) &&
    digest.test(input.proposal.expected_digest) && input.proposal.find === 'threee' && input.proposal.replace === 'three';
  if (!exactKeys(input, id === single ? ['output', 'site_url', 'minify', 'drafts'] : ['output', 'site_url', 'shards', 'concurrency']) ||
      !plainPath(input.output) || typeof input.site_url !== 'string' || input.site_url.length > 2048) return false;
  let url;
  try { url = new URL(input.site_url); } catch { return false; }
  if (url.username || url.password || !['https:', 'http:'].includes(url.protocol) ||
      (url.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) ||
      /[\s\\]/.test(input.site_url)) return false;
  return id === single ? ['minify', 'drafts'].every(key => input[key] === undefined || typeof input[key] === 'boolean') :
    Number.isInteger(input.shards) && input.shards >= 1 && input.shards <= 64 &&
      Number.isInteger(input.concurrency) && input.concurrency >= 1 && input.concurrency <= 32;
}

function validKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{16,128}$/.test(value);
}

export async function readIsolatedPlan(workspace, name) {
  if (!plainPath(name)) throw Error('Invalid plan path');
  const file = join(workspace, name);
  if (await realpath(file) !== file) throw Error('Symlink plan path');
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 12000) throw Error('Invalid plan file');
    const bytes = Buffer.alloc(stat.size + 1);
    const read = await fd.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== stat.size) throw Error('Plan changed');
    const exact = bytes.subarray(0, read.bytesRead);
    return { plan: JSON.parse(exact), digest: sha(exact) };
  } finally { await fd.close(); }
}

export async function isolatedGrant(mode, id, file, approvedDigest, context, directory, reviewPlan) {
  if (typeof approvedDigest !== 'string' || !digest.test(approvedDigest) || (!reviewPlan && !isolatedIds.includes(id))) {
    return fail('approval_required', 'Supply an exact operator-approved plan digest.');
  }
  const root = join(context.state, 'isolated-grants');
  const scope = join(root, context.workspace_id);
  const grant = join(scope, sha(id + '\0' + approvedDigest) + '.json');
  const grantDirectories = [context.state, root, scope];
  if (mode === 'isolated-authorize') {
    let current;
    try { current = await readIsolatedPlan(context.workspace, file); } catch {}
    if (!current || current.digest !== approvedDigest || !(reviewPlan ? reviewPlan(current.plan) : validatePlan(id, current.plan))) {
      return fail('approval_required', 'Review the current isolated plan and its SHA-256.');
    }
    try {
      for (const path of grantDirectories) await directory(path, true);
      await writeFile(grant, JSON.stringify({ id, file, digest: approvedDigest }), { flag: 'wx', mode: 0o600 });
      return { ok: true, ability_id: id, plan_sha256: approvedDigest, approval: 'single_use' };
    } catch { return fail('approval_required', 'The plan already has a grant or private grant storage is unavailable.'); }
  }
  try {
    for (const path of grantDirectories) await directory(path, false);
    const entry = await readBinding(grant);
    if (entry.id !== id || entry.digest !== approvedDigest || !plainPath(entry.file)) throw Error('Invalid grant');
    await unlink(grant);
    return { ok: true, file: entry.file };
  } catch { return fail('approval_required', 'Create a single-use approval from the operator terminal.'); }
}

async function command(binary, args, options) {
  return exec(binary, args, { timeout: 15000, maxBuffer: 1048576, ...options });
}

async function stageRepository(workspace, source, staging, host) {
  const gitPath = '/usr/bin/git';
  const gitDir = join(workspace, '.git');
  if (!(await lstat(gitDir)).isDirectory() || await realpath(gitDir) !== gitDir) {
    throw Error('Use a standalone Git checkout');
  }
  const git = (args, options = {}) => command(gitPath, [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args
  ], { cwd: staging, env: host.gitEnv, ...options });
  const inspect = ['--git-dir=' + gitDir];
  const config = (await git([...inspect, 'config', '--local', '--no-includes', '--list', '--name-only'])).stdout;
  if (config.split('\n').some(key => /^(include|includeif|tar|extensions)\./i.test(key))) throw Error('Unsafe Git configuration');
  for (const suffix of ['objects/info/alternates', 'objects/info/http-alternates', 'commondir', 'shallow']) {
    try { await lstat(join(gitDir, suffix)); throw Error('Unsupported Git dependency'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if ((await git([...inspect, 'cat-file', '-t', source])).stdout.trim() !== 'commit') throw Error('Expected a commit');
  const tree = (await git([...inspect, 'ls-tree', '-r', '-l', '-z', source])).stdout.split('\0').filter(Boolean);
  let bytes = 0;
  if (tree.length > 10000) throw Error('Source exceeds file limit');
  for (const entry of tree) {
    const m = /^(100644|100755) blob [a-f0-9]{40} +([0-9]+)\t([^\x00-\x1f\x7f]+)$/.exec(entry);
    if (!m || m[3].split('/').some(segment => ['.git', reserved].includes(segment.toLowerCase()))) throw Error('Unsafe source entry');
    bytes += Number(m[2]);
    if (bytes > 67108864) throw Error('Source exceeds byte limit');
  }
  const archive = (await git([...inspect, 'archive', '--format=tar', source], { encoding: 'buffer', maxBuffer: 83886080 })).stdout;
  const unpacked = await host.worker('/usr/bin/tar', ['-xf', '-'], {
    cwd: staging, stdin: archive, timeout: 15000, limit: 65536, signal: host.signal
  });
  if (unpacked.code !== 0 || unpacked.reason) throw Error('Could not stage Git archive');
  return git;
}

function workload(id, input) {
  if (id === workcellRun) return [input.command, input.artifacts ?? []];
  if (isDispatch(id)) return [
    ['/bin/sh', reserved + '/dispatch.sh', input.workflow, input.topic], [reserved + '/dispatch.tar', reserved + '/dispatch-status.json']
  ];
  if (id === verification || id === repair) return [
    ['kujo', 'run', '--interpreter', reserved + '/foreman/entry.kujo'], []
  ];
  const flags = ['--output=' + input.output, '--site-url', input.site_url];
  if (input.minify) flags.push('--minify');
  if (input.drafts) flags.push('--drafts');
  return [[
    '/bin/bash', reserved + '/ssg.sh', id === shards ? 'shards' : 'single', input.output,
    ...(id === shards ? [String(input.shards), String(input.concurrency)] : []), ...flags
  ], [reserved + '/site.tar']];
}

export async function isolatedRun(mode, id, file, approvedDigest, context, host) {
  let input;
  try { input = await readIsolatedPlan(context.workspace, file); }
  catch { return fail('invalid_input', 'Use a bounded operator-owned plan inside this Git workspace.'); }
  const { plan, digest: planDigest } = input;
  if (!validatePlan(id, plan)) return fail('invalid_input', 'The isolated plan does not match the documented Ability contract.');
  if (mode === 'isolated-plan') return { ok: true, ability_id: id, plan_sha256: planDigest, network: 'none',
    source_commit: plan.source_commit, image: plan.image };
  if (planDigest !== approvedDigest) return fail('approval_required', 'Supply the SHA-256 of the reviewed isolated plan.');
  if (host.signal.aborted) return fail('cancelled', 'The operator cancelled the isolated request.');

  const [workcell, product] = await Promise.all([
    boundProductSource(context, host.directory, 'workcell', host.signal),
    id === workcellRun ? Promise.resolve(null) :
      boundProductSource(context, host.directory, isDispatch(id) ? 'dispatch' :
        id.startsWith('kujo.ssg.') ? 'ssg' : 'kujo-foreman', host.signal)
  ]);
  if (!workcell.ok) return workcell;
  if (product && !product.ok) return product;
  const root = join(context.state, 'isolated');
  const workspace = join(root, context.workspace_id);
  const key = plan.input.idempotency_key;
  const job = join(workspace, key ? sha(id + '\0' + key) : randomUUID());
  const staging = join(job, 'source');
  const temp = join(job, 'temp');
  const utility = join(staging, reserved);
  try {
    for (const path of [context.state, root, workspace]) await host.directory(path, true);
    await mkdir(job, { mode: 0o700 });
  } catch (error) {
    return fail(error.code === 'EEXIST' ? 'approval_required' : 'isolated_unconfirmed', 'This job key is already used or private job storage is unavailable.');
  }
  try {
    for (const path of [staging, temp]) await host.directory(path, true);
    const env = { PATH: safePath, HOME: dirname(context.state), TMPDIR: temp, DOCKER_CONTEXT: plan.docker_context };
    const docker = await command(host.docker, ['context', 'inspect', plan.docker_context, '--format', '{{.Endpoints.docker.Host}}'], { env, cwd: job });
    const endpoint = docker.stdout.trim();
    if (!endpoint.startsWith('unix://') || !isAbsolute(endpoint.slice(7)) || !(await lstat(endpoint.slice(7))).isSocket()) {
      throw Error('Local Docker socket required');
    }
    const gitEnv = { PATH: safePath, HOME: job, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' };
    const git = await stageRepository(context.workspace, plan.source_commit, staging, { ...host, gitEnv });
    await mkdir(utility, { mode: 0o755 });
    if (id.startsWith('kujo.foreman.')) {
      const directory = join(utility, 'foreman');
      await mkdir(directory, { mode: 0o755 });
      await cp(join(product.root, 'src'), join(directory, 'src'), { recursive: true, errorOnExist: true });
      await cp(join(host.extension, 'src/foreman-isolated.kujo'), join(directory, 'entry.kujo'));
      await writeFile(join(utility, 'input.json'), JSON.stringify({ operation: id, input: plan.input }), { flag: 'wx' });
      if (id === repair) {
        const target = join(staging, plan.input.proposal.path);
        const stat = await lstat(target);
        if (!stat.isFile() || stat.size > 131072 || sha(await readFile(target)) !== plan.input.proposal.expected_digest) {
          return fail('authorization_changed', 'The reviewed repair target did not match the selected commit.');
        }
      }
    } else if (isDispatch(id)) {
      const workflow = await lstat(join(staging, plan.input.workflow));
      if (!workflow.isFile() || workflow.size > 65536) throw Error('Expected a committed, bounded Dispatch workflow');
      const directory = join(utility, 'dispatch');
      await mkdir(directory, { mode: 0o755 });
      for (const name of ['dispatch.kujo', 'src', 'config', 'examples']) {
        await cp(join(product.root, name), join(directory, name), { recursive: true, errorOnExist: true });
      }
      await cp(join(host.extension, 'src/dispatch-isolated.sh'), join(utility, 'dispatch.sh'));
      await cp(join(host.extension, 'src/dispatch-status.kujo'), join(utility, 'dispatch-status.kujo'));
      await appendFile(join(staging, '.gitignore'), '\n/' + reserved + '/dispatch/outputs/\n/' + reserved + '/dispatch.tar\n/' + reserved + '/dispatch-status.json\n');
    } else if (id !== workcellRun) {
      try { await lstat(join(staging, plan.input.output)); throw Error('Output already exists in source'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await cp(join(product.root, 'build.kujo'), join(staging, 'build.kujo'));
      await cp(join(product.root, 'scripts/build-parallel.sh'), join(utility, 'build-parallel.sh'));
      await cp(join(host.extension, 'src/ssg-isolated.sh'), join(utility, 'ssg.sh'));
      await cp(join(host.extension, 'src/ssg-offline.sh'), join(utility, 'kujo-offline'));
      await chmod(join(utility, 'kujo-offline'), 0o755);
      // Generated files are attested by Workcell's artifact manifest. Keeping them
      // out of the Git patch avoids resetting its bounded binary-patch budget.
      await appendFile(join(staging, '.gitignore'), '\n/' + plan.input.output + '/\n/' + reserved + '/site.tar\n');
    }
    await git(['init', '-q']);
    await git(['add', '-f', '-A']);
    await git(['-c', 'user.name=Kujo Gemini', '-c', 'user.email=local@invalid', 'commit', '-qm', 'Stage approved input']);
    const [argv, artifacts] = workload(id, plan.input);
    const definition = {
      version: 1, name: 'gemini-ability', runtime: { backend: 'docker', image: plan.image, image_digest: plan.image, require_digest: true },
      workspace: { strategy: 'git-worktree', mount_path: '/workspace', run_as: 'host' },
      command: argv, environment: { allow: [], set: {} }, secrets: [],
      resources: { cpus: 2, memory: '512m', pids: 96, timeout_ms: 90000, max_output_bytes: 524288 },
      network: { mode: 'none' }, filesystem: { read_only_root: true, tmpfs: ['/tmp'] },
      artifacts: { export: artifacts, max_bytes: 33554432, max_files: 8, max_depth: 4,
        allowed_extensions: ['.tar', '.json', '.txt', '.patch'], secret_action: 'reject' },
      cleanup: { keep_failed: false }, trust_profile: 'contained-standard'
    };
    const definitionPath = join(job, 'definition.json');
    const cancelPath = join(job, 'cancel');
    await writeFile(definitionPath, JSON.stringify(definition), { flag: 'wx', mode: 0o600 });
    await writeFile(join(job, 'approval.json'), JSON.stringify({
      id, plan_sha256: planDigest, source_commit: plan.source_commit, product_revision: product?.revision ?? workcell.revision,
      workcell_revision: workcell.revision
    }), { flag: 'wx', mode: 0o600 });
    const cancel = () => { writeFile(cancelPath, '', { flag: 'wx', mode: 0o600 }).catch(() => {}); };
    host.signal.addEventListener('abort', cancel, { once: true });
    if (host.signal.aborted) cancel();
    let execution;
    try {
      execution = await host.worker(host.runtime, ['run', '--interpreter', join(workcell.root, 'main.kujo'), 'run',
        '--file', definitionPath, '--repo', staging, '--no-pull', '--cancel-file', cancelPath, '--summary'], {
        cwd: workcell.root, env: { PATH: safePath, HOME: env.HOME, TMPDIR: temp, DOCKER_HOST: endpoint },
        timeout: 150000, limit: 131072
      });
    } finally { host.signal.removeEventListener('abort', cancel); }
    if (execution.reason) return { ...fail(execution.reason, 'Inspect the retained Workcell job before retrying.'), evidence_directory: job };
    const summary = JSON.parse(execution.stdout);
    if (summary.schema_version !== 'workcell-run-summary/v1' || !/^wc-[a-fA-F0-9]{32}$/.test(summary.run_id)) throw Error('Invalid Workcell result');
    const runDir = join(staging, '.workcell', 'runs', summary.run_id);
    if (summary.output_dir !== runDir || relative(job, runDir).startsWith('..')) throw Error('Invalid receipt path');
    const checked = await host.worker(host.runtime, ['run', '--interpreter', '--isolated-imports', '--untrusted', '--allow-fs-read', '--allow-env-read',
      join(workcell.root, 'main.kujo'), 'verify', '--run', runDir, '--json'], { cwd: workcell.root, timeout: 15000, limit: 131072 });
    if (checked.code !== 0 || !JSON.parse(checked.stdout).ok) return { ...fail('evidence_unavailable', 'Workcell evidence failed integrity verification.'), evidence_directory: job };
    const manifest = await readFile(join(runDir, 'manifest.json'));
    const files = JSON.parse(manifest).files;
    const exported = artifacts.map(path => files.find(file => file.path === 'artifacts/' + path)).filter(Boolean);
    if (summary.ok && exported.length !== artifacts.length) {
      return { ...fail('evidence_unavailable', 'A declared artifact is absent from the verified Workcell manifest.'), evidence_directory: runDir };
    }
    let dispatch;
    if (isDispatch(id) && summary.ok) {
      dispatch = JSON.parse(await readFile(join(runDir, 'artifacts', reserved, 'dispatch-status.json'), 'utf8'));
      if (!/^run-[a-zA-Z0-9-]+$/.test(dispatch.run_id) || typeof dispatch.status !== 'string' || dispatch.status.length > 64) {
        throw Error('Invalid Dispatch state summary');
      }
    }
    const dispatchFailure = dispatch && dispatch.status !== 'completed'
      ? fail(['paused', 'needs_changes', 'blocked'].includes(dispatch.status) ? 'approval_required' : 'workflow_failed',
        'Inspect the retained Dispatch workflow state and trace.') : null;
    return { ...(dispatchFailure ?? { ok: true }), ability_id: id, plan_sha256: planDigest, source_commit: plan.source_commit, workcell: summary,
      artifacts: exported, evidence_directory: runDir, verified_manifest_sha256: sha(manifest), ...(dispatch ? { dispatch } : {}) };
  } catch {
    return { ...fail('isolated_unconfirmed', 'Use a compatible local Docker context, preloaded image, and a contained committed source tree.'), evidence_directory: job };
  }
}
