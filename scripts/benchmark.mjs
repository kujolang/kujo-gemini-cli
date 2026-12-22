import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const host = fileURLToPath(new URL('../src/host.mjs', import.meta.url));
const home = await mkdtemp(join(tmpdir(), 'kujo-gemini-bench-'));
const cwd = join(home, 'workspace');
const count = 9;
const content = 'reviewed benchmark fixture\n';
const digest = createHash('sha256').update(content).digest('hex');
const env = { HOME: home, PATH: process.env.PATH };

function run(args) {
  const start = performance.now();
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Benchmark subprocess failed: ' + result.stdout);
  return { elapsed: performance.now() - start, stdout: result.stdout };
}

function measure(args) {
  const times = [];
  let stdout;
  for (let i = 0; i < count; i++) {
    const invocation = run(args);
    times.push(invocation.elapsed);
    stdout = invocation.stdout;
  }
  times.sort((a, b) => a - b);
  return { p50_ms: Number(times[4].toFixed(1)), slowest_ms: Number(times[8].toFixed(1)), stdout };
}

try {
  await mkdir(cwd);
  await writeFile(join(cwd, 'result.txt'), content);
  run([host, 'authorize', 'result.txt', digest]);
  const baseline = measure(['-e', '']);
  const doctor = measure([host, 'doctor']);
  const verification = measure([host, 'verify']);
  const { receipt, receipt_id } = JSON.parse(verification.stdout);
  const evidence = await stat(join(home, '.kujo-gemini-cli', 'receipts', receipt.workspace_id, receipt_id + '.json'));
  console.log(JSON.stringify({
    platform: platform(), arch: arch(), kernel: release(), cpu: cpus()[0].model,
    node: process.version, kujo: '1.11.0', samples_per_case: count,
    empty_node: { p50_ms: baseline.p50_ms, slowest_ms: baseline.slowest_ms },
    doctor: { p50_ms: doctor.p50_ms, slowest_ms: doctor.slowest_ms },
    artifact_check: { p50_ms: verification.p50_ms, slowest_ms: verification.slowest_ms },
    receipt_bytes: evidence.size
  }, null, 2));
} finally {
  await rm(home, { recursive: true, force: true });
}
