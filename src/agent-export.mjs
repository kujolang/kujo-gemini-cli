import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { boundProductSource } from './validators.mjs';

const files = ['AGENT.md', 'SKILL.md', 'manifest.json', 'input.schema.json', 'output.schema.json'];
const registry = JSON.parse(await readFile(new URL('../catalog/agents.json', import.meta.url)));
const fail = (code, message) => ({ ok: false, code, message });

export async function exportAgents(selection, context, directory, signal) {
  const agents = registry.agents.filter(agent =>
    selection === 'all' || selection === agent.id || selection === 'team.' + agent.package);
  if (!agents.length) return fail('invalid_input', 'Select an exact agent ID, team ID, or all.');
  const source = await boundProductSource(context, directory, 'kujo-agents', signal);
  if (!source.ok) return source;
  const parent = join(context.state, 'agent-packs');
  const workspace = join(parent, context.workspace_id);
  const exportId = randomUUID();
  const output = join(workspace, exportId);
  try {
    for (const path of [parent, workspace]) await directory(path, true);
    await mkdir(output, { mode: 0o700 });
    const records = [];
    const retain = async (sourcePath, destinationPath) => {
      const bytes = await readFile(join(source.root, sourcePath));
      await writeFile(join(output, destinationPath), bytes, { flag: 'wx', mode: 0o600 });
      records.push({ path: destinationPath, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
    };
    await mkdir(join(output, 'schemas'), { mode: 0o700 });
    for (const name of await readdir(join(source.root, 'schemas'))) {
      if (name.endsWith('.schema.json')) await retain('schemas/' + name, 'schemas/' + name);
    }
    for (const agent of agents) {
      if (signal.aborted) return fail('cancelled', 'The agent export was cancelled before its manifest was written.');
      const destination = join(output, agent.id);
      await mkdir(destination, { mode: 0o700 });
      for (const file of files) {
        await retain(agent.path + '/' + file, agent.id + '/' + file);
      }
    }
    const manifest = { schema: 'kujo.gemini.agent-export/v1', workspace_id: context.workspace_id, export_id: exportId,
      source_revision: source.revision, agent_ids: agents.map(agent => agent.id), activation_authorized: false, files: records };
    const bytes = JSON.stringify(manifest) + '\n';
    await writeFile(join(output, 'manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
    return { ok: true, export_id: exportId, output, count: agents.length,
      manifest_sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch { return fail('agent_export_unconfirmed', 'The agent package export did not complete.'); }
}
