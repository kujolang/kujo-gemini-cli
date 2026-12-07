import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureSourceTree, verifySourceTree } from '../src/source-integrity.mjs';
import { geminiObserver, lineReader } from '../src/streams.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const host = join(root, 'src/host.mjs');
const checkId = 'kujo.gemini.artifact.verify';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('source proof preserves byte-order hashes and rejects invalid entries and exhausted budgets', async t => {
  const source = await mkdtemp(join(tmpdir(), 'kujo-source-integrity-'));
  t.after(() => rm(source, { recursive: true, force: true }));
  await mkdir(join(source, 'sub'));
  const names = [...Array.from({ length: 15 }, (_, index) => 'sub/file-' + index), 'λ', 'z', 'empty'];
  const content = name => name === 'empty' ? '' : name.repeat(5);
  await Promise.all(names.map(name => writeFile(join(source, name), content(name))));
  const bytes = names.reduce((sum, name) => sum + Buffer.byteLength(content(name)), 0);
  const limits = { entries: 25, files: names.length, bytes };
  const expected = digest(names.map(name => Buffer.from(name)).sort(Buffer.compare)
    .map(name => name + '\0' + digest(content(name.toString())) + '\n').join(''));
  const measured = await measureSourceTree(source, limits);
  assert.deepEqual(measured, { tree_files: names.length, tree_bytes: bytes, tree_sha256: expected });
  assert.equal(await verifySourceTree(source, measured), true);
  assert.equal(await verifySourceTree(source, measured, AbortSignal.abort()), false);
  await assert.rejects(measureSourceTree(source, limits, AbortSignal.abort()), { name: 'AbortError' });
  for (const limit of [{ bytes: bytes - 1 }, { files: names.length - 1 }, { entries: 1 }]) {
    await assert.rejects(measureSourceTree(source, { ...limits, ...limit }));
  }
  await writeFile(join(source, 'z'), 'x'.repeat(content('z').length));
  assert.equal(await verifySourceTree(source, measured), false);
  await symlink(join(source, 'z'), join(source, 'link'));
  await assert.rejects(measureSourceTree(source, { ...limits, files: names.length + 1, bytes: bytes + 100 }));
});

test('fragmented protocol frames and headless observation keep their original boundaries', () => {
  const frames = [];
  const reader = lineReader(frame => frames.push(frame.toString()), 8);
  reader.push(Buffer.from('12'));
  reader.push(Buffer.from('34\n\n56\n7'));
  reader.finish();
  assert.deepEqual(frames, ['1234', '', '56', '7']);
  const over = lineReader(() => assert.fail('Oversized frame reached its consumer'), 8);
  over.push(Buffer.from('1234'));
  assert.throws(() => over.push(Buffer.from('56789\n')), /Frame exceeds limit/);

  const init = { type: 'init', session_id: 'fixture', model: 'fixture/model' };
  const finish = { type: 'result', status: 'success' };
  const error = { type: 'tool_result', status: 'error' };
  const blocked = { type: 'error', severity: 'warning', message: 'Agent execution blocked: approval' };
  const run = (events, code) => {
    const observer = geminiObserver(1024);
    const stream = Buffer.from(events.map(event => JSON.stringify(event)).join('\n'));
    for (const byte of stream) observer.push(Buffer.from([byte]));
    return observer.outcome(code);
  };
  assert.deepEqual(run([init, { type: 'message', content: 'é' }, finish], 0),
    { completion: 'reported', session_id: 'fixture', model: 'fixture/model', tool_error_count: 0, host_exit_code: 0 });
  assert.equal(run([init, finish, { type: 'message' }], 0).completion, 'unconfirmed');
  assert.equal(run([init, error, finish], 0).completion, 'tool_error');
  assert.equal(run([init, error, blocked, finish], 1).completion, 'blocked');
  const malformed = geminiObserver(1024);
  malformed.push(Buffer.from(JSON.stringify(init) + '\n\n' + JSON.stringify(finish)));
  assert.equal(malformed.outcome(0).session_id, null);
  const trimmed = geminiObserver(1024);
  trimmed.push(Buffer.from('\u00a0\n' + JSON.stringify(init) + '\n' + JSON.stringify(finish) + '\u00a0\n\t'));
  assert.equal(trimmed.outcome(0).completion, 'reported');
});

async function fixture(t, parent = tmpdir()) {
  const home = await mkdtemp(join(parent, 'kujo-gemini-test-'));
  const workspace = join(home, 'workspace');
  await mkdir(workspace);
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, workspace, env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, GEMINI_TELEMETRY_ENABLED: 'false' } };
}

function run(file, args, fixture, input) {
  return new Promise((resolve, reject) => {
    const cp = spawn(file, args, { cwd: fixture.workspace, env: fixture.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timeout = ['headless', 'headless-resume', 'delegate-run'].includes(args[1]) ? 320000 : args[1] === 'isolated-run' ? 165000 : 90000;
    const timer = setTimeout(() => cp.kill('SIGKILL'), timeout);
    cp.stdout.on('data', block => { out += block; });
    cp.stderr.on('data', block => { err += block; });
    cp.stdin.on('error', () => {});
    cp.on('error', reject);
    cp.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
    cp.stdin.end(input);
  });
}

async function command(f, ...args) {
  const result = await run(process.execPath, [host, ...args], f);
  return { ...result, json: JSON.parse(result.out) };
}

async function interactiveGemini(gemini, fixture) {
  const require = createRequire(await realpath(gemini));
  const terminal = require('@lydell/node-pty').spawn(gemini, [], {
    cwd: fixture.workspace, env: { ...fixture.env, TERM: 'xterm-256color' },
    cols: 120, rows: 45, name: 'xterm-256color'
  });
  return new Promise((resolve, reject) => {
    let output = '';
    let done = false;
    let send;
    let submit;
    const timer = setTimeout(() => finish(new Error('Interactive Gemini timed out: ' + output.slice(-1600))), 60000);
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(send);
      clearTimeout(submit);
      clearTimeout(timer);
      terminal.kill();
      if (error) reject(error);
      else resolve();
    }
    terminal.onData(chunk => {
      output = (output + chunk.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')).slice(-100000);
      if (!send && /Type your message|for shortcuts/.test(output)) {
        send = setTimeout(() => {
          terminal.write('/kujo:capabilities call-real-kujo-tool');
          submit = setTimeout(() => terminal.write('\r'), 400);
        }, 500);
      }
      if (output.includes('Fixture agent reports completion.')) finish();
    });
    terminal.onExit(() => {
      if (!done) finish(new Error('Interactive Gemini exited before the fixture response: ' + output.slice(-1600)));
    });
  });
}

function rpc(t, f) {
  const cp = spawn(process.execPath, [host, 'mcp'], { cwd: f.workspace, env: f.env, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: cp.stdout })[Symbol.asyncIterator]();
  t.after(() => cp.kill());
  let id = 0;
  return async (method, params) => {
    cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const frame = JSON.parse((await lines.next()).value);
    assert.equal(frame.id, id);
    return frame;
  };
}

test('catalog and native manifest contracts', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'gemini-extension.json')));
  assert.deepEqual(Object.keys(manifest.mcpServers), ['kujo']);
  assert.equal(manifest.mcpServers.kujo.trust, undefined);
  assert.equal((await readdir(join(root, 'commands/kujo'))).length, 17);
  assert.equal((await readdir(join(root, 'skills'))).length, 6);
  const catalog = JSON.parse(await readFile(join(root, 'catalog/references.json')));
  const provenance = JSON.parse(await readFile(join(root, 'catalog/catalog-sources.json')));
  const abilities = JSON.parse(await readFile(join(root, 'catalog/abilities.json'))).abilities;
  const agents = JSON.parse(await readFile(join(root, 'catalog/agents.json'))).agents;
  assert.equal(new Set(catalog.map(e => e.id)).size, catalog.length);
  const allIds = [...catalog, ...abilities].map(e => e.id);
  assert.equal(new Set(allIds).size, allIds.length);
  assert.deepEqual(abilities.filter(row => !row.native).map(row => row.id), []);
  assert.ok(provenance.every(row => !/grok|cursor|kujo-cmd|kujo-opencode|kujo-pi|kujo-hermes|kujo-openclaw/.test(row.repository) && /^[a-f0-9]{64}$/.test(row.sha256)));
  assert.ok(abilities.some(row => row.id === 'kujo.cms.site.inspect' && row.contract_available_from === 'product_service'));
  const native = JSON.parse(await readFile(join(root, 'catalog/native-operations.json')));
  for (const operation of native) {
    assert.equal(abilities.find(row => row.id === operation.id)?.native.product.repository, operation.product.repository);
  }
  assert.ok(abilities.every(row => !/kujo\.(hermes|opencode|cursor)\./.test(row.id)));
  const dependencies = JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json')));
  assert.equal(dependencies.gateway_connector, undefined);
  assert.ok(abilities.some(row => row.id === 'kujo.mcp.repository.profile' && row.variants[0].sources[0].repository === 'mcp'));
  assert.deepEqual(catalog.filter(e => e.kind === 'agent').map(e => e.id).sort(), agents.map(e => e.id).sort());
  const contracts = JSON.parse(await readFile(join(root, 'catalog/agent-contracts.json')));
  assert.deepEqual(Object.keys(contracts).sort(), agents.map(e => e.id).sort());
  assert.deepEqual(catalog.filter(e => e.kind === 'team').flatMap(team => team.members).sort(), Object.keys(contracts).sort());
});

test('MCP handshake, discovery, exact inspect and input rejection', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const request = rpc(t, f);
  assert.equal((await request('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  const declared = (await request('tools/list')).result.tools;
  assert.equal(declared.length, 16);
  assert.ok(declared.every(tool => tool.outputSchema.required.includes('ok')));
  assert.deepEqual(declared.find(tool => tool.name === 'kujo_isolated').outputSchema.properties.dispatch.required, ['run_id', 'status']);
  const call = async (name, args) => (await request('tools/call', { name, arguments: args })).result.structuredContent;
  const factories = await call('kujo_discover', { kind: 'factory', limit: 2 });
  assert.equal(factories.total, 5);
  assert.equal(factories.next_offset, 2);
  assert.equal((await call('kujo_discover', { kind: 'factory', offset: 5 })).matches.length, 0);
  assert.equal((await call('kujo_inspect', { id: 'kujo.shipcheck.repository.scan' })).capability.version, '1.0.0');
  const commander = (await call('kujo_inspect', { id: 'chain.general-commander' })).capability.contract;
  assert.equal(commander.manifest.permissions.maximum, 'PROPOSE');
  assert.equal(commander.output_schema.type, 'object');
  assert.ok((await call('kujo_inspect', { id: 'team.chain-of-command' })).capability.members.includes(commander.manifest.id));
  const workflow = await call('kujo_inspect', { id: 'workflow.owned-agent-project' });
  assert.equal(workflow.mode, 'reference');
  assert.ok(workflow.capability.contract.approval_boundaries.length);
  const handoff = { schema: 'kujo.handoff/v1', assignment: 'review', current_owner: 'operator',
    next_owner: 'chain.general-commander', goal: 'review the fixture', scope: 'fixture',
    evidence: [], decisions: [], unresolved_questions: [], allowed_next_actions: [], stop_condition: 'review complete' };
  const handoffCheck = async body => call('kujo_validate', {
    id: 'kujo.agents.handoff.validate', document: JSON.stringify(body)
  });
  assert.equal((await handoffCheck(handoff)).validation?.valid, true);
  assert.equal((await handoffCheck({ ...handoff, schema: 'fake' })).validation?.valid, false);
  const agentPayload = await call('kujo_validate', { id: 'kujo.agents.payload.validate',
    agent_id: commander.manifest.id, action: 'input', document: JSON.stringify({
      [Object.keys(commander.input_schema.properties)[0]]: 42
    }) });
  assert.equal(agentPayload.validation?.valid, false, JSON.stringify(agentPayload));
  assert.equal((await call('kujo_execute', { id: checkId, artifact: '/etc/passwd' })).code, 'invalid_input');
  assert.equal((await call('kujo_execute', { id: checkId })).code, 'approval_required');
  assert.equal((await call('kujo_inspect', null)).code, 'invalid_input');
  assert.equal((await call('kujo_inspect', { id: '__proto__' })).code, 'capability_unknown');
  assert.equal((await call('kujo_cms', { id: 'kujo.cms.site.inspect', document: '{}' })).code, 'approval_required');
  assert.equal((await call('kujo_cms', { id: 'kujo.cms.seo.update-entry', document: '{}' })).code, 'approval_required');
  assert.equal((await call('kujo_isolated', { id: 'kujo.ssg.site.build' })).code, 'approval_required');
  assert.equal((await call('kujo_delegate', { plan_sha256: '0'.repeat(64) })).code, 'approval_required');
});

test('headless gate blocks before any model process without authorization', async t => {
  const f = await fixture(t);
  const result = await command(f, 'headless', 'Claim completion.');
  assert.equal(result.code, 3);
  assert.equal(result.json.code, 'approval_required');
});

test('checksummed pass and failure receipts remain distinct and survive concurrent calls', async t => {
  const f = await fixture(t);
  const artifact = join(f.workspace, 'result.txt');
  await writeFile(artifact, 'expected');
  assert.equal((await command(f, 'authorize', 'result.txt', digest('expected'))).code, 0);
  const [first, second] = await Promise.all([command(f, 'verify'), command(f, 'verify')]);
  assert.equal(first.code, 0);
  assert.equal(second.code, 0);
  assert.notEqual(first.json.receipt_id, second.json.receipt_id);
  await writeFile(artifact, 'incorrect');
  const failure = await command(f, 'verify');
  const id = failure.json.receipt_id;
  assert.equal(failure.code, 1);
  assert.equal(failure.json.receipt.verification, 'failed');
  assert.equal(failure.json.receipt.release_readiness, 'not_assessed');
  assert.equal((await command(f, 'inspect', id)).code, 0);
  const path = join(f.home, '.kujo-gemini-cli', 'receipts', failure.json.receipt.workspace_id, id + '.json');
  assert.equal(digest(await readFile(path)), id);
  await writeFile(path, '{}');
  assert.equal((await command(f, 'inspect', id)).json.code, 'evidence_integrity');
});

test('traversal, symlink and cross-workspace receipts fail closed', async t => {
  const f = await fixture(t);
  const outside = join(f.home, 'secret.txt');
  await writeFile(outside, 'secret-marker');
  assert.equal((await command(f, 'authorize', '../secret.txt', digest('secret-marker'))).code, 64);
  assert.equal((await command(f, 'authorize', '.env', digest('secret-marker'))).code, 64);
  await symlink(outside, join(f.workspace, 'link.txt'));
  assert.equal((await command(f, 'authorize', 'link.txt', digest('secret-marker'))).code, 0);
  const blocked = await command(f, 'verify');
  assert.equal(blocked.code, 2);
  assert.equal(blocked.json.receipt.observed_sha256, null);
  assert.equal(blocked.json.receipt.verification, 'not_run');
  const other = join(f.home, 'somewhere-else');
  await mkdir(other);
  assert.equal((await command({ ...f, workspace: other }, 'inspect', blocked.json.receipt_id)).code, 2);
});

test('a workspace executable cannot shadow the trusted PATH runtime', async t => {
  const f = await fixture(t);
  const imposter = join(f.workspace, 'kujo');
  await writeFile(imposter, '#!/bin/sh\nprintf secret-marker', { mode: 0o700 });
  const result = await command({ ...f, env: { ...f.env, PATH: f.workspace } }, 'doctor');
  assert.equal(result.code, 2);
  assert.equal(result.json.code, 'runtime_missing');
  assert.doesNotMatch(result.out, /secret-marker/);
});

test('revocation preserves receipts and disables future verification', async t => {
  const f = await fixture(t);
  await writeFile(join(f.workspace, 'result.bin'), Buffer.from([255, 0, 128]));
  assert.equal((await command(f, 'authorize', 'result.bin', digest(Buffer.from([255, 0, 128])))).code, 0);
  const pass = await command(f, 'verify');
  assert.equal(pass.code, 0);
  assert.equal((await command(f, 'revoke')).code, 0);
  assert.equal((await command(f, 'verify')).code, 3);
  assert.equal((await command(f, 'inspect', pass.json.receipt_id)).code, 0);
});

test('runtime version probe times out with a stable result', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const bin = join(f.home, 'hang-bin');
  await mkdir(bin);
  await writeFile(join(bin, 'kujo'), '#!/bin/sh\nexec /bin/sleep 30\n', { mode: 0o700 });
  const result = await command({ ...f, env: { ...f.env, PATH: bin } }, 'doctor');
  assert.equal(result.code, 124);
  assert.equal(result.json.code, 'timeout');
});

test('session observation is bounded, deduplicated and contains no raw hook data', async t => {
  const f = await fixture(t);
  const bound = await command(f, 'authorize', 'result.txt', digest('expected'));
  const input = JSON.stringify({
    cwd: f.workspace, hook_event_name: 'SessionStart', source: 'resume',
    session_id: 'fixture-session', timestamp: '2026-11-30T23:00:00.123Z',
    transcript_path: 'secret-marker', prompt: 'secret-marker'
  });
  for (let i = 0; i < 2; i++) {
    const hook = await run(process.execPath, [host, 'hook'], f, input);
    assert.equal(hook.code, 0);
    assert.deepEqual(JSON.parse(hook.out), {});
  }
  const directory = join(f.home, '.kujo-gemini-cli', 'observations', bound.json.workspace_id);
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  const bytes = await readFile(join(directory, files[0]));
  assert.equal(files[0], digest(bytes) + '.json');
  assert.equal(JSON.parse(bytes).detail, 'resume');
  assert.doesNotMatch(bytes.toString(), /secret-marker/);
});

test('recorded artifact replay uses the original binding and retains a new receipt', async t => {
  const f = await fixture(t);
  const artifact = join(f.workspace, 'output.txt');
  await writeFile(artifact, 'reviewed');
  assert.equal((await command(f, 'authorize', 'output.txt', digest('reviewed'))).code, 0);
  const first = await command(f, 'verify');
  assert.equal(first.code, 0);
  await writeFile(artifact, 'different');
  const replayed = await command(f, 'replay', first.json.receipt_id);
  assert.equal(replayed.code, 1);
  assert.equal(replayed.json.receipt.replayed_receipt_id, first.json.receipt_id);
  assert.equal(replayed.json.receipt.agent.completion, 'not_observed');
  assert.notEqual(replayed.json.receipt_id, first.json.receipt_id);
  assert.equal((await command(f, 'authorize', 'output.txt', digest('different'))).code, 0);
  const denied = await command(f, 'replay', first.json.receipt_id);
  assert.equal(denied.code, 3);
  assert.equal(denied.json.code, 'authorization_changed');
});

test('factory evidence checks the five manifest contracts under operator-owned bindings', { timeout: 45000 }, async t => {
  const f = await fixture(t);
  const artifact = 'fixture artifact';
  const sha256 = digest(artifact);
  const entries = [{ path: 'result.txt', sha256 }];
  const fixtures = [
    ['software-factory', 'manifest.json', 'result.txt', { schema: 'kujo.factory.export/v2', hashes: { 'result.txt': sha256 } }],
    ['webops-factory', 'package.json', 'result.txt', { schema: 'kujo.webops-factory.package/v1', files: entries }],
    ['publishing-house-factory', 'output/package.json', 'result.txt',
      { schema: 'kujo.publishing-house-factory.package/v1', files: entries }],
    ['product-launch-factory', 'package/manifest.json', 'package/result.txt',
      { schema: 'kujo.product-launch.package/v1', files: { 'result.txt': sha256 } }],
    ['videoops-factory', 'review/decision.json', 'output/draft.mp4',
      { version: 'videoops-review-decision/v1', candidate_sha256: sha256 }]
  ];
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const verify = async factory_id => (
    await request('tools/call', { name: 'kujo_factory_verify', arguments: { factory_id } })
  ).result.structuredContent;
  assert.equal((await verify('software-factory')).code, 'approval_required');
  for (const [factory_id, manifest, path, metadata] of fixtures) {
    const root = join(f.workspace, factory_id);
    const bytes = JSON.stringify(metadata);
    for (const name of [manifest, path]) {
      const position = name.lastIndexOf('/');
      await mkdir(position < 0 ? root : join(root, name.slice(0, position)), { recursive: true });
    }
    await writeFile(join(root, manifest), bytes);
    await writeFile(join(root, path), artifact);
    const bound = await command(f, 'factory-bind', factory_id, factory_id, digest(bytes));
    assert.equal(bound.code, 0, bound.out + bound.err);
    const checked = await verify(factory_id);
    assert.equal(checked.ok, true, JSON.stringify(checked));
    assert.equal(checked.receipt.execution_observed, false);
    assert.equal(checked.receipt.listed_files_verified, 1);
    assert.equal((await command(f, 'inspect', checked.receipt_id)).code, 0);
  }
  await writeFile(join(f.workspace, 'software-factory', 'result.txt'), 'drift');
  assert.equal((await verify('software-factory')).code, 'factory_export_drift');
  assert.equal((await command(f, 'factory-revoke', 'software-factory')).code, 0);
  assert.equal((await verify('software-factory')).code, 'approval_required');
  await symlink(f.home, join(f.workspace, 'outside'));
  const denied = await command(f, 'factory-bind', 'software-factory', 'outside', sha256);
  assert.equal(denied.json.code, 'factory_export_denied');
});

const reviewCache = process.env.KUJO_TEST_REVIEW_CACHE;
test('canonical review requires operator binding and retains independent evidence', {
  skip: !reviewCache, timeout: 90000
}, async t => {
  const f = await fixture(t);
  const patch = 'kujo.patchbrief.changes.summarize';
  const changes = 'kujo.changebucket.changes.measure';
  const ship = 'kujo.shipcheck.repository.scan';
  const git = async (...args) => {
    const result = await run('/usr/bin/git', args, f);
    assert.equal(result.code, 0, result.err);
  };
  await git('init', '-q');
  const readme = join(f.workspace, 'README.md');
  await writeFile(readme, 'initial\n');
  await git('add', 'README.md');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
  await writeFile(readme, 'initial\nreviewed patch\n');

  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const execute = async id => (await request('tools/call', { name: 'kujo_execute', arguments: { id } })).result.structuredContent;
  assert.equal((await execute(patch)).code, 'approval_required');
  const rejected = await command(f, 'review-bind', f.workspace);
  assert.equal(rejected.json.code, 'review_setup_failed');
  assert.equal((await command(f, 'review-bind', reviewCache)).code, 0);
  assert.equal((await execute(ship)).code, 'approval_required');
  assert.equal((await command(f, 'review-bind', reviewCache, '--ship')).code, 0);
  const reports = [await execute(patch), await execute(changes), await execute(ship)];
  for (const report of reports) {
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.receipt.status, 'succeeded');
    const state = join(f.home, '.kujo-gemini-cli', 'reviews', report.receipt.workspace_id, 'canonical');
    const bytes = await readFile(join(state, report.receipt.canonical_receipt_sha256 + '.json'));
    assert.equal(digest(bytes), report.receipt.canonical_receipt_sha256);
    assert.equal(JSON.parse(bytes).receipt_id, report.receipt.canonical_receipt_id);
    assert.equal((await command(f, 'inspect', report.receipt_id)).code, 0);
  }
  assert.equal(reports[0].receipt.summary.files_changed, 1);
  assert.equal(reports[1].receipt.summary.files_changed, 1);
  assert.equal(reports[2].receipt.summary.gate_passed, 0);
  const base = (await run('/usr/bin/git', ['rev-parse', 'HEAD'], f)).out.trim();
  await git('add', 'README.md');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'change');
  const head = (await run('/usr/bin/git', ['rev-parse', 'HEAD'], f)).out.trim();
  const foreman = await command(f, 'foreman-change', base, head);
  assert.equal(foreman.code, 0, JSON.stringify(foreman));
  assert.equal(foreman.json.receipt.summary.files_changed, 1);
  assert.equal(foreman.json.receipt.summary.insertions, 1);
  assert.equal((await command(f, 'inspect', foreman.json.receipt_id)).code, 0);
  await git('config', 'filter.example.clean', 'false');
  assert.equal((await execute(patch)).code, 'checkout_config_denied');
  assert.equal((await command(f, 'foreman-change', base, head)).json.code, 'checkout_config_denied');
  assert.equal((await command(f, 'review-revoke')).code, 0);
  assert.equal((await execute(patch)).code, 'approval_required');
  assert.equal((await command(f, 'inspect', reports[0].receipt_id)).code, 0);
  const raw = join(f.home, '.kujo-gemini-cli', 'reviews', reports[0].receipt.workspace_id,
    'canonical', reports[0].receipt.canonical_receipt_sha256 + '.json');
  await writeFile(raw, '{}');
  assert.equal((await command(f, 'inspect', reports[0].receipt_id)).json.code, 'evidence_integrity');
});

const dispatchCache = process.env.KUJO_TEST_DISPATCH_CACHE;
test('pinned Dispatch runs an approved plan and retains independent state and trace', {
  skip: !dispatchCache, timeout: 90000
}, async t => {
  const f = await fixture(t);
  const file = join(f.workspace, 'plan.json');
  const plan = { workflow: { id: 'fixture', name: 'Fixture', steps: [
    { id: 'first', name: 'First', type: 'tool', tool_name: 'kujo_artifact_sha256', output_key: 'first' },
    { id: 'second', name: 'Second', type: 'tool', tool_name: 'kujo_artifact_sha256', output_key: 'second', depends_on: ['first'] }
  ] }, artifacts: {
    first: { path: 'one.txt', sha256: digest('one') }, second: { path: 'two.txt', sha256: digest('two') }
  } };
  await writeFile(file, JSON.stringify(plan));
  await writeFile(join(f.workspace, 'one.txt'), 'one');
  await writeFile(join(f.workspace, 'two.txt'), 'two');
  const approved = await command(f, 'workflow-plan', dispatchCache, 'plan.json');
  assert.equal(approved.code, 0, approved.out + approved.err);
  assert.equal(approved.json.step_count, 2);
  assert.equal(approved.json.plan_sha256, digest(JSON.stringify(plan)));
  assert.equal((await command(f, 'workflow-run', dispatchCache, 'plan.json', '0'.repeat(64))).code, 3);
  const passed = await command(f, 'workflow-run', dispatchCache, 'plan.json', approved.json.plan_sha256);
  assert.equal(passed.code, 0, passed.out + passed.err);
  assert.equal(passed.json.evidence.status, 'completed');
  const id = passed.json.run_id;
  const inspected = await command(f, 'workflow-status', id);
  assert.equal(inspected.json.completion_confirmed, true, inspected.out + inspected.err);
  const raw = join(f.home, '.kujo-gemini-cli', 'workflows', passed.json.evidence.workspace_sha256, id,
    passed.json.evidence.dispatch_run_id, 'trace.json');
  await writeFile(raw, '{}');
  assert.equal((await command(f, 'workflow-status', id)).json.code, 'workflow_integrity');
  await writeFile(join(f.workspace, 'one.txt'), 'drift');
  const failed = await command(f, 'workflow-run', dispatchCache, 'plan.json', approved.json.plan_sha256);
  assert.equal(failed.code, 1, failed.out + failed.err);
  assert.equal(failed.json.evidence.status, 'failed');
  assert.equal((await command(f, 'workflow-status', failed.json.run_id)).json.completion_confirmed, true);
});
const validatorCache = process.env.KUJO_TEST_VALIDATOR_CACHE ?? reviewCache;
test('RunLedger history paginates contained receipts and returns only recorded fields', {
  skip: !validatorCache, timeout: 90000
}, async t => {
  const f = await fixture(t);
  const runs = join(f.workspace, '.runledger', 'runs');
  const listId = 'kujo.gemini.runledger.runs.list';
  const inspectId = 'kujo.gemini.runledger.run.inspect';
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25' });
  const execute = async args => (await request('tools/call', { name: 'kujo_execute', arguments: args })).result.structuredContent;
  assert.equal((await execute({ id: listId })).code, 'approval_required');
  assert.equal((await command(f, 'validator-bind', validatorCache)).code, 0);
  await mkdir(runs, { recursive: true });
  const raw = JSON.stringify({ id: 'run-00', status: 'pass', notes: ['private fixture text'],
    usage: { input_tokens: 3, output_tokens: null, unrecognized: 42 } });
  await writeFile(join(runs, 'run-00.json'), raw);
  for (let i = 1; i < 22; i++) {
    const id = 'run-' + String(i).padStart(2, '0');
    await writeFile(join(runs, id + '.json'), JSON.stringify({ id, status: 'in_progress' }));
  }
  const first = await execute({ id: listId });
  assert.equal(first.receipt.summary.run_ids.length, 20);
  assert.equal(first.receipt.summary.has_more, true);
  const second = await command(f, 'runledger-list', first.receipt.summary.next_cursor);
  assert.deepEqual(second.json.receipt.summary.run_ids, ['run-20', 'run-21']);
  assert.equal(second.json.receipt.summary.has_more, false);
  const inspected = await execute({ id: inspectId, ledger_id: 'run-00' });
  assert.deepEqual(inspected.receipt.summary, { run_id: 'run-00', record_sha256: digest(raw),
    recorded_status: 'pass', recorded_usage: { input_tokens: 3 } });
  const retained = await command(f, 'inspect', inspected.receipt_id);
  assert.equal(retained.code, 0);
  assert.equal(JSON.stringify(retained.json).includes('private fixture text'), false);
  assert.equal((await execute({ id: inspectId })).code, 'invalid_input');
  assert.equal((await execute({ id: listId, ledger_id: 'run-00' })).code, 'invalid_input');
  assert.equal((await execute({ id: inspectId, ledger_id: '../run-00' })).code, 'invalid_input');
  const outside = join(f.home, 'escape.json');
  await writeFile(outside, JSON.stringify({ id: 'escape', status: 'pass' }));
  await symlink(outside, join(runs, 'escape.json'));
  assert.equal((await command(f, 'runledger-inspect', 'escape')).json.code, 'product_unconfirmed');
});

test('canonical local validators run without process or network authority', { skip: !validatorCache, timeout: 90000 }, async t => {
  const f = await fixture(t);
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const validate = async (id, document, action) => (await request('tools/call', {
    name: 'kujo_validate', arguments: { id, document, ...(action ? { action } : {}) }
  })).result.structuredContent;
  const spec = 'kujo.spec.contract.validate';
  assert.equal((await validate(spec, '{}')).code, 'approval_required');
  assert.equal((await command(f, 'validator-bind', validatorCache)).code, 0);
  const role = await command(f, 'agent-export', 'chain.general-commander');
  assert.equal(role.code, 0, JSON.stringify(role));
  const agentManifest = await readFile(join(role.json.output, 'manifest.json'));
  assert.equal(role.json.manifest_sha256, digest(agentManifest));
  assert.equal(JSON.parse(agentManifest).activation_authorized, false);
  assert.deepEqual(JSON.parse(agentManifest).agent_ids, ['chain.general-commander']);
  const team = await command(f, 'agent-export', 'team.chain-of-command');
  assert.ok(team.json.count > 1, JSON.stringify(team));
  const qualified = await validate(spec, await readFile(join(root, 'integration.spec.json'), 'utf8'));
  assert.equal(qualified.validation?.valid, true, JSON.stringify(qualified));
  const dispatch = await validate('kujo.dispatch.workflow.validate', '{}');
  assert.equal(dispatch.validation?.valid, false, JSON.stringify(dispatch));
  const workcell = await validate('kujo.workcell.definition.inspect', '{}');
  assert.equal(workcell.validation?.runtime_started, false, JSON.stringify(workcell));
  const inline = 'kujo.gemini.eval.inline';
  const evaluated = await validate(inline, JSON.stringify({ tests: [{
    check: 'json_value_equals', params: { json: '{"status":"ready"}', json_path: 'status', expected: 'ready' }
  }] }));
  assert.equal(evaluated.validation?.passed, true, JSON.stringify(evaluated));
  assert.equal((await validate(inline, '{"tests":[{"check":"command_succeeds","params":{"command":"false"}}]}')).code,
    'eval_check_denied');
  const dossier = await validate('kujo.dossier.records.validate', '{}', 'claim');
  assert.equal(dossier.validation?.recorded, false, JSON.stringify(dossier));
  const versionseal = await validate('kujo.versionseal.records.validate', '{}', 'request');
  assert.equal(versionseal.validation?.recorded, false, JSON.stringify(versionseal));
  const redacted = await validate('kujo.redact.document.sanitize', 'An ordinary local fixture.');
  assert.equal(redacted.validation?.sanitized, 'An ordinary local fixture.', JSON.stringify(redacted));
  const mcp = await validate('kujo.gemini.mcp.manifest.validate-inline', '{}');
  assert.equal(mcp.validation?.valid, false, JSON.stringify(mcp));
  const scan = async id => (await request('tools/call', { name: 'kujo_execute', arguments: { id } })).result.structuredContent;
  const fenceRoot = join(validatorCache, JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json'))).sources.fence.sha256);
  await writeFile(join(f.workspace, 'fence.toml'), await readFile(join(fenceRoot, 'fence.toml')));
  await writeFile(join(f.workspace, 'README.md'), '# Fixture');
  for (const id of ['kujo.fence.architecture.check', 'kujo.concord.artifacts.scan', 'kujo.gemini.runledger.runs.count', 'kujo.mcp.repository.profile']) {
    const outcome = await scan(id);
    assert.equal(outcome.ok, true, JSON.stringify(outcome));
    assert.equal(outcome.receipt.ability_id, id);
    assert.equal((await command(f, 'inspect', outcome.receipt_id)).code, 0);
  }
  const mcpRoot = join(validatorCache, JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json'))).sources.mcp.sha256);
  await writeFile(join(f.workspace, 'mcp.manifest.json'), await readFile(join(mcpRoot, 'tests/fixtures/mcp-core-valid-manifest.json')));
  const manifestCheck = await scan('kujo.mcp.manifest.validate');
  assert.equal(manifestCheck.receipt?.summary.verification, 'passed', JSON.stringify(manifestCheck));
  await writeFile(join(f.workspace, 'package.json'), '{"scripts":{"test":"exit 99"}}');
  const plan = await scan('kujo.foreman.verification.plan');
  assert.ok(plan.receipt?.summary.checks.some(check => check.id === 'verify-node-tests'), JSON.stringify(plan));
  assert.equal(plan.receipt.summary.checks_executed, false);
  const judgment = await validate('kujo.foreman.release.judge', JSON.stringify({
    run: { schema: 'foreman.run/v1', run_id: 'fixture-run', verification_results: [], risk_findings: [], evidence: [] }
  }));
  assert.equal(judgment.validation?.judgment.disposition, 'BLOCKED', JSON.stringify(judgment));
  assert.equal(judgment.validation.evidence_origin, 'caller_supplied');
  await mkdir(join(f.workspace, '.muzzle', 'workflows'), { recursive: true });
  const muzzle = await scan('kujo.gemini.muzzle.workflows.count');
  assert.equal(muzzle.receipt?.summary.workflows, 0, JSON.stringify(muzzle));
  const packwrite = await command(f, 'review', 'kujo.gemini.packwrite.pack.validate');
  assert.equal(packwrite.code, 1, JSON.stringify(packwrite));
  assert.equal(packwrite.json.receipt.summary.verification, 'failed');
  const packwriteSource = JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json'))).sources.packwrite;
  await cp(join(validatorCache, packwriteSource.sha256, 'tests/fixtures/golden-agent'), join(f.workspace, 'agent'), { recursive: true });
  const validPack = await command(f, 'review', 'kujo.gemini.packwrite.pack.validate');
  assert.equal(validPack.code, 0, JSON.stringify(validPack));
  assert.equal(validPack.json.receipt.summary.verification, 'passed');

  const workcellRun = 'wc-0123456789abcdef0123456789abcdef';
  const workcellDir = join(f.workspace, '.workcell', 'runs', workcellRun);
  const receipt = JSON.stringify({ schema_version: 'workcell-receipt/v1', run_id: workcellRun });
  await mkdir(workcellDir, { recursive: true });
  await writeFile(join(workcellDir, 'receipt.json'), receipt);
  await writeFile(join(workcellDir, 'manifest.json'), JSON.stringify({
    schema_version: 'workcell-manifest/v1', total_files: 1, total_bytes: Buffer.byteLength(receipt),
    files: [{ path: 'receipt.json', bytes: Buffer.byteLength(receipt), sha256: digest(receipt) }],
    excluded_paths: ['manifest.json']
  }));
  const id = 'kujo.gemini.workcell.evidence.verify';
  assert.equal((await scan(id)).code, 'invalid_input');
  assert.equal((await command(f, 'workcell-verify', '../outside')).code, 64);
  const checked = await command(f, 'workcell-verify', workcellRun);
  assert.equal(checked.code, 0, JSON.stringify(checked));
  assert.equal(checked.json.receipt.summary.verification, 'passed');
  assert.equal(checked.json.receipt.summary.subject_run_id, workcellRun);
  await writeFile(join(workcellDir, 'receipt.json'), receipt.replace('89ab', '89ac'));
  const tampered = await command(f, 'workcell-verify', workcellRun);
  assert.equal(tampered.code, 1, JSON.stringify(tampered));
  assert.equal(tampered.json.receipt.summary.manifest_valid, false);
  const linkRun = 'wc-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  await symlink(workcellDir, join(f.workspace, '.workcell', 'runs', linkRun));
  const symlinked = await command(f, 'workcell-verify', linkRun);
  assert.equal(symlinked.code, 1, JSON.stringify(symlinked));
  assert.equal(symlinked.json.receipt.summary.manifest_valid, false);
  assert.equal((await command(f, 'validator-revoke')).code, 0);
  assert.equal((await validate(spec, '{}')).code, 'approval_required');
});

test('pinned SSG helpers run canonical inspection and an operator-only export', { skip: !validatorCache, timeout: 60000 }, async t => {
  const f = await fixture(t);
  const request = rpc(t, f);
  const lock = JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json')));
  const source = join(validatorCache, lock.sources.ssg.sha256);
  await cp(join(source, 'abilities'), join(f.workspace, 'abilities'), { recursive: true });
  await mkdir(join(f.workspace, 'content', 'posts'), { recursive: true });
  await writeFile(join(f.workspace, 'content', 'posts', 'fixture.md'), '---\ntitle: Fixture\ndate: 2026-01-01\n---\nHello.\n');
  await mkdir(join(f.workspace, 'output'));
  await writeFile(join(f.workspace, 'output', 'index.html'), '<!doctype html><html lang="en"><main>Fixture</main></html>');
  await request('initialize', { protocolVersion: '2025-11-25' });
  const ssg = async (name, payload = {}) => (await request('tools/call', { name: 'kujo_ssg',
    arguments: { id: 'kujo.ssg.' + name, document: JSON.stringify(payload) } })).result.structuredContent;
  assert.equal((await ssg('output.inspect', { output: '../other' })).code, 'invalid_input');
  assert.equal((await ssg('content.list')).code, 'approval_required');
  assert.equal((await command(f, 'validator-bind', validatorCache)).code, 0);
  const site = await ssg('site.inspect');
  assert.equal(site.result?.content_exists, true, JSON.stringify(site));
  const operations = [
    ['content.list', {}, 'count'], ['content.validate', {}, 'error_count'],
    ['output.inspect', { output: 'output' }, 'file_count'], ['output.compare', { left: 'output', right: 'output' }, 'identical'],
    ['deployment.readiness', { output: 'output' }, 'ready'], ['site.validate', { output: 'output' }, 'valid']
  ];
  for (const [name, input, field] of operations) {
    const response = await ssg(name, input);
    assert.equal(response.ok, true, JSON.stringify(response));
    assert.ok(Object.hasOwn(response.result, field), JSON.stringify(response));
  }
  assert.equal((await ssg('artifact.export', { output: 'output', artifact: 'release.tar' })).code, 'approval_required');
  const exported = await command(f, 'ssg-export', 'output', 'release.tar');
  assert.equal(exported.code, 0, JSON.stringify(exported));
  assert.equal(exported.json.result.sha256, digest(await readFile(join(f.workspace, 'release.tar'))));
  assert.notEqual((await command(f, 'ssg-export', 'output', 'release.tar')).code, 0);
});

const fixtureCmsPort = process.env.KUJO_TEST_CMS_PORT;
test('canonical disposable CMS executes four reads and two approval-bound writes', { skip: !fixtureCmsPort, timeout: 60000 }, async t => {
  const f = await fixture(t);
  const token = 'test-only-gemini-cms-fixture';
  const call = async (verb, args, payload) => {
    const result = await run(process.execPath, [host, verb, ...args], f, JSON.stringify(payload));
    return { code: result.code, json: JSON.parse(result.out) };
  };
  const post = async (path, input) => {
    const response = await fetch('http://127.0.0.1:' + fixtureCmsPort + path, { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    return response.json();
  };
  assert.equal((await call('cms-bind', [fixtureCmsPort], token)).code, 0);
  const type = 'gemini-fixture-' + Math.random().toString(16).slice(2);
  assert.equal((await post('/v1/content-types', { type_key: type, label: 'Fixture', singular_label: 'Fixture' })).ok, true);
  const seeded = await post('/v1/entries', { content_type_key: type, title: 'Fixture', slug: 'fixture', status: 'draft', body: 'fixture' });
  assert.equal(seeded.ok, true, JSON.stringify(seeded));
  const entryId = seeded.data.id;
  for (const suffix of ['site.inspect', 'content.list', 'seo.audit', 'integrations.inspect']) {
    const read = await call('cms-read', ['kujo.cms.' + suffix], {});
    assert.equal(read.code, 0, JSON.stringify(read));
    assert.equal(read.json.cms_receipt.status, 'succeeded');
  }
  for (const [suffix, route, input] of [
    ['seo.update-entry', 'update-entry', { entry_id: entryId, changes: { title: 'Reviewed title' } }],
    ['seo.bulk-update', 'bulk-update', { entry_ids: [entryId], changes: { description: 'Reviewed description' } }]
  ]) {
    const id = 'kujo.cms.' + suffix;
    const requested = await call('cms-request', [id], input);
    assert.equal(requested.code, 3, JSON.stringify(requested));
    const { invocation_id, idempotency_key } = requested.json;
    assert.ok(invocation_id && idempotency_key, JSON.stringify(requested));
    const approved = await post('/v1/abilities/seo/' + route + '/approvals', { invocation_id });
    assert.equal(approved.ok, true, JSON.stringify(approved));
    const applied = await call('cms-apply', [id], { input, invocation_id, idempotency_key, approval_id: approved.data.approval_id });
    assert.equal(applied.code, 0, JSON.stringify(applied));
    assert.equal(applied.json.cms_receipt.status, 'succeeded');
  }
});

const softwareFactory = process.env.KUJO_TEST_SOFTWARE_FACTORY;
test('canonical Software Factory freezes an operator mission and exposes scoped status without submission', {
  skip: !softwareFactory, timeout: 90000
}, async t => {
  const f = await fixture(t);
  const root = await realpath(f.home);
  const grant = join(root, 'grant.json');
  const missionRoot = join(root, 'missions');
  const stateRoot = join(root, 'factory-state');
  await mkdir(missionRoot, { mode: 0o700 });
  await mkdir(stateRoot, { mode: 0o700 });
  const mission = 'Prepare a harmless fixture mission. Do not invoke a provider.';
  await writeFile(join(missionRoot, 'mission.txt'), mission, { mode: 0o600 });
  await writeFile(grant, JSON.stringify({ schema: 'kujo.factory.control-grant/v1', uid: process.getuid(),
    missionRoot, stateRoot, actions: ['prepare'], expiresAt: new Date(Date.now() + 60000).toISOString(),
    maxMissions: 2, maxDurationMs: 1000 }), { mode: 0o600 });
  const bound = await command(f, 'factory-control-bind', softwareFactory, grant);
  assert.equal(bound.code, 0, JSON.stringify(bound));
  const prepared = await command(f, 'factory-prepare', 'mission.txt');
  assert.equal(prepared.code, 0, JSON.stringify(prepared));
  assert.equal(prepared.json.result.missionSha256, digest(mission));
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25' });
  const status = await request('tools/call', { name: 'kujo_factory_control', arguments: {
    action: 'status', submission_id: prepared.json.result.submissionId
  } });
  assert.equal(status.result.structuredContent.result.state, 'prepared');
  const submitted = await request('tools/call', { name: 'kujo_factory_control', arguments: {
    action: 'submit', submission_id: prepared.json.result.submissionId
  } });
  assert.equal(submitted.result.structuredContent.code, 'invalid_input');
  const submissionId = prepared.json.result.submissionId;
  const runId = 'factory-owned-artifact';
  const artifacts = join(stateRoot, submissionId, 'runs', runId, 'artifacts');
  await mkdir(artifacts, { recursive: true, mode: 0o700 });
  const artifact = 'Private control fixture text.';
  await writeFile(join(artifacts, 'evidence.txt'), artifact, { mode: 0o600 });
  const artifactArgs = { action: 'artifact_digest', submission_id: submissionId, run_id: runId, artifact: 'artifacts/evidence.txt' };
  const checked = await request('tools/call', { name: 'kujo_factory_control', arguments: artifactArgs });
  assert.deepEqual(checked.result.structuredContent.result, { path: 'artifacts/evidence.txt', sha256: digest(artifact) });
  const terminalArtifact = await command(f, 'factory-artifact-digest', submissionId, runId, 'artifacts/evidence.txt');
  assert.deepEqual(terminalArtifact.json.result, checked.result.structuredContent.result);
  const traversal = await request('tools/call', { name: 'kujo_factory_control',
    arguments: { ...artifactArgs, artifact: 'artifacts/../mission.txt' } });
  assert.equal(traversal.result.structuredContent.code, 'invalid_input');
  const terminal = await command(f, 'factory-submit', prepared.json.result.submissionId, digest(mission));
  assert.equal(terminal.code, 3, JSON.stringify(terminal));
  assert.equal(terminal.json.code, 'approval_required');
  assert.equal((await readdir(join(stateRoot, prepared.json.result.submissionId))).includes('submitted.json'), false);
  const submitRoot = join(root, 'submit-state');
  await mkdir(submitRoot, { mode: 0o700 });
  await writeFile(grant, JSON.stringify({ schema: 'kujo.factory.control-grant/v1', uid: process.getuid(),
    missionRoot, stateRoot: submitRoot, actions: ['prepare', 'submit'], expiresAt: new Date(Date.now() + 60000).toISOString(),
    maxMissions: 2, maxDurationMs: 1000 }), { mode: 0o600 });
  assert.equal((await command(f, 'factory-control-bind', softwareFactory, grant)).code, 0);
  const frozen = await command(f, 'factory-prepare', 'mission.txt');
  assert.equal(frozen.code, 0, JSON.stringify(frozen));
  const denied = await command(f, 'factory-submit', frozen.json.result.submissionId, '0'.repeat(64));
  assert.equal(denied.json.code, 'approval_required', JSON.stringify(denied));
  assert.equal((await readdir(join(submitRoot, frozen.json.result.submissionId))).includes('submitted.json'), false);
  const { createControlSession } = await import(pathToFileURL(join(softwareFactory, 'factory/control-mcp.mjs')).href);
  let childClosed;
  const control = createControlSession({ capabilityFile: grant, allowActions: ['submit'], runner: invocation => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], invocation.options);
    childClosed = once(child, 'close');
    return child;
  } });
  try {
    await control.call('factory_control_submit', { preparedId: frozen.json.result.submissionId, missionSha256: digest(mission) });
    await childClosed;
  } finally { await control.close(); }
  const interrupted = await command(f, 'factory-status', frozen.json.result.submissionId);
  assert.equal(interrupted.json.result.state, 'interrupted');
  assert.equal(interrupted.json.result.interruptionReason, 'mission-timeout');
});

const delegateModel = process.env.KUJO_TEST_OLLAMA_MODEL;
test('local Ollama delegates once and replays the exact recorded response', {
  skip: !delegateModel || !validatorCache, timeout: 300000
}, async t => {
  const f = await fixture(t);
  assert.equal((await command(f, 'validator-bind', validatorCache)).code, 0);
  await writeFile(join(f.workspace, 'delegate.json'), JSON.stringify({
    agent_id: 'chain.code-reviewer', model: delegateModel,
    task: { review_scope: 'Review only x + 1 for integer x. Return a short JSON summary.' }
  }));
  const planned = await command(f, 'delegate-plan', 'delegate.json');
  assert.equal(planned.code, 0, JSON.stringify(planned));
  const plan_sha256 = planned.json.plan_sha256;
  assert.equal((await command(f, 'delegate-authorize', 'delegate.json', plan_sha256)).code, 0);
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25' });
  const invoke = async (name, arguments_) => (await request('tools/call', { name, arguments: arguments_ })).result.structuredContent;
  const delegated = await invoke('kujo_delegate', { plan_sha256 });
  assert.equal(delegated.ok, true, JSON.stringify(delegated));
  assert.equal(delegated.receipt.model, delegateModel);
  assert.equal(delegated.receipt.tool_access, 'none');
  const replayed = await invoke('kujo_model_replay', { id: delegated.receipt_id });
  assert.equal(replayed.live_inference, false);
  assert.deepEqual(replayed.receipt, delegated.receipt);
  assert.equal(digest(replayed.receipt.response_text), delegated.receipt.response_sha256);
  assert.equal((await invoke('kujo_delegate', { plan_sha256 })).code, 'approval_required');
});

const workcellSocket = process.env.KUJO_TEST_WORKCELL_SOCKET;
const workcellImage = process.env.KUJO_TEST_WORKCELL_IMAGE;
test('canonical Workcell verifies effectful catalog routes and a one-use grant', {
  skip: !validatorCache || !workcellSocket || !workcellImage, timeout: 660000
}, async t => {
  const home = await mkdtemp(join(process.env.HOME, '.kujo-gemini-isolation-test-'));
  const workspace = join(home, 'workspace');
  await mkdir(workspace);
  t.after(() => rm(home, { recursive: true, force: true }));
  const f = { home, workspace, env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH } };
  const docker = await run('docker', ['context', 'create', 'workcell-fixture', '--docker', 'host=' + workcellSocket], f);
  assert.equal(docker.code, 0, docker.err);
  const lock = JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json')));
  const source = join(validatorCache, lock.sources.ssg.sha256);
  for (const folder of ['assets', 'content', 'templates']) {
    await cp(join(source, folder), join(workspace, folder), { recursive: true });
  }
  const dispatch = join(validatorCache, lock.sources.dispatch.sha256, 'examples/workflows');
  for (const name of ['routed-review.json', 'routed-review.catalog.json']) {
    await cp(join(dispatch, name), join(workspace, name));
  }
  await cp(join(source, 'kujo-ssg.yml'), join(workspace, 'kujo-ssg.yml'));
  const original = 'threee\n';
  await writeFile(join(workspace, 'README.md'), original);
  await writeFile(join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'node --version' } }));
  const git = async (...args) => {
    const result = await run('/usr/bin/git', args, f);
    assert.equal(result.code, 0, result.err);
    return result.out.trim();
  };
  await git('init', '-q');
  await git('add', '.');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
  const source_commit = await git('rev-parse', 'HEAD');
  assert.equal((await command(f, 'validator-bind', validatorCache)).code, 0);
  const prepare = async (id, input) => {
    await writeFile(join(workspace, 'plan.json'), JSON.stringify({
      source_commit, docker_context: 'workcell-fixture', image: workcellImage, input
    }));
    const reviewed = await command(f, 'isolated-plan', id, 'plan.json');
    assert.equal(reviewed.code, 0, JSON.stringify(reviewed));
    return reviewed.json.plan_sha256;
  };
  const check = async result => {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.workcell.ok, true, JSON.stringify(result));
    assert.equal(result.workcell.verification, true);
    assert.equal(digest(await readFile(join(result.evidence_directory, 'manifest.json'))), result.verified_manifest_sha256);
  };
  const requests = [
    ['kujo.dispatch.workflow.run', { workflow: 'routed-review.json', topic: 'Review the contained fixture' }],
    ['kujo.foreman.verification.execute', { check_id: 'verify-node-tests', idempotency_key: 'fixture-verify-key-01' }],
    ['kujo.foreman.repair.apply-bounded', { idempotency_key: 'fixture-repair-key-01', proposal: {
      path: 'README.md', expected_digest: digest(original), find: 'threee', replace: 'three'
    } }],
    ['kujo.ssg.site.build', { output: 'public', site_url: 'https://fixture.invalid' }],
    ['kujo.ssg.site.build-shards', { output: 'public', site_url: 'https://fixture.invalid', shards: 2, concurrency: 2 }]
  ];
  for (const [id, input] of requests) {
    const sha = await prepare(id, input);
    assert.equal((await command(f, 'isolated-run', id, 'plan.json', '0'.repeat(64))).code, 3);
    const completed = await command(f, 'isolated-run', id, 'plan.json', sha);
    assert.equal(completed.code, 0, JSON.stringify(completed));
    await check(completed.json);
    if (id.startsWith('kujo.ssg.')) {
      assert.equal(completed.json.artifacts.length, 1);
      const [archive] = completed.json.artifacts;
      assert.equal(digest(await readFile(join(completed.json.evidence_directory, archive.path))), archive.sha256);
      const listing = await run('/usr/bin/tar', ['-tf', join(completed.json.evidence_directory, archive.path)], f);
      assert.equal(listing.code, 0, listing.err);
      assert.match(listing.out, /^public\/index\.html$/m);
    }
    if (id === 'kujo.dispatch.workflow.run') {
      assert.equal(completed.json.dispatch.status, 'completed');
      const [archive] = completed.json.artifacts;
      assert.equal(digest(await readFile(join(completed.json.evidence_directory, archive.path))), archive.sha256);
      const listing = await run('/usr/bin/tar', ['-tf', join(completed.json.evidence_directory, archive.path)], f);
      assert.equal(listing.code, 0, listing.err);
      assert.match(listing.out, /\/state\.json$/m);
    }
    if (id.endsWith('apply-bounded')) {
      assert.match(await readFile(join(completed.json.evidence_directory, 'changes.patch'), 'utf8'), /\+three/);
    }
  }
  assert.equal(await readFile(join(workspace, 'README.md'), 'utf8'), original);
  const request = rpc(t, f);
  await request('initialize', { protocolVersion: '2025-11-25' });
  const id = 'kujo.gemini.workcell.run';
  const plan_sha256 = await prepare(id, { command: ['node', '--version'] });
  const invoke = async () => (await request('tools/call', { name: 'kujo_isolated',
    arguments: { id, plan_sha256 }
  })).result.structuredContent;
  assert.equal((await invoke()).code, 'approval_required');
  assert.equal((await command(f, 'isolated-authorize', id, 'plan.json', plan_sha256)).code, 0);
  await check(await invoke());
  assert.equal((await invoke()).code, 'approval_required');
  const failedDigest = await prepare(id, { command: ['node', '-e', 'process.exit(1)'] });
  const failed = await command(f, 'isolated-run', id, 'plan.json', failedDigest);
  assert.equal(failed.code, 1, JSON.stringify(failed));
  assert.equal(failed.json.workcell.ok, false);
  assert.equal(digest(await readFile(join(failed.json.evidence_directory, 'manifest.json'))), failed.json.verified_manifest_sha256);
});
const gemini = process.env.KUJO_TEST_GEMINI;
test('real Gemini CLI installation, MCP registration and loopback headless execution', {
  skip: !gemini, timeout: 540000
}, async t => {
  assert(isAbsolute(gemini), 'KUJO_TEST_GEMINI should be an absolute executable path');
  const f = await fixture(t, workcellSocket ? process.env.HOME : tmpdir());
  const source = join(f.home, 'extension-source');
  await cp(root, source, { recursive: true });
  const bin = join(f.home, 'bin');
  await mkdir(bin);
  await symlink(gemini, join(bin, 'gemini'));
  f.env.PATH = bin + delimiter + f.env.PATH;
  const version = await run(gemini, ['--version'], f);
  assert.equal(version.code, 0, version.err);
  assert.equal(version.out.trim(), '0.71.1');
  const install = await run(gemini, ['extensions', 'install', source, '--consent'], f, 'y\n');
  assert.equal(install.code, 0, install.out + install.err);
  const list = await run(gemini, ['extensions', 'list'], f);
  assert.match(list.out + list.err, /kujo-gemini-cli/);
  const mcp = await run(gemini, ['mcp', 'list'], f);
  assert.match(mcp.out + mcp.err, /kujo.*Connected/i);

  const requests = [];
  let isolatedArguments;
  let delegatedArguments;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', block => { body += block; });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : {};
      requests.push(parsed);
      const requestText = JSON.stringify(parsed);
      const discovery = parsed.tools?.flatMap(tool => tool.functionDeclarations ?? [])
        .find(declaration => declaration.name.endsWith('kujo_discover'));
      const execute = parsed.tools?.flatMap(tool => tool.functionDeclarations ?? [])
        .find(declaration => declaration.name.endsWith('kujo_execute'));
      const isolated = parsed.tools?.flatMap(tool => tool.functionDeclarations ?? [])
        .find(declaration => declaration.name.endsWith('kujo_isolated'));
      const delegated = parsed.tools?.flatMap(tool => tool.functionDeclarations ?? [])
        .find(declaration => declaration.name.endsWith('kujo_delegate'));
      const returned = parsed.contents?.some(content => content.parts?.some(part => part.functionResponse));
      const product = requestText.includes('call-real-kujo-product');
      const history = requestText.includes('call-real-kujo-history');
      const parts = delegated && delegatedArguments && requestText.includes('call-local-kujo-delegate') && !returned
        ? [{ functionCall: { id: 'fixture-delegation', name: delegated.name, args: delegatedArguments } }]
        : isolated && isolatedArguments && requestText.includes('call-real-kujo-workcell') && !returned
        ? [{ functionCall: { id: 'fixture-workcell', name: isolated.name, args: isolatedArguments } }]
        : execute && (product || history || requestText.includes('call-real-kujo-review')) && !returned
        ? [{ functionCall: { id: 'fixture-review-1', name: execute.name, args: {
          id: product ? 'kujo.gemini.muzzle.workflows.count' : history ? 'kujo.gemini.runledger.run.inspect' : 'kujo.patchbrief.changes.summarize',
          ...(history ? { ledger_id: 'fixture-ledger-run' } : {})
        } } }]
        : discovery && requestText.includes('call-real-kujo-tool') && !returned
        ? [{ functionCall: { id: 'fixture-call-1', name: discovery.name, args: { kind: 'factory', limit: 1 } } }]
        : [{ text: 'Fixture agent reports completion.' }];
      const response = {
        candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
      };
      res.setHeader('Content-Type', 'text/event-stream');
      res.end('data: ' + JSON.stringify(response) + '\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  f.env.GOOGLE_GEMINI_BASE_URL = 'http://localhost:' + server.address().port;
  f.env.GEMINI_API_KEY = 'kujo-test-noncredential';
  await mkdir(join(f.home, '.gemini'), { recursive: true });
  const hooks = (await command(f, 'hooks-config', 'SessionStart')).json;
  hooks.hooks.SessionStart[0].hooks[0].timeout = 10000;
  await writeFile(join(f.home, '.gemini', 'settings.json'), JSON.stringify({
    ...hooks,
    security: { auth: { selectedType: 'gemini-api-key' } },
    telemetry: { enabled: false },
    general: { enablePromptCompletion: false }
  }));
  await mkdir(join(f.home, '.gemini', 'policies'));
  await writeFile(join(f.home, '.gemini', 'policies', 'fixture.toml'), [
    '[[rule]]', 'mcpName = "kujo"', 'toolName = ["kujo_discover", "kujo_execute", "kujo_isolated", "kujo_delegate"]', 'decision = "allow"', 'priority = 100', '',
  ].join('\n'));
  await writeFile(join(f.workspace, 'result.txt'), 'wrong');
  assert.equal((await command(f, 'authorize', 'result.txt', digest('right'))).code, 0);
  const failed = await command(f, 'headless', '/kujo:status release-fixture-marker');
  assert.equal(failed.code, 1, failed.out + failed.err);
  assert.equal(failed.json.receipt.agent.completion, 'reported', JSON.stringify(requests));
  assert.equal(typeof failed.json.receipt.agent.session_id, 'string');
  assert.equal(failed.json.receipt.verification, 'failed');
  const observationDirectory = join(f.home, '.kujo-gemini-cli', 'observations', failed.json.receipt.workspace_id);
  const observations = await Promise.all((await readdir(observationDirectory))
    .map(async file => JSON.parse(await readFile(join(observationDirectory, file), 'utf8'))));
  assert.ok(observations.some(event =>
    event.event === 'SessionStart' && event.session_id === failed.json.receipt.agent.session_id));
  assert.match(JSON.stringify(requests), /release-fixture-marker/);
  assert.match(JSON.stringify(requests), /kujo_status/);
  assert.match(JSON.stringify(requests), /kujo-verification/);
  await writeFile(join(f.workspace, 'result.txt'), 'right');
  const passed = await command(f, 'headless', 'Confirm the fixture call-real-kujo-tool.');
  assert.equal(passed.code, 0, passed.out + passed.err);
  assert.equal(passed.json.receipt.verification, 'passed');
  assert.ok(requests.some(request => {
    const text = JSON.stringify(request);
    return text.includes('functionResponse') && text.includes('software-factory');
  }), JSON.stringify(requests.map(request => ({
    marker: JSON.stringify(request.contents).includes('call-real-kujo-tool'),
    tools: request.tools?.flatMap(tool => tool.functionDeclarations ?? []).map(declaration => declaration.name),
    contents: request.contents?.map(content => content.parts?.filter(part => part.functionResponse || part.functionCall))
  }))));
  const resumeStart = requests.length;
  const resumed = await command(f, 'headless-resume', passed.json.receipt_id, 'Check the restored session kujo-resume-marker.');
  assert.equal(resumed.code, 0, JSON.stringify(resumed.json));
  assert.equal(resumed.json.receipt.agent.session_id, passed.json.receipt.agent.session_id);
  assert.equal(resumed.json.receipt.agent.resumed_from_receipt_id, passed.json.receipt_id);
  assert.notEqual(resumed.json.receipt_id, passed.json.receipt_id);
  assert.ok(requests.slice(resumeStart).some(request => JSON.stringify(request).includes('kujo-resume-marker')));
  const countBeforeDeniedResume = requests.length;
  assert.equal((await command(f, 'headless-resume', '0'.repeat(64), 'Must not invoke inference.')).json.code, 'receipt_unavailable');
  assert.equal((await command(f, 'authorize', 'result.txt', digest('new-binding'))).code, 0);
  const deniedResume = await command(f, 'headless-resume', passed.json.receipt_id, 'Must not invoke inference.');
  assert.equal(deniedResume.code, 3);
  assert.equal(deniedResume.json.code, 'authorization_changed');
  assert.equal(requests.length, countBeforeDeniedResume);
  assert.equal((await command(f, 'authorize', 'result.txt', digest('right'))).code, 0);
  const beforeInteractive = requests.length;
  await interactiveGemini(gemini, f);
  assert.ok(requests.slice(beforeInteractive).some(request => {
    const text = JSON.stringify(request);
    return text.includes('functionResponse') && text.includes('software-factory');
  }));

  if (reviewCache) {
    const git = await run('/usr/bin/git', ['init', '-q'], f);
    assert.equal(git.code, 0, git.err);
    const stage = await run('/usr/bin/git', ['add', 'result.txt'], f);
    assert.equal(stage.code, 0, stage.err);
    const commit = await run('/usr/bin/git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial'], f);
    assert.equal(commit.code, 0, commit.err);
    assert.equal((await command(f, 'review-bind', reviewCache)).code, 0);
    const start = requests.length;
    const reviewed = await command(f, 'headless', 'Review the fixture call-real-kujo-review.');
    assert.equal(reviewed.code, 0, reviewed.out + reviewed.err);
    assert.ok(requests.slice(start).some(request => {
      const body = JSON.stringify(request);
      return body.includes('functionResponse') && body.includes('canonical_receipt_sha256');
    }), 'Native Gemini did not receive a canonical Ability receipt.');
    assert.equal((await command(f, 'validator-bind', reviewCache)).code, 0);
    await mkdir(join(f.workspace, '.muzzle', 'workflows'), { recursive: true });
    const productStart = requests.length;
    const product = await command(f, 'headless', 'Inspect Muzzle with call-real-kujo-product.');
    assert.equal(product.code, 0, product.out + product.err);
    assert.ok(requests.slice(productStart).some(request => {
      const body = JSON.stringify(request);
      return body.includes('kujo.gemini.product-receipt/v1') && body.includes('kujo.gemini.muzzle.workflows.count');
    }), 'Native Gemini did not receive a Muzzle product receipt.');
    const ledger = join(f.workspace, '.runledger', 'runs');
    await mkdir(ledger, { recursive: true });
    await writeFile(join(ledger, 'fixture-ledger-run.json'), JSON.stringify({ id: 'fixture-ledger-run', status: 'partial' }));
    const historyStart = requests.length;
    const history = await command(f, 'headless', '/kujo:history call-real-kujo-history');
    assert.equal(history.code, 0, history.out + history.err);
    assert.ok(requests.slice(historyStart).some(request => {
      const body = JSON.stringify(request);
      return body.includes('functionResponse') && body.includes('fixture-ledger-run') && body.includes('recorded_status');
    }), 'Native Gemini did not receive RunLedger history evidence.');
    if (delegateModel) {
      await writeFile(join(f.workspace, 'delegate.json'), JSON.stringify({
        agent_id: 'chain.code-reviewer', model: delegateModel,
        task: { objective: 'Return a concise advisory review of a README typo. Do not propose code changes.' }
      }));
      const plan = await command(f, 'delegate-plan', 'delegate.json');
      assert.equal(plan.code, 0, JSON.stringify(plan));
      delegatedArguments = { plan_sha256: plan.json.plan_sha256 };
      assert.equal((await command(f, 'delegate-authorize', 'delegate.json', delegatedArguments.plan_sha256)).code, 0);
      const start = requests.length;
      const result = await command(f, 'headless', 'Run the approved call-local-kujo-delegate plan.');
      assert.equal(result.code, 0, result.out + result.err);
      assert.ok(requests.slice(start).some(request => {
        const body = JSON.stringify(request);
        return body.includes('functionResponse') && body.includes('kujo.gemini.delegated-model/v1') && body.includes(delegateModel);
      }), 'Native Gemini did not receive a live local Ollama receipt.');
    }
    if (workcellSocket && workcellImage) {
      const docker = await run('docker', ['context', 'create', 'workcell-fixture', '--docker', 'host=' + workcellSocket], f);
      assert.equal(docker.code, 0, docker.err);
      const revision = await run('/usr/bin/git', ['rev-parse', 'HEAD'], f);
      assert.equal(revision.code, 0, revision.err);
      const id = 'kujo.gemini.workcell.run';
      await writeFile(join(f.workspace, 'isolated.json'), JSON.stringify({
        source_commit: revision.out.trim(), docker_context: 'workcell-fixture', image: workcellImage,
        input: { command: ['node', '--version'] }
      }));
      const plan = await command(f, 'isolated-plan', id, 'isolated.json');
      assert.equal(plan.code, 0, JSON.stringify(plan));
      isolatedArguments = { id, plan_sha256: plan.json.plan_sha256 };
      assert.equal((await command(f, 'isolated-authorize', id, 'isolated.json', isolatedArguments.plan_sha256)).code, 0);
      const workcellStart = requests.length;
      const isolatedResult = await command(f, 'headless', 'Execute the approved call-real-kujo-workcell plan.');
      assert.equal(isolatedResult.code, 0, isolatedResult.out + isolatedResult.err);
      assert.ok(requests.slice(workcellStart).some(request => {
        const body = JSON.stringify(request);
        return body.includes('functionResponse') && body.includes('verified_manifest_sha256') &&
          body.includes('workcell-run-summary/v1') && body.includes('completed');
      }), 'Native Gemini did not receive completed Workcell evidence.');
    }
  }

  const manifestPath = join(source, 'gemini-extension.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const [major, minor, patch] = manifest.version.split('.').map(Number);
  manifest.version = [major, minor, patch + 1].join('.');
  await writeFile(manifestPath, JSON.stringify(manifest));
  const update = await run(gemini, ['extensions', 'update', 'kujo-gemini-cli'], f, 'y\n');
  assert.equal(update.code, 0, update.out + update.err);
  const upgraded = await run(gemini, ['extensions', 'list'], f);
  assert.ok((upgraded.out + upgraded.err).includes(`kujo-gemini-cli (${manifest.version})`));
  const uninstall = await run(gemini, ['extensions', 'uninstall', 'kujo-gemini-cli'], f);
  assert.equal(uninstall.code, 0, uninstall.out + uninstall.err);
  assert.equal((await command(f, 'inspect', passed.json.receipt_id)).code, 0);
});
