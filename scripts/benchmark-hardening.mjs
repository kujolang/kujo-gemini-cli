import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, platform, release, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [, , before, after, cache] = process.argv;
if (!before || !after || !cache) throw Error('Usage: node benchmark-hardening.mjs BEFORE AFTER SOURCE_CACHE');
const home = await mkdtemp(join(tmpdir(), 'kujo-gemini-hardening-'));
const cwd = join(home, 'workspace');
const bin = join(home, 'bin');
const env = { HOME: home, PATH: bin + delimiter + process.env.PATH };
const content = 'hardening benchmark fixture\n';
const digest = createHash('sha256').update(content).digest('hex');
const simulatedEvent = JSON.stringify({ type: 'message', content: 'x'.repeat(420) }) + '\n';
const samples = 9;
const check = (value, message) => { if (!value) throw Error(message); };

function terminal(host, ...args) {
  const output = spawnSync(process.execPath, [host, ...args], { cwd, env, encoding: 'utf8', timeout: 20000 });
  check(output.status === 0, args[0] + ' failed: ' + (output.stdout || output.error?.message));
  return JSON.parse(output.stdout);
}

async function mcp(host) {
  const child = spawn(process.execPath, [host, 'mcp'], { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  return {
    async request(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id: ++id }) + '\n');
      let deadline;
      try {
        const { value } = await Promise.race([lines.next(), new Promise((_, reject) => {
          deadline = setTimeout(() => reject(Error('MCP benchmark request timed out')), 15000);
        })]);
        const response = JSON.parse(value);
        check(response.id === id && response.result, 'Unexpected MCP response');
        return response.result;
      } finally { clearTimeout(deadline); }
    },
    close() { child.stdin.end(); child.kill(); }
  };
}

const input = { kind: 'ability', profile: 'build', query: 'dispatch', limit: 12 };
const measure = async callback => {
  const start = performance.now();
  await callback();
  return performance.now() - start;
};
const summarize = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  return { p50_ms: Number(sorted[4].toFixed(1)), slowest_ms: Number(sorted[8].toFixed(1)) };
};
try {
  await mkdir(cwd);
  await mkdir(bin);
  await writeFile(join(cwd, 'result.txt'), content);
  await writeFile(join(bin, 'gemini'), '#!' + process.execPath + '\n' + [
    "console.log(JSON.stringify({type:'init',session_id:'fixture',model:'fixture'}));",
    'process.stdout.write(' + JSON.stringify(simulatedEvent) + '.repeat(7900));',
    "console.log(JSON.stringify({type:'result',status:'success'}));"
  ].join('\n'), { mode: 0o700 });
  const targets = [];
  try {
    for (const root of [before, after].map(path => resolve(path))) {
      const host = join(root, 'src/host.mjs');
      const { sources } = JSON.parse(await readFile(join(root, 'catalog/review-dependencies.json')));
      const source = sources.dispatch;
      const sourcePath = join(resolve(cache), source.sha256);
      const { verifySourceTree } = await import(pathToFileURL(join(root, 'src/source-integrity.mjs')).href);
      const { verifiedRuntime } = await import(pathToFileURL(join(root, 'src/review.mjs')).href);
      const runtimePath = spawnSync('which', ['kujo'], { env, encoding: 'utf8' }).stdout.trim();
      check(runtimePath, 'Cannot find the pinned runtime');
      terminal(host, 'authorize', 'result.txt', digest);
      const server = await mcp(host);
      const times = {};
      const scenarios = {
        doctor: () => check(terminal(host, 'doctor').ok, 'Doctor failed'),
        artifact_check: () => check(terminal(host, 'verify').receipt.verification === 'passed', 'Artifact verification failed'),
        headless: () => {
          const { receipt } = terminal(host, 'headless', 'Benchmark verification');
          check(receipt.verification === 'passed' && receipt.agent.session_id === 'fixture' &&
            receipt.agent.completion === 'reported', 'Headless evidence changed');
        },
        catalog_discovery: async () => {
          const response = await server.request('tools/call', { name: 'kujo_discover', arguments: input });
          const result = response.structuredContent;
          check(result.ok && result.matches.length > 0, 'Discovery returned no capabilities');
          return result;
        },
        dispatch_source_integrity: async () => check(await verifySourceTree(sourcePath, source), 'Source tree did not match'),
        runtime_integrity: async () => check(await verifiedRuntime(runtimePath), 'Runtime did not match')
      };
      for (const name of Object.keys(scenarios)) times[name] = [];
      targets.push({ server, scenarios, times, source });
      await server.request('initialize', { protocolVersion: '2025-11-25' });
      for (const scenario of Object.values(scenarios)) await scenario();
    }
    const [first, second] = targets;
    check(JSON.stringify(await first.scenarios.catalog_discovery()) === JSON.stringify(await second.scenarios.catalog_discovery()), 'Discovery response changed');
    for (const scenario of Object.keys(first.scenarios)) {
      for (let i = 0; i < samples; i++) {
        for (const target of i % 2 ? [second, first] : [first, second]) {
          target.times[scenario].push(await measure(target.scenarios[scenario]));
        }
      }
    }
    const stats = target => Object.fromEntries(Object.entries(target.times).map(([key, times]) => [key, summarize(times)]));
    console.log(JSON.stringify({
      platform: platform(), kernel: release(), cpu: cpus()[0].model, node: process.version, samples,
      fixture: { gemini_message_bytes: Buffer.byteLength(simulatedEvent) * 7900,
        dispatch_source_files: first.source.tree_files, dispatch_source_bytes: first.source.tree_bytes },
      before: stats(first), after: stats(second)
    }, null, 2));
  } finally {
    for (const target of targets) target.server.close();
  }
} finally {
  await rm(home, { recursive: true, force: true });
}
