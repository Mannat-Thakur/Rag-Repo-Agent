// Offline: works in a temporary folder, never in tmp/cloned-repos.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'clone-cleanup-test-'));
process.env.TMP_CLONE_DIR = root;
const { deleteOldClones } = await import('../src/services/github.service.js');

// one process that is running, and one that has ended
const running = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
const ended = spawn(process.execPath, ['-e', '']);
await once(ended, 'exit');

async function makeDir(name, ageHours) {
  const dir = path.join(root, name);
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await fs.writeFile(path.join(dir, '.git', 'object'), 'x', { mode: 0o444 }); // Git's files are read-only
  const time = new Date(Date.now() - ageHours * 60 * 60 * 1000);
  await fs.utimes(dir, time, time);
}

try {
  const cases = [
    // [folder, age in hours, should be deleted, description]
    [`${ended.pid}-${randomUUID()}`, 25, true, 'old, its process has ended'],
    [randomUUID(), 25, true, 'old, from before folders had a process id'],
    [`${process.pid}-${randomUUID()}`, 25, true, 'old, a reused process id'],
    [`${running.pid}-${randomUUID()}`, 25, false, 'old, but its process is running'],
    [`${ended.pid}-${randomUUID()}`, 23, false, 'under 24 hours old'],
    ['my-notes', 25, false, 'old, but not one of our clones'],
  ];
  for (const [name, age] of cases) await makeDir(name, age);

  assert.equal(await deleteOldClones(), 3);
  const left = await fs.readdir(root);
  for (const [name, , deleted, description] of cases) {
    assert.equal(left.includes(name), !deleted, description);
    console.log(`ok: ${deleted ? 'deleted' : 'kept   '} - ${description}`);
  }

  await fs.rm(root, { recursive: true, force: true });
  assert.equal(await deleteOldClones(), 0);
  console.log('ok: a missing folder is not an error');
  console.log('\nAll checks passed');
} finally {
  running.kill();
  await fs.rm(root, { recursive: true, force: true });
}
