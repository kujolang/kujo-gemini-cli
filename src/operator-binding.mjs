import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';

export async function readBinding(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 4096 || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
      throw Error('Private operator binding required');
    }
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead > 4096) throw Error('Operator binding is oversized');
    return JSON.parse(bytes.subarray(0, bytesRead));
  } finally { await file.close(); }
}

export async function writeBinding(path, value) {
  const temp = path + '.' + randomUUID();
  await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  try { await rename(temp, path); }
  finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
