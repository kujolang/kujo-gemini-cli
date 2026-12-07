import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { verifySourceTree } from '../src/source-integrity.mjs';
import { isAbsolute, join } from 'node:path';

const [, , root, cache] = process.argv;
if (!root || !cache || !isAbsolute(root) || !isAbsolute(cache)) {
  throw new Error('Pass the absolute Kujo checkout root and verified source cache.');
}
const lock = JSON.parse(readFileSync(new URL('../catalog/review-dependencies.json', import.meta.url), 'utf8'));
const verified = new Set();
const profiles = ['essentials', 'review', 'build', 'ship', 'full', 'custom'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sources = [];
function sourceBytes(repository, revision, path) {
  const bytes = execFileSync('git', ['-C', join(root, repository), 'show', revision + ':' + path], { maxBuffer: 4194304 });
  sources.push({ repository, revision, path, sha256: digest(bytes) });
  return bytes;
}
function source(repository, revision, path) {
  return JSON.parse(sourceBytes(repository, revision, path));
}
function emit(path, data) {
  const rows = list => '[\n' + list.map(value => '  ' + JSON.stringify(value)).join(',\n') + '\n]';
  const text = Array.isArray(data) ? rows(data) : data.abilities
    ? '{"schema":' + JSON.stringify(data.schema) + ',"abilities":' + rows(data.abilities) + '}'
    : JSON.stringify(data, null, 2);
  writeFileSync(new URL('../catalog/' + path, import.meta.url), text + '\n');
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
const byId = new Map();
const localOperations = JSON.parse(readFileSync(new URL('../catalog/native-operations.json', import.meta.url), 'utf8'));
const agentsRevision = 'b45fb845ad3b8a7c757ebeef800a5bd13fd6d1d4';
function add(definition, repository, revision, path) {
  if (definition.schema !== 'kujo.ability/v1' || !definition.id.startsWith('kujo.')) throw new Error('Unexpected Ability contract');
  const row = byId.get(definition.id) ?? { id: definition.id, title: definition.title || definition.name || definition.id, owner: definition.id.split('.')[1],
    kind: 'ability', profiles: ['full', 'custom'], version: definition.version, variants: [] };
  const sha256 = digest(JSON.stringify(stable(definition)));
  let variant = row.variants.find(item => item.sha256 === sha256);
  if (!variant) {
    variant = { sha256, definition, sources: [] };
    row.variants.push(variant);
  }
  variant.sources.push({ repository, revision, path });
  byId.set(row.id, row);
}
const foreman = 'f7544c1fabd2e08ebcf858f3915a251fc52ee48f';
const foremanPath = 'abilities/catalog.json';
for (const definition of source('kujo-foreman', foreman, foremanPath)) add(definition, 'kujo-foreman', foreman, foremanPath);
const ssg = 'e165dbc1b596ea759a2b9c2ff0b9ca988c333eea';
for (const item of source('ssg', ssg, 'abilities/registry.json').entries) {
  const path = 'abilities/' + item.definition;
  add(source('ssg', ssg, path), 'ssg', ssg, path);
}
const mcpPack = 'c03f4577bc45e78b8ca21ed495b5ba2a9701acba';
for (const file of source('mcp', mcpPack, 'packs/mcp_core/pack.json').definitions) {
  const path = 'packs/mcp_core/' + file;
  add(source('mcp', mcpPack, path), 'mcp', mcpPack, path);
}
const cmsRevision = '189438bf1a9495b1bd8af0bd904ab37f3afcec99';
const cmsPath = 'ability-pack.json';
const routesPath = 'backend/routes/abilities.kujo';
const cmsRoutes = sourceBytes('cms', cmsRevision, routesPath).toString('utf8');
const cmsContracts = {};
const routeNames = ['cms/site-info', 'content/list', 'seo/audit-summary', 'seo/update-entry', 'seo/bulk-update', 'ai/integration-status'];
const cmsIds = ['site.inspect', 'content.list', 'seo.audit', 'seo.update-entry', 'seo.bulk-update', 'integrations.inspect'];
const routes = [...cmsRoutes.matchAll(/"name": "([^"]+)", "label": "([^"]+)"[^\n]+\n\s*"input_schema": (\{[^\n]+\}),\n\s*"output_schema": (\{[^\n]+\}),/g)];
for (const item of source('cms', cmsRevision, cmsPath).definitions) {
  const route = routeNames[cmsIds.indexOf(item.id.slice('kujo.cms.'.length))];
  const [, , title, input, output] = routes.find(row => row[1] === route) ?? [];
  if (!route || !input || !output) throw new Error('CMS contract missing for ' + item.id);
  const input_schema = JSON.parse(input);
  const output_schema = JSON.parse(output);
  const product = { repository: 'cms', revision: cmsRevision, path: routesPath, sha256: digest(cmsRoutes) };
  cmsContracts[item.id] = { route, version: item.version, write: item.approval_required, permission: item.permission,
    input_schema, output_schema };
  byId.set(item.id, { id: item.id, title, owner: 'cms', kind: 'ability',
    version: item.version, profiles: ['full', 'custom'], variants: [],
    source: { repository: 'cms', revision: cmsRevision, path: cmsPath, ...item }, contract_available_from: 'product_service',
    native: { tool: 'kujo_cms', product, input_schema, output_schema,
      ...(item.approval_required ? { approval: 'request-and-apply-in-operator-terminal' } : {}) } });
}
emit('cms-contracts.json', cmsContracts);
for (const operation of localOperations) {
  const { repository, revision, path } = operation.product;
  const pin = lock.sources[repository];
  const bundledAgentSchema = repository === 'kujo-agents' && revision === agentsRevision;
  if ((!bundledAgentSchema && pin?.revision !== revision) || path.split('/').some(part => part === '..' || !part)) {
    throw new Error('Invalid local product source: ' + operation.id);
  }
  let proof;
  if (bundledAgentSchema) {
    source(repository, revision, path);
    proof = sources.at(-1);
  } else {
    const directory = join(cache, pin.sha256);
    if (!verified.has(repository)) {
      if (!await verifySourceTree(directory, pin)) throw new Error('Unverified product tree: ' + repository);
      verified.add(repository);
    }
    proof = { repository, revision, path, sha256: digest(readFileSync(join(directory, path))) };
    if (!sources.some(entry => entry.repository === repository && entry.revision === revision && entry.path === path)) sources.push(proof);
  }
  const row = byId.get(operation.id) ?? { id: operation.id, kind: 'ability', title: operation.title, owner: repository, version: '1.0.0', profiles: ['full', 'custom'], variants: [] };
  row.native = { ...operation, product: proof };
  row.profiles = [...new Set([...row.profiles, ...operation.profiles])];
  byId.set(operation.id, row);
}
const abilities = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
const agents = source('kujo-agents', agentsRevision, 'agent-registry.json');
const handoff = source('kujo-agents', agentsRevision, 'schemas/handoff.schema.json');
const agentContracts = {};
const teams = new Map();
for (const agent of agents.agents) {
  const files = ['manifest.json', 'input.schema.json', 'output.schema.json'];
  const [manifest, input_schema, output_schema] = files.map(file =>
    source('kujo-agents', agentsRevision, agent.path + '/' + file));
  if (manifest.id !== agent.id || manifest.classification.package !== agent.package) {
    throw new Error('Agent registry and manifest disagree for ' + agent.id);
  }
  agentContracts[agent.id] = { manifest, input_schema, output_schema, source: {
    repository: 'kujo-agents', revision: agentsRevision, path: agent.path, files
  } };
  if (!teams.has(agent.package)) teams.set(agent.package, []);
  teams.get(agent.package).push(agent.id);
}
const workflowsRevision = '981edc295dffa657d1f483c534e516e48fe9a872';
const workflowCatalog = 'docs/audit/workflow-catalog.json';
const workflows = source('kujo-workflows', workflowsRevision, workflowCatalog);
const packs = source('mcp', '0a9c18f0ab902936b3363853fa45f6384c24316f', 'docs/ability-pack-launch-catalog.json');
const ref = [
  ...agents.agents.map(agent => ({ id: agent.id, kind: 'agent', title: agent.name, owner: agent.package, profiles })),
  ...[...teams].map(([team, members]) => ({ id: 'team.' + team, kind: 'team', title: team, owner: 'kujo-agents', profiles,
    source: { repository: 'kujo-agents', revision: agentsRevision, path: 'agent-registry.json' }, members })),
  ...workflows.active_workflows.map(entry => ({ id: 'workflow.' + entry.id, kind: 'workflow',
    title: entry.id, owner: 'kujo-workflows', profiles, source: {
      repository: 'kujo-workflows', revision: workflowsRevision, path: workflowCatalog
    }, contract: entry })),
  ...packs.entries.map(pack => ({ id: pack.pack_id, kind: 'pack', title: pack.pack_id,
    owner: pack.source_repository, profiles, source: pack }))
];
for (const [id, title, revision] of [
  ['software-factory', 'Software Factory', '8c9d6bc'],
  ['webops-factory', 'WebOps Factory', 'b6e6f57'],
  ['publishing-house-factory', 'Publishing House Factory', '639b6c3'],
  ['product-launch-factory', 'Product Launch Factory', '6354079'],
  ['videoops-factory', 'VideoOps Factory', 'a2fa046']
]) {
  const manifest = source(id, revision, 'package.json');
  ref.push({ id, title, kind: 'factory', owner: id, profiles, source: { repository: id, revision,
    package: manifest.name, version: manifest.version } });
}
emit('abilities.json', { schema: 'kujo.gemini.ability-inventory/v1', abilities });
emit('references.json', ref);
emit('agents.json', agents);
emit('handoff-schema.json', handoff);
const contracts = Object.entries(agentContracts).map(([id, contract]) => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(contract));
writeFileSync(new URL('../catalog/agent-contracts.json', import.meta.url), '{\n' + contracts.join(',\n') + '\n}\n');
emit('catalog-sources.json', [...new Map(sources.map(entry => [
  JSON.stringify([entry.repository, entry.revision, entry.path]), entry
])).values()]);
