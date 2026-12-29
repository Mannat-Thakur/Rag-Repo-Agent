// Offline: no network, Gemini or Qdrant calls.
// Checks that a link inside a repo cannot expose files outside it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listRelevantFiles } from '../src/services/github.service.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'symlink-test-'));

try {
  const repo = path.join(tmp, 'repo');
  const outside = path.join(tmp, 'outside');
  await fs.mkdir(repo);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(repo, 'ok.md'), 'normal file');
  await fs.writeFile(path.join(outside, 'secret.txt'), 'fake secret');

  const link = path.join(repo, 'notes.md');
  try {
    await fs.symlink(path.join(outside, 'secret.txt'), link, 'file');
    console.log('link type: file symlink');
  } catch (err) {
    if (err.code !== 'EPERM') throw err;
    // Windows needs extra rights for file symlinks, but not for junctions
    await fs.symlink(outside, link, 'junction');
    console.log('link type: directory junction');
  }

  const files = (await listRelevantFiles(repo)).map((f) => f.relativePath);
  console.log('listed:', files);
  assert.deepEqual(files, ['ok.md'], 'only the regular file should be listed');
  console.log('ok: link skipped, regular file kept');
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
