import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir } from 'node:fs/promises';
import { join } from 'node:path';

function fileIdentity(info) {
  return [info.dev, info.ino, info.size, info.mode, info.mtimeNs, info.ctimeNs].join(':');
}

async function hashFile(path, reserve, signal) {
  signal?.throwIfAborted();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Invalid pinned file');
    const size = Number(before.size);
    reserve(size);
    const buffer = Buffer.allocUnsafe(Math.min(size, 65536));
    const hash = createHash('sha256');
    for (let offset = 0; offset < size;) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (!bytesRead) throw Error('File changed');
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    if (fileIdentity(before) !== fileIdentity(await file.stat({ bigint: true }))) throw Error('File changed');
    return hash.digest('hex');
  } finally { await file.close(); }
}

export async function measureSourceTree(root, limits, signal) {
  const folders = [''];
  const records = [];
  const batch = [];
  let entries = 0;
  let files = 0;
  let bytes = 0;
  function reserve(size) {
    if (size > limits.bytes - bytes) throw Error('Pinned source byte limit');
    bytes += size;
  }
  async function flush() {
    const results = await Promise.allSettled(batch.map(async name => ({
      path: Buffer.from(name), digest: await hashFile(join(root, name), reserve, signal)
    })));
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      records.push(result.value);
    }
    batch.length = 0;
  }
  while (folders.length) {
    signal?.throwIfAborted();
    const prefix = folders.pop();
    const physical = join(root, prefix);
    if (!(await lstat(physical)).isDirectory()) throw Error('Invalid pinned directory');
    for await (const entry of await opendir(physical)) {
      signal?.throwIfAborted();
      if (++entries > limits.entries || entry.name.includes('\ufffd')) throw Error('Source entry limit');
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        folders.push(name + '/');
      } else {
        if (!entry.isFile() || ++files > limits.files) throw Error('Invalid pinned entry');
        batch.push(name);
        if (batch.length === 8) await flush();
      }
    }
  }
  if (batch.length) await flush();
  const hash = createHash('sha256');
  records.sort((a, b) => Buffer.compare(a.path, b.path));
  for (const { path, digest } of records) hash.update(path).update('\0').update(digest).update('\n');
  return { tree_files: records.length, tree_bytes: bytes, tree_sha256: hash.digest('hex') };
}

export async function verifySourceTree(root, pin, signal) {
  try {
    const tree = await measureSourceTree(root, { entries: pin.tree_files * 4, files: pin.tree_files, bytes: pin.tree_bytes }, signal);
    return tree.tree_sha256 === pin.tree_sha256 && tree.tree_files === pin.tree_files && tree.tree_bytes === pin.tree_bytes;
  } catch { return false; }
}
