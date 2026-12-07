// Node owns Gemini's stdio framing, child supervision and OS workspace identity.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, realpath, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { factory, factoryIds } from './factory.mjs';
import { factoryControl } from './factory-control.mjs';
import { cms, cmsIds, readCmsDocument } from './cms.mjs';
import { ssg, ssgIds } from './ssg.mjs';
import { isolatedGrant, isolatedRun, isolatedIds } from './isolated.mjs';
import { dispatchWorkflow } from './dispatch.mjs';
import { ledgerInspectId, ledgerListId, productIds, productSummary, workcellEvidenceId } from './products.mjs';
import { validators, validatorIds } from './validators.mjs';
import { geminiObserver, lineReader } from './streams.mjs';
import { review, reviewIds, foremanChangeId, verifiedRuntime, pinnedRuntimeIdentity } from './review.mjs';

const extension = dirname(dirname(fileURLToPath(import.meta.url)));
const { version } = JSON.parse(await readFile(join(extension, 'gemini-extension.json'), 'utf8'));
const checkId = 'kujo.gemini.artifact.verify';
const requiredRuntime = '1.10.0';
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const sha = value => createHash('sha256').update(value).digest('hex');
const fail = (code, message) => ({ ok: false, code, message });
const fields = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const string = maxLength => ({ type: 'string', maxLength });
const enumString = (...values) => ({ type: 'string', enum: values });
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const diagnostics = { runtime: { type: 'string' }, workspace_id: string(64), authorization: { type: 'string' }, review_authorization: { type: 'string' }, guidance: string(200) };
const receiptId = fields({ id: { ...string(64), pattern: '^[0-9a-f]{64}$' } }, ['id']);
const workflowId = fields({ run_id: { ...string(36), pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' } }, ['run_id']);
const ledgerId = { ...string(250), pattern: '^(?!\\.{1,2}$)[a-zA-Z0-9._-]+$' };
const executionInput = fields({ id: enumString(checkId, ...reviewIds, ...productIds),
  base_ref: { ...string(40), pattern: '^[0-9a-f]{40}$' }, head_ref: { ...string(40), pattern: '^[0-9a-f]{40}$' },
  run_id: { ...string(35), pattern: '^wc-[0-9a-fA-F]{32}$' }, ledger_id: ledgerId, after: ledgerId }, ['id']);
const agentValidatorIds = ['kujo.agents.handoff.validate', 'kujo.agents.payload.validate'];
const boundCatalogIds = [...reviewIds, ...validatorIds, ...productIds, ...agentValidatorIds, ...cmsIds, ...ssgIds, ...isolatedIds];
const receipt = { invocation_id: string(64), receipt_id: string(64), receipt: { type: 'object' } };
const outputs = {
  kujo_discover: {
    matches: { type: 'array', items: fields({
      id: { type: 'string' }, kind: { type: 'string' }, title: { type: 'string' }, mode: { type: 'string' }
    }, ['id', 'kind', 'title', 'mode']) },
    total: { type: 'integer' }, next_offset: { type: ['integer', 'null'] }
  },
  kujo_validate: { validation: { type: 'object' } },
  kujo_inspect: { mode: { type: 'string' }, capability: { type: 'object' } },
  kujo_cms: { result: { type: 'object' }, cms_receipt: { type: 'object' } },
  kujo_ssg: { result: { type: 'object' }, canonical_receipt_id: string(100), source_revision: string(64) },
  kujo_isolated: { ability_id: string(180), plan_sha256: string(64), source_commit: string(40),
    workcell: { type: 'object' }, artifacts: { type: 'array', items: { type: 'object' } },
    evidence_directory: string(1024), verified_manifest_sha256: string(64),
    dispatch: fields({ run_id: string(128), status: string(64) }, ['run_id', 'status']) },
  kujo_execute: receipt,
  kujo_status: diagnostics,
  kujo_receipts: receipt,
  kujo_replay: receipt,
  kujo_factory_verify: receipt,
  kujo_factory_control: { result: { type: 'object' }, source_revision: string(40) },
  kujo_delegate: receipt,
  kujo_model_replay: { ...receipt, replay_mode: string(40), live_inference: { type: 'boolean' } },
  kujo_workflow_status: { evidence: { type: 'object' }, sha256: string(64), completion_confirmed: { type: 'boolean' } },
  kujo_doctor: diagnostics
};
const tools = [
  ['kujo_discover', 'Search the Kujo reference inventory by query, kind or profile.', fields({
    query: string(100), kind: enumString('ability', 'agent', 'factory', 'integration', 'pack', 'team', 'workflow'),
    profile: enumString('essentials', 'review', 'build', 'ship', 'full', 'custom'),
    limit: integer(1, 30), offset: integer(0, 1000)
  })],
  ['kujo_inspect', 'Inspect an exact Kujo capability ID and its available contract.', fields({ id: string(180) }, ['id'])],
  ['kujo_cms', 'Read an operator-bound local Kujo CMS service. CMS write IDs require the terminal approval flow.',
    fields({ id: enumString(...cmsIds), document: string(12000) }, ['id', 'document'])],
  ['kujo_ssg', 'Inspect or validate SSG content and generated output. Artifacts require an operator terminal.',
    fields({ id: enumString(...ssgIds), document: string(12000) }, ['id', 'document'])],
  ['kujo_isolated', 'Run an exact single-use operator-approved Workcell plan.',
    fields({ id: enumString(...isolatedIds), plan_sha256: { ...string(64), pattern: '^[a-f0-9]{64}$' } }, ['id'])],
  ['kujo_execute', 'Run a bounded operator-authorized local check. Workcell uses run_id. RunLedger inspection uses ledger_id and listing accepts after. Takes no paths or commands.',
    executionInput],
  ['kujo_status', 'Show Kujo runtime and workspace binding status.', fields()],
  ['kujo_receipts', 'Read one local verification receipt by its SHA-256 ID.', receiptId],
  ['kujo_replay', 'Repeat a recorded artifact verification under its original operator binding. Does not invoke a model.', receiptId],
  ['kujo_factory_verify', 'Check an operator-bound local factory export against its reviewed manifest.',
    fields({ factory_id: enumString(...factoryIds) }, ['factory_id'])],
  ['kujo_factory_control', 'Read status, evidence or a textual artifact checksum for an operator-prepared Software Factory mission.',
    fields({ action: enumString('status', 'evidence', 'artifact_digest'), submission_id: string(36), run_id: string(108),
      artifact: string(512) }, ['action', 'submission_id'])],
  ['kujo_delegate', 'Run one approved proposal-only agent task on the local Ollama model.',
    fields({ plan_sha256: { ...string(64), pattern: '^[a-f0-9]{64}$' } }, ['plan_sha256'])],
  ['kujo_model_replay', 'Read a retained delegated response without invoking its provider.', receiptId],
  ['kujo_workflow_status', 'Inspect checksummed Dispatch evidence for an exact workspace run ID.', workflowId],
  ['kujo_validate', 'Run a canonical inline validator. For an agent payload specify the agent ID and action input or output.',
    fields({ id: enumString(...validatorIds, ...agentValidatorIds), document: string(4000), action: string(64),
      agent_id: string(180) }, ['id', 'document'])],
  ['kujo_doctor', 'Check the runtime version and display setup guidance.', fields()]
].map(([name, description, inputSchema]) => ({
  name, description, inputSchema,
  outputSchema: fields({ ok: { type: 'boolean' }, code: string(64), message: string(200), ...outputs[name] }, ['ok']),
  annotations: { readOnlyHint: !['kujo_execute', 'kujo_replay', 'kujo_factory_verify', 'kujo_isolated', 'kujo_delegate'].includes(name), destructiveHint: false, openWorldHint: ['kujo_cms', 'kujo_delegate'].includes(name) }
}));

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function valid(schema, input) {
  return object(input) && schema.required.every(key => Object.hasOwn(input, key)) &&
    Object.entries(input).every(([key, value]) => {
      if (!Object.hasOwn(schema.properties, key)) return false;
      const rule = schema.properties[key];
      if (rule.type === 'integer') return Number.isInteger(value) && value >= rule.minimum && value <= rule.maximum;
      return typeof value === 'string' && (rule.maxLength === undefined || value.length <= rule.maxLength) &&
        (!rule.enum || rule.enum.includes(value)) && (!rule.pattern || new RegExp(rule.pattern).test(value));
    });
}

function contained(root, path) {
  const child = relative(root, path);
  return child === '' || (child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child));
}

async function privateDirectory(path, create = true) {
  try { if (create) await mkdir(path, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() ||
      (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
    throw new Error('Private directory is unsafe');
  }
}

async function workspaceContext() {
  const home = await realpath(homedir());
  const workspace = await realpath(process.cwd());
  const info = await stat(workspace, { bigint: true });
  return {
    workspace,
    workspace_id: sha(JSON.stringify([workspace, String(info.dev), String(info.ino)])),
    state: join(home, '.kujo-gemini-cli')
  };
}

async function prepareState(context, write) {
  const sections = [context.state, join(context.state, 'bindings'), join(context.state, 'receipts'),
    join(context.state, 'receipts', context.workspace_id)];
  if (write) sections.push(join(context.state, 'observations'), join(context.state, 'observations', context.workspace_id));
  for (const path of sections) {
    if (write) {
      await privateDirectory(path);
    } else {
      const info = await lstat(path);
      if (!info.isDirectory() || info.isSymbolicLink() ||
          (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
        throw new Error('Private directory is unsafe');
      }
    }
  }
}

async function executable(name, workspace) {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    try {
      const path = await realpath(join(directory, process.platform === 'win32' && name === 'kujo' ? 'kujo.exe' : name));
      if (contained(workspace, path) && !contained(extension, path)) continue;
      if (!(await stat(path)).isFile()) continue;
      await access(path, constants.X_OK);
      return path;
    } catch {}
  }
  return null;
}

function child(file, args, options) {
  return new Promise(resolve => {
    if (options.signal?.aborted) return resolve({ code: null, reason: 'cancelled', stdout: '' });
    const process = spawn(file, args, {
      cwd: options.cwd, env: options.env ?? {}, detached: globalThis.process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true
    });
    const chunks = [];
    let size = 0;
    let reason = null;
    let escalation;
    const stop = why => {
      if (reason) return;
      reason = why;
      try {
        if (options.graceful && globalThis.process.platform !== 'win32') {
          process.kill('SIGTERM');
          escalation = setTimeout(() => {
            try { globalThis.process.kill(-process.pid, 'SIGKILL'); } catch {}
          }, 5000);
        } else if (globalThis.process.platform === 'win32') process.kill('SIGKILL');
        else globalThis.process.kill(-process.pid, 'SIGKILL');
      } catch {}
    };
    const abort = () => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), options.timeout);
    const finish = code => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener('abort', abort);
      resolve({ code, reason, stdout: reason ? '' : Buffer.concat(chunks).toString('utf8') });
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    process.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > options.limit) stop('output_limit');
      else if (options.onStdout) options.onStdout(chunk);
      else chunks.push(chunk);
    });
    process.stdin.on('error', () => {});
    process.on('error', () => { reason ??= 'spawn_failed'; });
    process.on('close', finish);
    process.stdin.end(options.stdin);
  });
}

async function runtime(context, signal) {
  const path = await executable('kujo', context.workspace);
  if (!path) return fail('runtime_missing', 'Install Kujo 1.10.0 from the official Kujolang release and put it on PATH.');
  const probe = await child(path, ['--version'], { cwd: extension, timeout: 3000, limit: 1024, signal });
  if (probe.reason === 'timeout' || probe.reason === 'cancelled') return fail(probe.reason, 'Kujo did not complete its version probe.');
  if (probe.code !== 0 || probe.stdout.trim() !== 'kujo ' + requiredRuntime) {
    return fail('runtime_incompatible', 'Kujo 1.10.0 is required. Check kujo --version in the terminal used to start Gemini CLI.');
  }
  return { ok: true, path };
}

const noAgent = { completion: 'not_observed', session_id: null, host_exit_code: null };
const delegationId = 'kujo.gemini.agent.delegate';

async function runDelegation(mode, input, context, signal) {
  const { delegate } = await import('./delegation.mjs');
  const runtimePath = mode === 'run' ? await executable('kujo', context.workspace) : null;
  if (mode === 'run' && (!runtimePath || !await verifiedRuntime(runtimePath))) {
    return fail('runtime_incompatible', 'Use the pinned Kujo runtime.');
  }
  return delegate(mode, input, context, { runtime: runtimePath, worker: child, extension, directory: privateDirectory,
    signal, validate: (agent_id, task) => invoke('kujo_validate', {
      id: 'kujo.agents.payload.validate', action: 'input', agent_id, document: JSON.stringify(task)
    }, context, signal), scan: document => invoke('kujo_validate', {
      id: 'kujo.redact.document.scan', document
    }, context, signal) });
}

async function runIsolated(mode, id, file, digest, context, signal) {
  const runtimePath = await executable('kujo', context.workspace);
  const docker = mode === 'isolated-run' ? await executable('docker', context.workspace) : null;
  if (mode === 'isolated-run' && (!runtimePath || !docker || !await verifiedRuntime(runtimePath))) {
    return fail('runtime_incompatible', 'Use a trusted Docker CLI and the pinned Kujo runtime.');
  }
  return isolatedRun(mode, id, file, digest, context, {
    directory: privateDirectory, worker: child, runtime: runtimePath, docker, extension, signal
  });
}

async function invoke(operation, input, context, signal, agent = noAgent, binding_digest = null) {
  if (operation === 'kujo_model_replay') return runDelegation('replay', input, context, signal);
  if (operation === 'kujo_delegate') {
    const { delegationPlan } = await import('./delegation.mjs');
    if ((await workspaceContext()).workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace changed.');
    if (signal.aborted) return fail('cancelled', 'The request was cancelled.');
    const grant = await isolatedGrant('consume', delegationId, null, input.plan_sha256, context, privateDirectory, delegationPlan);
    if (!grant.ok) return grant;
    return runDelegation('run', { file: grant.file, digest: input.plan_sha256 }, context, signal);
  }
  if (operation === 'kujo_factory_control') {
    return factoryControl(operation, input, context, { directory: privateDirectory, worker: child, extension, signal });
  }
  if (operation === 'kujo_isolated') {
    if ((await workspaceContext()).workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace changed.');
    if (signal.aborted) return fail('cancelled', 'The request was cancelled.');
    const approval = await isolatedGrant('consume', input.id, null, input.plan_sha256, context, privateDirectory);
    if (!approval.ok) return approval;
    return runIsolated('isolated-run', input.id, approval.file, input.plan_sha256, context, signal);
  }
  if (operation === 'kujo_cms') {
    let document;
    try { document = JSON.parse(input.document); }
    catch { return fail('invalid_input', 'Provide a JSON object for the CMS Ability input.'); }
    return cms(operation, { id: input.id, document }, context, privateDirectory, signal);
  }
  if (operation === 'kujo_ssg' || operation === 'ssg-export') {
    let document;
    try { document = JSON.parse(input.document); }
    catch { return fail('invalid_input', 'Provide a JSON object for the SSG Ability input.'); }
    const kujo = await executable('kujo', context.workspace);
    if (!kujo || !await verifiedRuntime(kujo)) return fail('runtime_incompatible', 'Use the pinned official Kujo runtime.');
    return ssg(input.id, document, operation === 'ssg-export', context, {
      directory: privateDirectory, worker: child, runtime: kujo, extension, signal
    });
  }
  if (operation === 'kujo_execute' && (input.id === workcellEvidenceId) !== Object.hasOwn(input, 'run_id')) {
    return fail('invalid_input', 'A run ID is required only for Workcell evidence verification.');
  }
  if (operation === 'kujo_execute' && (((input.id === ledgerInspectId) !== Object.hasOwn(input, 'ledger_id')) ||
      (input.id !== ledgerListId && Object.hasOwn(input, 'after')))) {
    return fail('invalid_input', 'Supply ledger_id only for RunLedger inspection and after only for RunLedger listing.');
  }
  if (operation === 'kujo_execute' && input.id !== foremanChangeId &&
      (Object.hasOwn(input, 'base_ref') || Object.hasOwn(input, 'head_ref'))) {
    return fail('invalid_input', 'Git revisions are accepted only for Foreman change analysis.');
  }
  const reviewRequest = ['review-bind', 'review-revoke'].includes(operation) ||
    (operation === 'kujo_execute' && reviewIds.includes(input.id));
  const dispatchRequest = ['workflow-plan', 'workflow-run'].includes(operation);
  const productRequest = operation === 'kujo_execute' && productIds.includes(input.id);
  const agentValidation = operation === 'kujo_validate' && agentValidatorIds.includes(input.id);
  if (!agentValidation && operation === 'kujo_validate' && Object.hasOwn(input, 'agent_id')) {
    return fail('invalid_input', 'An agent ID is accepted only with an agent schema.');
  }
  const validatorRequest = !agentValidation && (productRequest || ['validator-bind', 'validator-revoke', 'kujo_validate'].includes(operation));
  const launch = reviewRequest || dispatchRequest || validatorRequest ? { ok: true, path: await executable('kujo', context.workspace) } : await runtime(context, signal);
  if (!launch.ok) return launch;
  if ((reviewRequest || dispatchRequest || validatorRequest) && !['review-revoke', 'validator-revoke'].includes(operation) && !launch.path) {
    return fail('runtime_missing', 'Install the official pinned Kujo runtime.');
  }
  if (operation === 'kujo_doctor' || operation === 'kujo_status') {
    let authorization = 'unbound';
    try {
      await prepareState(context, false);
      const binding = await lstat(join(context.state, 'bindings', context.workspace_id + '.json'));
      if (binding.isFile()) authorization = 'present';
    } catch {}
    const reviewStatus = await review('review-status', {}, context, { directory: privateDirectory });
    return { ok: true, runtime: requiredRuntime, workspace_id: context.workspace_id,
      authorization, review_authorization: reviewStatus.review_authorization ?? 'unbound', guidance: 'Use terminal authorize to bind a reviewed artifact and expected SHA-256.' };
  }
  if (validatorRequest) {
    if ((await workspaceContext()).workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace changed.');
    if (operation === 'validator-bind') await prepareState(context, true);
    return validators(operation, input, context, {
      runtime: launch.path, verifiedRuntime, runtimeIdentity: pinnedRuntimeIdentity, directory: privateDirectory, signal,
      productWorker: async (entry, source, args, id, ability) => {
        await prepareState(context, false);
        const history = id === ledgerInspectId || id === ledgerListId;
        const adapter = history || Boolean(ability);
        const modules = ability ? [source.root, ability.root].join(delimiter) : source.root;
        const result = await child(launch.path, ['run', '--interpreter', '--isolated-imports', '--untrusted',
          '--allow-fs-read', ...(history ? [] : ['--allow-env-read', '--allow-clock']), ...(ability ? ['--allow-random'] : []),
          adapter ? join(extension, 'src', entry) : join(source.root, entry), ...args], {
          cwd: context.workspace,
          env: adapter ? { KUJO_MODULE_PATH: modules } : {},
          stdin: adapter ? JSON.stringify({ source: source.root, workspace: context.workspace, operation: id, input }) : undefined,
          timeout: 15000, limit: 524288, signal
        });
        if (result.reason || !Number.isInteger(result.code)) {
          return fail(result.reason ?? 'product_unconfirmed', 'The local Kujo product did not complete.');
        }
        let summary;
        try { summary = productSummary(id, JSON.parse(result.stdout)); } catch {}
        if (!summary) return fail('product_unconfirmed', 'The local Kujo product returned no recognizable report.');
        if (id === workcellEvidenceId) summary.subject_run_id = input.run_id;
        const request = { operation: 'retain_product', extension, ...context, input: {
          id, source_revision: source.revision, summary, tool_exit_code: result.code, output_sha256: sha(result.stdout)
        } };
        const stored = await child(launch.path, ['run', '--isolated-imports', '--untrusted', '--allow-fs-read',
          '--allow-fs-write', '--allow-random', join(extension, 'src/core.kujo')], {
          cwd: extension, timeout: 5000, limit: 32768, stdin: JSON.stringify(request), signal
        });
        try { if (stored.code === 0 && !stored.reason) return JSON.parse(stored.stdout); } catch {}
        return fail('evidence_unavailable', 'The local report receipt could not be retained.');
      },
      worker: async (entry, source, payload) => {
        const result = await child(launch.path, ['run', '--interpreter', '--isolated-imports', '--untrusted', '--allow-fs-read',
          join(extension, 'src', entry)], {
          cwd: extension, env: { KUJO_MODULE_PATH: source.root }, timeout: 10000, limit: 65536,
          stdin: JSON.stringify({ dependency: source.root, revision: source.revision, input: payload }), signal
        });
        try {
          if (result.code === 0 && !result.reason) {
            const prefix = 'KUJO_GEMINI_RESULT ';
            const frames = result.stdout.split('\n').filter(line => line.startsWith(prefix));
            if (frames.length === 1) {
              const validation = JSON.parse(frames[0].slice(prefix.length));
              return validation.ok ? { ok: true, validation } : validation;
            }
          }
        } catch {}
        return fail(result.reason ?? 'validator_unconfirmed', 'The validator did not return a complete result.');
      }
    });
  }
  if (dispatchRequest) {
    return dispatchWorkflow(operation, input, context, {
      signal,
      runtime: launch.path, verifiedRuntime, runtimeIdentity: pinnedRuntimeIdentity, directory: privateDirectory,
      worker: async (request, source, run) => {
        if ((await workspaceContext()).workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace changed.');
        const rights = run ? ['--allow-fs-write', '--allow-clock', '--allow-env-read', '--allow-random'] : [];
        const result = await child(launch.path, ['run', '--interpreter', '--isolated-imports', '--untrusted',
          '--allow-fs-read', ...rights, join(extension, 'src/dispatch.kujo')], {
          cwd: extension, env: { KUJO_MODULE_PATH: source, ...(run ? { DISPATCH_ALLOW_ANY_OUTPUT_ROOT: 'true' } : {}) },
          timeout: 60000, limit: 65536,
          stdin: JSON.stringify(request), signal
        });
        try {
          if (result.code === 0 && !result.reason) return { ...JSON.parse(result.stdout), run_id: request.run_id };
        } catch {}
        return { ...fail(result.reason ?? 'workflow_unconfirmed', 'Inspect retained Dispatch state before retrying.'), run_id: request.run_id };
      }
    });
  }
  if (reviewRequest) {
    const current = await workspaceContext();
    if (current.workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace binding changed.');
    if (operation === 'review-bind') await prepareState(context, true);
    return review(operation, input, context, {
      signal,
      runtime: launch.path,
      directory: privateDirectory,
      worker: async (request, source, invocation_id) => {
        const isForeman = request.id === foremanChangeId;
        const result = await child(launch.path, ['run', '--interpreter', '--isolated-imports', '--untrusted',
          '--allow-fs-read', ...(!isForeman ? ['--allow-fs-write'] : []), '--allow-clock', '--allow-env-read', '--allow-process-exec',
          join(extension, 'src', isForeman ? 'foreman-change.kujo' : 'review.kujo')], {
          cwd: extension, env: { KUJO_MODULE_PATH: source, LANG: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            HOME: request.pack.home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
          timeout: 38000, limit: 262144, stdin: JSON.stringify(request), signal
        });
        if (result.code === 0 && !result.reason) {
          try {
            const outcome = JSON.parse(result.stdout);
            if (!isForeman || !outcome.ok) return { ...outcome, invocation_id };
            const stored = await child(launch.path, ['run', '--isolated-imports', '--untrusted', '--allow-fs-read',
              '--allow-fs-write', '--allow-random', join(extension, 'src/core.kujo')], {
              cwd: extension, timeout: 5000, limit: 32768, signal,
              stdin: JSON.stringify({ operation: 'retain_product', extension, ...context, input: {
                id: request.id, source_revision: request.pack.revisions.foreman, summary: outcome,
                tool_exit_code: result.code, output_sha256: sha(result.stdout)
              } })
            });
            if (stored.code === 0 && !stored.reason) return { ...JSON.parse(stored.stdout), invocation_id };
          } catch {}
        }
        return { ...fail(result.reason ?? 'review_incomplete', 'Review or evidence publication could not be confirmed.'), invocation_id };
      }
    });
  }
  const factoryRequest = ['factory-bind', 'factory-revoke', 'kujo_factory_verify'].includes(operation);
  if (factoryRequest || ['authorize', 'revoke', 'preflight', 'kujo_execute', 'kujo_receipts', 'kujo_replay', 'observe_session'].includes(operation)) {
    const current = await workspaceContext();
    if (current.workspace_id !== context.workspace_id) return fail('workspace_changed', 'The workspace binding changed.');
    try {
      if (operation !== 'factory-revoke') await prepareState(context, ['authorize', 'factory-bind'].includes(operation));
    }
    catch {
      if (['kujo_execute', 'preflight', 'kujo_replay', 'kujo_factory_verify'].includes(operation)) return fail('approval_required', 'Authorize this workspace check from the operator terminal.');
      return fail('state_unavailable', 'Private Kujo workspace state is unavailable.');
    }
  }
  if (operation === 'revoke') {
    try { await unlink(join(context.state, 'bindings', context.workspace_id + '.json')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { ok: true, authorization: 'revoked' };
  }
  const worker = async (mode, payload) => {
    const rights = ['--allow-fs-read'];
    if (['kujo_execute', 'authorize', 'kujo_replay', 'kujo_factory_verify'].includes(mode)) {
      rights.push('--allow-fs-write', '--allow-clock', '--allow-random');
    }
    if (mode === 'observe_session') rights.push('--allow-fs-write');
    const request = { operation: agentValidation ? 'validate_agent_document' : mode, input: payload, extension, ...context,
      agent, binding_digest, ...(['kujo_discover', 'kujo_inspect'].includes(mode) ? { review_ids: boundCatalogIds } : {}) };
    const result = await child(launch.path, ['run', '--isolated-imports', '--untrusted', ...rights, join(extension, 'src/core.kujo')], {
      cwd: extension, timeout: factoryRequest ? 35000 : 8000, limit: 262144, stdin: JSON.stringify(request), signal
    });
    if (result.code === 0 && !result.reason) {
      try { return JSON.parse(result.stdout); } catch {}
    }
    return fail(result.reason ?? 'runtime_error', 'Kujo did not return a complete result.');
  };
  if (factoryRequest) return factory(operation, input, context, { worker, directory: privateDirectory });
  return worker(operation, input);
}

function exitCode(result) {
  if (result.code === 'workflow_failed') return 1;
  if (result.ok && result.workcell) {
    if (result.workcell.cancelled) return 130;
    if (result.workcell.timed_out) return 124;
    if (result.workcell.verification && result.workcell.ok) return 0;
    return ['workload-failed', 'verification-failed'].includes(result.workcell.stage) ? 1 : 2;
  }
  if (!result.ok) {
    if (result.evidence?.schema === 'kujo.gemini.dispatch/v1' && result.evidence.status === 'failed') return 1;
    if (result.code === 'workflow_plan_changed') return 3;
    if (['approval_required', 'authorization_invalid', 'authorization_changed', 'binding_unavailable', 'factory_preflight_blocked'].includes(result.code)) return 3;
    if (['invalid_input', 'invalid_operation'].includes(result.code)) return 64;
    if (result.code === 'timeout') return 124;
    if (result.code === 'cancelled') return 130;
    return 2;
  }
  if (result.result?.valid === false || result.result?.ready === false) return 1;
  if (result.receipt?.schema === 'kujo.gemini.delegated-model/v1') return 0;
  if (result.operation === 'factory-submit') return result.result.state === 'controller-exited-zero' ? 0 :
    result.result.state === 'controller-failed' ? 1 : result.result.interruptionReason === 'mission-timeout' ? 124 : 2;
  if (!result.receipt || result.operation === 'inspect') return 0;
  if (result.receipt.schema === 'kujo.gemini.product-receipt/v1') return result.receipt.summary.verification === 'failed' ? 1 : 0;
  if (['kujo.gemini.repository-review/v1', 'kujo.gemini.factory-evidence/v1'].includes(result.receipt.schema)) return 0;
  if (result.receipt.agent.completion === 'blocked') return 3;
  if (result.receipt.execution !== 'completed') return 2;
  if (result.receipt.verification !== 'passed') return 1;
  if (!['not_observed', 'reported'].includes(result.receipt.agent.completion)) return 2;
  return 0;
}

async function headless(prompt, context, signal, priorReceiptId = null) {
  // Check authorization before inference, without executing or creating a receipt.
  const admission = await invoke('preflight', {}, context, signal);
  if (!admission.ok) return admission;
  let session;
  if (priorReceiptId) {
    const prior = await invoke('kujo_receipts', { id: priorReceiptId }, context, signal);
    if (!prior.ok) return prior;
    if (prior.receipt.schema !== 'kujo.gemini.verification/v1' ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(prior.receipt.agent?.session_id ?? '')) {
      return fail('session_unavailable', 'Use a verification receipt with a recorded Gemini session UUID.');
    }
    if (prior.receipt.authorization_sha256 !== admission.authorization_sha256) {
      return fail('authorization_changed', 'Restoring headless verification requires the original artifact authorization.');
    }
    session = prior.receipt.agent.session_id;
  }
  const gemini = await executable('gemini', context.workspace);
  if (!gemini) return fail('host_missing', 'Install Gemini CLI and put gemini on PATH.');
  const outputLimit = 4194304;
  const observation = geminiObserver(outputLimit);
  const result = await child(gemini, ['--prompt=' + prompt, '--output-format', 'stream-json', '--approval-mode', 'default',
    ...(session ? ['--resume=' + session] : [])], {
    cwd: context.workspace, env: process.env, timeout: 300000, limit: outputLimit, onStdout: observation.push, signal
  });
  if (result.reason) return fail(result.reason, 'Gemini did not return a complete headless result.');
  const agent = observation.outcome(result.code);
  if (session) {
    if (agent.session_id !== session) return fail('session_unconfirmed', 'Gemini did not confirm the original workspace session.');
    agent.resumed_from_receipt_id = priorReceiptId;
  }
  return invoke('kujo_execute', { id: checkId }, context, signal, agent, admission.authorization_sha256);
}

function hookSettings(events) {
  const quote = string => "'" + string.replaceAll("'", "'\"'\"'") + "'";
  const command = quote(process.execPath) + ' ' + quote(join(extension, 'src/host.mjs')) + ' hook';
  return { hooks: Object.fromEntries(events.map(event => [event, [{ hooks: [
    { name: event === 'SessionStart' ? 'kujo-session-start' : 'kujo-session-end', type: 'command', command, timeout: 2000 }
  ] }]])) };
}

async function observeHook(context) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 8192) return;
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof input?.cwd !== 'string' || await realpath(input.cwd) !== context.workspace) return;
    const { session_id, hook_event_name, timestamp, source, reason } = input;
    await invoke('observe_session', { session_id, hook_event_name, timestamp, source, reason }, context);
  } catch {
    // Observation is best effort and cannot influence Gemini's flow.
  } finally {
    process.stdout.write('{}\n');
  }
}

function resultFrame(result) {
  return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result,
    isError: !result.ok || result.workcell?.ok === false };
}

async function mcp(context) {
  const active = new Map();
  const stop = () => {
    for (const controller of active.values()) controller.abort();
    process.stdin.destroy();
  };
  const send = payload => {
    if (process.stdout.writableLength > 524288) return stop();
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n');
  };
  let ready = false;
  function receive(bytes) {
    let req;
    try { req = JSON.parse(bytes.toString('utf8')); }
    catch { send({ id: null, error: { code: -32700, message: 'Invalid JSON' } }); return; }
    if (!object(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return;
    if (req.method === 'notifications/cancelled') { active.get(req.params?.requestId)?.abort(); return; }
    const { id } = req;
    if ((typeof id !== 'string' || id.length > 128) && !Number.isSafeInteger(id)) return;
    const reply = result => send({ id, result });
    if (req.method === 'initialize') {
      const requested = req.params?.protocolVersion;
      ready = true;
      reply({ protocolVersion: protocols.includes(requested) ? requested : protocols[0],
        capabilities: { tools: {} }, serverInfo: { name: 'kujo-gemini-cli', version } });
    } else if (req.method === 'ping') {
      reply({});
    } else if (ready && req.method === 'tools/list') {
      reply({ tools });
    } else if (ready && req.method === 'tools/call') {
      const tool = tools.find(candidate => candidate.name === req.params?.name);
      const args = req.params?.arguments === undefined ? {} : req.params.arguments;
      if (!tool || !valid(tool.inputSchema, args)) {
        reply(resultFrame(fail('invalid_input', 'Use the tool schema and supported arguments.')));
        return;
      }
      if (active.size >= 2 || active.has(id)) {
        reply(resultFrame(fail('busy', 'Too many pending requests or duplicate request ID.')));
        return;
      }
      const controller = new AbortController();
      active.set(id, controller);
      invoke(tool.name, args, context, controller.signal)
        .then(result => { if (!controller.signal.aborted) reply(resultFrame(result)); })
        .catch(() => { if (!controller.signal.aborted) reply(resultFrame(fail('runtime_error', 'Local operation failed.'))); })
        .finally(() => active.delete(id));
    } else {
      send({ id, error: { code: -32601, message: 'Method unavailable' } });
    }
  }
  process.stdout.on('error', stop);
  const frames = lineReader(frame => { if (frame.length) receive(frame); }, 16384);
  try {
    for await (const chunk of process.stdin) frames.push(chunk);
  } finally {
    stop();
  }
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  const context = await workspaceContext();
  if (mode === 'mcp') return mcp(context);
  if (mode === 'hook') return observeHook(context);
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  let result;
  if (mode === 'authorize' && args.length === 2) {
    result = await invoke('authorize', { artifact: args[0], expected_sha256: args[1] }, context, controller.signal);
  } else if (mode === 'inspect' && args.length === 1) {
    result = { ...await invoke('kujo_receipts', { id: args[0] }, context, controller.signal), operation: 'inspect' };
  } else if (mode === 'doctor' && args.length === 0) {
    result = await invoke('kujo_doctor', {}, context, controller.signal);
  } else if (mode === 'revoke' && args.length === 0) {
    result = await invoke('revoke', {}, context, controller.signal);
  } else if (mode === 'cms-bind' && args.length === 1 && /^[0-9]{1,5}$/.test(args[0])) {
    let token;
    try { token = await readCmsDocument(); } catch {}
    result = await cms(mode, { port: Number(args[0]), token }, context, privateDirectory, controller.signal);
  } else if (mode === 'cms-revoke' && args.length === 0) {
    result = await cms(mode, {}, context, privateDirectory, controller.signal);
  } else if (['cms-read', 'cms-request', 'cms-apply'].includes(mode) && args.length === 1 && cmsIds.includes(args[0])) {
    let document;
    try { document = await readCmsDocument(); } catch {}
    result = await cms(mode, { id: args[0], document }, context, privateDirectory, controller.signal);
  } else if (mode === 'ssg-export' && args.length === 2) {
    result = await invoke(mode, { id: 'kujo.ssg.artifact.export', document: JSON.stringify({
      output: args[0], artifact: args[1]
    }) }, context, controller.signal);
  } else if ((mode === 'isolated-plan' && args.length === 2) || (mode === 'isolated-run' && args.length === 3)) {
    result = await runIsolated(mode, args[0], args[1], args[2], context, controller.signal);
  } else if (mode === 'isolated-authorize' && args.length === 3) {
    result = await isolatedGrant(mode, args[0], args[1], args[2], context, privateDirectory);
  } else if (mode === 'agent-export' && args.length === 1) {
    const { exportAgents } = await import('./agent-export.mjs');
    result = await exportAgents(args[0], context, privateDirectory, controller.signal);
  } else if ((mode === 'delegate-plan' && args.length === 1) || (mode === 'delegate-run' && args.length === 2)) {
    result = await runDelegation(mode === 'delegate-plan' ? 'plan' : 'run',
      { file: args[0], digest: args[1] }, context, controller.signal);
  } else if (mode === 'delegate-authorize' && args.length === 2) {
    const { delegationPlan } = await import('./delegation.mjs');
    result = await isolatedGrant('isolated-authorize', delegationId, args[0], args[1], context, privateDirectory, delegationPlan);
  } else if (mode === 'model-replay' && args.length === 1) {
    result = await runDelegation('replay', { id: args[0] }, context, controller.signal);
  } else if (mode === 'validator-bind' && args.length === 1 && isAbsolute(args[0])) {
    result = await invoke(mode, { cache: args[0] }, context, controller.signal);
  } else if (mode === 'validator-revoke' && args.length === 0) {
    result = await invoke(mode, {}, context, controller.signal);
  } else if (mode === 'review-bind' && isAbsolute(args[0] ?? '') &&
      (args.length === 1 || (args.length === 2 && args[1] === '--ship'))) {
    result = await invoke('review-bind', { cache: args[0], ship: args.length === 2 }, context, controller.signal);
  } else if (mode === 'review-revoke' && args.length === 0) {
    result = await invoke('review-revoke', {}, context, controller.signal);
  } else if (mode === 'review' && args.length === 1 && [...reviewIds, ...productIds].includes(args[0])) {
    result = await invoke('kujo_execute', { id: args[0] }, context, controller.signal);
  } else if (mode === 'foreman-change' && args.length === 2) {
    result = await invoke('kujo_execute', { id: foremanChangeId, base_ref: args[0], head_ref: args[1] }, context, controller.signal);
  } else if (mode === 'workcell-verify' && args.length === 1 && valid(executionInput, { id: workcellEvidenceId, run_id: args[0] })) {
    result = await invoke('kujo_execute', { id: workcellEvidenceId, run_id: args[0] }, context, controller.signal);
  } else if (mode === 'runledger-list' && args.length <= 1 &&
      (!args.length || valid(executionInput, { id: ledgerListId, after: args[0] }))) {
    result = await invoke('kujo_execute', { id: ledgerListId, ...(args.length ? { after: args[0] } : {}) }, context, controller.signal);
  } else if (mode === 'runledger-inspect' && args.length === 1 &&
      valid(executionInput, { id: ledgerInspectId, ledger_id: args[0] })) {
    result = await invoke('kujo_execute', { id: ledgerInspectId, ledger_id: args[0] }, context, controller.signal);
  } else if (mode === 'factory-bind' && args.length === 3) {
    result = await invoke('factory-bind', { factory_id: args[0], export: args[1], manifest_sha256: args[2] }, context, controller.signal);
  } else if (mode === 'factory-revoke' && args.length === 1) {
    result = await invoke('factory-revoke', { factory_id: args[0] }, context, controller.signal);
  } else if (mode === 'factory-status' && args.length === 1) {
    result = await invoke('kujo_factory_control', { action: 'status', submission_id: args[0] }, context, controller.signal);
  } else if (mode === 'factory-artifact-digest' && args.length === 3) {
    result = await invoke('kujo_factory_control', {
      action: 'artifact_digest', submission_id: args[0], run_id: args[1], artifact: args[2]
    }, context, controller.signal);
  } else if ((mode === 'factory-control-bind' && args.length === 2) ||
      (mode === 'factory-control-revoke' && args.length === 0) ||
      (mode === 'factory-prepare' && args.length === 1) || (mode === 'factory-submit' && args.length === 2)) {
    const input = mode === 'factory-control-bind' ? { root: args[0], grant: args[1] } :
      mode === 'factory-submit' ? { action: 'submit', submission_id: args[0], mission_sha256: args[1] } :
        { action: 'prepare', mission_file: args[0] };
    result = await factoryControl(mode, input, context, {
      directory: privateDirectory, worker: child, extension, signal: controller.signal
    });
    if (mode === 'factory-submit') result.operation = mode;
  } else if (mode === 'factory-verify' && args.length === 1) {
    result = await invoke('kujo_factory_verify', { factory_id: args[0] }, context, controller.signal);
  } else if (mode === 'workflow-plan' && args.length === 2 && isAbsolute(args[0])) {
    result = await invoke(mode, { cache: args[0], plan: args[1] }, context, controller.signal);
  } else if (mode === 'workflow-run' && args.length === 3 && isAbsolute(args[0]) && /^[a-f0-9]{64}$/.test(args[2])) {
    result = await invoke(mode, { cache: args[0], plan: args[1], digest: args[2] }, context, controller.signal);
  } else if (mode === 'workflow-status' && args.length === 1 && valid(workflowId, { run_id: args[0] })) {
    result = await invoke('kujo_workflow_status', { run_id: args[0] }, context, controller.signal);
  } else if (mode === 'replay' && args.length === 1 && valid(receiptId, { id: args[0] })) {
    result = await invoke('kujo_replay', { id: args[0] }, context, controller.signal);
  } else if (mode === 'verify' && args.length === 0) {
    result = await invoke('kujo_execute', { id: checkId }, context, controller.signal);
  } else if (mode === 'headless' && args.length === 1 && args[0].length <= 16000 && args[0].trim()) {
    result = await headless(args[0], context, controller.signal);
  } else if (mode === 'headless-resume' && args.length === 2 && valid(receiptId, { id: args[0] }) &&
      args[1].length <= 16000 && args[1].trim()) {
    result = await headless(args[1], context, controller.signal, args[0]);
  } else if (mode === 'hooks-config' && process.platform !== 'win32' && args.length && new Set(args).size === args.length &&
      args.every(event => ['SessionStart', 'SessionEnd'].includes(event))) {
    result = hookSettings(args);
  } else {
    result = fail('invalid_input', 'Use doctor, authorize RELATIVE_ARTIFACT SHA256, revoke, verify, inspect RECEIPT_SHA256, headless PROMPT, replay RECEIPT_SHA256, hooks-config EVENT, review-bind/review/review-revoke, factory-bind/factory-verify/factory-revoke, workflow-plan/workflow-run/workflow-status, validator-bind/validator-revoke.');
  }
  if (controller.signal.aborted && !result.receipt) result = fail('cancelled', 'The operator cancelled execution.');
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.hooks ? 0 : exitCode(result);
}
main().catch(() => {
  if (process.argv[2] === 'hook') {
    process.stdout.write('{}\n');
    return;
  }
  if (process.argv[2] !== 'mcp') process.stdout.write(JSON.stringify(fail('runtime_error', 'Local integration failure.')) + '\n');
  process.exitCode = 2;
});
