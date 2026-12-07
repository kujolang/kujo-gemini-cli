import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readIsolatedPlan } from './isolated.mjs';
import { boundProductSource } from './validators.mjs';

const registry = JSON.parse(await readFile(new URL('../catalog/agents.json', import.meta.url)));
const contracts = JSON.parse(await readFile(new URL('../catalog/agent-contracts.json', import.meta.url)));
const fail = (code, message) => ({ ok: false, code, message });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function delegationPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || Object.keys(plan).sort().join(',') !== 'agent_id,model,task' ||
      typeof plan.agent_id !== 'string' || !Object.hasOwn(contracts, plan.agent_id) ||
      typeof plan.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*:[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(plan.model) ||
      /cloud|remote/i.test(plan.model) ||
      !plan.task || typeof plan.task !== 'object' || Array.isArray(plan.task)) return false;
  const grant = contracts[plan.agent_id].manifest.permissions;
  return ['OBSERVE', 'PROPOSE'].includes(grant.maximum);
}

const records = context => [context.state, join(context.state, 'agent-runs'), join(context.state, 'agent-runs', context.workspace_id)];

export async function delegate(mode, input, context, host) {
  if (mode === 'replay') {
    if (typeof input.id !== 'string' || !/^[a-f0-9]{64}$/.test(input.id)) return fail('invalid_input', 'Use a delegation receipt SHA-256.');
    try {
      const paths = records(context);
      for (const path of paths) await host.directory(path, false);
      const file = await open(join(paths.at(-1), input.id + '.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let receipt;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 24000) throw Error('Invalid receipt');
        const buf = Buffer.alloc(stat.size + 1);
        const { bytesRead } = await file.read(buf);
        const raw = buf.subarray(0, bytesRead);
        if (sha(raw) !== input.id) throw Error('Receipt digest mismatch');
        receipt = JSON.parse(raw);
      } finally { await file.close(); }
      if (receipt.schema !== 'kujo.gemini.delegated-model/v1' || receipt.workspace_id !== context.workspace_id ||
          sha(receipt.response_text) !== receipt.response_sha256) throw Error('Wrong scope or response digest');
      return { ok: true, receipt_id: input.id, replay_mode: 'recorded_response', live_inference: false, receipt };
    } catch { return fail('receipt_unavailable', 'No intact delegation receipt exists in this workspace.'); }
  }
  let reviewed;
  try { reviewed = await readIsolatedPlan(context.workspace, input.file); } catch {}
  if (!reviewed || !delegationPlan(reviewed.plan)) return fail('invalid_input', 'Select a canonical read-only or advisory role and an installed local model.');
  const { plan, digest } = reviewed;
  if (mode === 'plan') return { ok: true, plan_sha256: digest, agent_id: plan.agent_id, model: plan.model, provider: 'ollama', tool_access: 'none' };
  if (input.digest !== digest) return fail('approval_required', 'Supply the exact digest of the reviewed delegation plan.');
  const [agentSource, product] = await Promise.all([
    boundProductSource(context, host.directory, 'kujo-agents', host.signal), boundProductSource(context, host.directory, 'ollama', host.signal)
  ]);
  if (!agentSource.ok) return agentSource;
  if (!product.ok) return product;
  const role = registry.agents.find(agent => agent.id === plan.agent_id);
  const contract = contracts[role.id];
  const checked = await host.validate(role.id, plan.task);
  if (!checked.validation?.valid) return fail('invalid_input', 'The task fails the canonical agent input schema.');
  const taskScan = await host.scan(JSON.stringify(plan.task));
  if (taskScan.validation?.detections !== 0) return fail('delegation_input_held', 'The local task did not pass the canonical Redact check.');
  const instructions = await readFile(join(agentSource.root, role.path, 'AGENT.md'), 'utf8');
  const result = await host.worker(host.runtime, ['run', '--interpreter', '--isolated-imports', '--untrusted',
    '--allow-net-client', join(host.extension, 'src/ollama-delegate.kujo')], {
    cwd: host.extension, env: { KUJO_MODULE_PATH: product.root, KUJO_ALLOW_PRIVATE_NETWORK_DESTINATIONS: '1' },
    timeout: 230000, limit: 24000,
    signal: host.signal, stdin: JSON.stringify({ model: plan.model, task: plan.task, instructions, output_schema: contract.output_schema })
  });
  if (result.reason) return fail(result.reason, 'The local delegation did not complete.');
  let response;
  try { response = JSON.parse(result.stdout); } catch {}
  if (!response?.ok || result.code !== 0) return fail(response?.code ?? 'delegation_unconfirmed', 'The local model or agent output was not confirmed.');
  const responseScan = await host.scan(response.response_text);
  if (responseScan.validation?.detections !== 0) return fail('delegation_output_held', 'The local response did not pass the canonical Redact check.');
  const receipt = { schema: 'kujo.gemini.delegated-model/v1', workspace_id: context.workspace_id,
    run_id: randomUUID(), plan_sha256: digest, agent_id: role.id, agent_revision: agentSource.revision,
    provider: 'ollama', provider_revision: product.revision, model: plan.model, tool_access: 'none',
    response_sha256: sha(response.response_text), response_text: response.response_text, output: response.output };
  for (const key of ['input_tokens', 'output_tokens']) {
    if (Number.isSafeInteger(response[key]) && response[key] >= 0) receipt[key] = response[key];
  }
  try {
    const bytes = JSON.stringify(receipt) + '\n';
    const receipt_id = sha(bytes);
    const paths = records(context);
    for (const path of paths) await host.directory(path, true);
    await writeFile(join(paths.at(-1), receipt_id + '.json'), bytes, { flag: 'wx', mode: 0o600 });
    return { ok: true, receipt_id, receipt };
  } catch { return fail('evidence_unavailable', 'The delegated response could not be retained.'); }
}
