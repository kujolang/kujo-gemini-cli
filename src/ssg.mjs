import { constants } from 'node:fs';
import { lstat, open, readFile, readdir, realpath } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { boundProductSource } from './validators.mjs';

const actions = new Map([
  ['kujo.ssg.content.list', ['source-list', []]],
  ['kujo.ssg.content.validate', ['source-validate', []]],
  ['kujo.ssg.output.inspect', ['output-inspect', ['output']]],
  ['kujo.ssg.output.compare', ['output-compare', ['left', 'right']]],
  ['kujo.ssg.deployment.readiness', ['readiness', ['output']]],
  ['kujo.ssg.site.validate', ['validate', ['output']]],
  ['kujo.ssg.site.inspect', ['site', []]],
  ['kujo.ssg.artifact.export', ['export', ['output', 'artifact']]]
]);
export const ssgIds = [...actions.keys()];
const fail = (code, message) => ({ ok: false, code, message });
const safePath = value => typeof value === 'string' && value.length >= 1 && value.length <= 1024 &&
  !/[\x00-\x1f\x7f\\:]/.test(value) && value.split('/').every(part => part && !['.', '..', '.git'].includes(part.toLowerCase()));

async function canonicalDefinitions(source, workspace) {
  const folder = join(workspace, 'abilities');
  if (await realpath(folder) !== folder) throw Error('Unsafe SSG contract path');
  for (const name of await readdir(join(source, 'abilities'))) {
    if (!/^kujo\.ssg\..+\.json$/.test(name)) continue;
    const filePath = join(folder, name);
    const expected = await readFile(join(source, 'abilities', name));
    if (!(await lstat(filePath)).isFile()) throw Error('Invalid SSG definition');
    const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size !== expected.length || !(await file.readFile()).equals(expected)) {
        throw Error('SSG definitions differ from pinned source');
      }
    } finally { await file.close(); }
  }
}

export async function ssg(id, input, operator, context, host) {
  const action = actions.get(id);
  if (!action || !input || typeof input !== 'object' || Array.isArray(input)) return fail('invalid_input', 'Select a supported SSG Ability and JSON object.');
  const [command, parameters] = action;
  const keys = Object.keys(input);
  if (keys.length !== parameters.length || keys.some(key => !parameters.includes(key)) ||
      parameters.some(parameter => !safePath(input[parameter]))) return fail('invalid_input', 'Use the documented contained SSG paths.');
  if (command === 'export' && !operator) return fail('approval_required', 'Use ssg-export from the operator terminal.');
  const source = await boundProductSource(context, host.directory, 'ssg', host.signal);
  if (!source.ok) return source;
  const options = { cwd: context.workspace, timeout: 18000, limit: 196608, signal: host.signal };
  const args = parameters.map(name => input[name]);
  const helper = join(source.root, 'scripts/ability-inspect.py');
  let report;
  if (command === 'site') {
    const ability = await boundProductSource(context, host.directory, 'ability', host.signal);
    if (!ability.ok) return ability;
    try { await canonicalDefinitions(source.root, context.workspace); }
    catch { return fail('ssg_definitions_unavailable', 'Use a workspace with the pinned SSG Ability definitions.'); }
    const result = await host.worker(host.runtime, ['run', '--interpreter', '--isolated-imports', '--untrusted',
      '--allow-fs-read', '--allow-clock', '--allow-random', join(host.extension, 'src/ssg.kujo')], {
      ...options, env: { KUJO_MODULE_PATH: [source.root, ability.root].join(delimiter) },
      stdin: JSON.stringify({ workspace: context.workspace, runtime: host.runtime })
    });
    try { report = JSON.parse(result.stdout); } catch {}
    if (result.code !== 0 || !report?.ok) return fail(result.reason ?? 'ssg_unconfirmed', 'SSG site inspection did not complete.');
    return { ok: true, result: report.result, canonical_receipt_id: report.receipt_id, source_revision: source.revision };
  }
  const upstream = await host.worker('/usr/bin/python3', ['-I', '-B', helper,
    command === 'validate' ? 'output-inspect' : command, ...args], options);
  try { report = JSON.parse(upstream.stdout); } catch {}
  if (upstream.code !== 0 || !report || typeof report.operation !== 'string') {
    return fail(upstream.reason ?? 'ssg_unconfirmed', 'SSG rejected the input or its trusted helper is unavailable.');
  }
  if (command === 'validate') {
    const checked = await host.worker('/bin/bash', ['--noprofile', '--norc',
      join(source.root, 'scripts/validate-generated-output.sh'), './' + input.output], {
      ...options, env: { PATH: '/usr/bin:/bin' }
    });
    if (checked.reason || ![0, 1].includes(checked.code)) return fail(checked.reason ?? 'ssg_unconfirmed', 'SSG output validation did not complete.');
    report = { valid: checked.code === 0, output: input.output };
  }
  return { ok: true, result: report, source_revision: source.revision };
}
