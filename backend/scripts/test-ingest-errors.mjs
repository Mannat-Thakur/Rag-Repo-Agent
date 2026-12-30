// Offline: clone and embedding are faked, so no network or Gemini calls.
// Run with: node --experimental-test-module-mocks scripts/test-ingest-errors.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { config } from '../src/config/env.js';
import { listRelevantFiles } from '../src/services/github.service.js';

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('ok:', name);
  } catch (err) {
    failures += 1;
    console.log('FAILED:', name, '->', err.message.split('\n')[0]);
  }
}

// 1) .mjs and .cjs files are picked up (real file filter, temp folder)
await check('.mjs and .cjs are listed, .png is not', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-test-'));
  try {
    for (const name of ['a.mjs', 'b.cjs', 'c.png']) await fs.writeFile(path.join(dir, name), 'x');
    const names = (await listRelevantFiles(dir)).map((f) => f.relativePath).sort();
    assert.deepEqual(names, ['a.mjs', 'b.cjs']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// 2) every user-facing failure is an IngestError with its real message
let fakeFiles = [];
let fakeChunks = [];
mock.module('../src/services/github.service.js', {
  namedExports: {
    cloneRepo: async () => 'fake-clone',
    getHeadSha: async () => 'fake-sha',
    listRelevantFiles: async () => fakeFiles,
    cleanupClone: async () => {},
  },
});
mock.module('../src/services/chunking.service.js', {
  namedExports: { chunkFile: async () => fakeChunks },
});
mock.module('../src/services/embedding.service.js', {
  namedExports: {
    embedDocuments: async () => {
      throw new Error('embedding must not be reached');
    },
  },
});
const { ingestRepo, parseRepoUrl, IngestError } = await import('../src/services/ingest.service.js');

const expectIngestError = (message) => (err) => {
  assert.match(err.message, message);
  assert.ok(err instanceof IngestError, `plain Error: ${err.message}`);
  return true;
};
const ingest = () => ingestRepo('https://github.com/fake/repo');

await check('non-GitHub URL', () =>
  assert.throws(() => parseRepoUrl('https://example.com/a/b'), expectIngestError(/Only public/)));
await check('invalid repo name', () =>
  assert.throws(() => parseRepoUrl('https://github.com/../x'), expectIngestError(/Invalid repository/)));
await check('no ingestible files', () =>
  assert.rejects(ingest(), expectIngestError(/No ingestible files/)));

fakeFiles = Array(501).fill({});
await check('too many files', () =>
  assert.rejects(ingest(), expectIngestError(/501 files \(limit 500\)/)));

fakeFiles = [{}];
const tooMany = config.maxChunksPerRepo + 1;
fakeChunks = Array.from({ length: tooMany }, () => ({ content: 'x', metadata: {} }));
// the fake embedding throws a plain Error, so this also proves it was not reached
await check(`too many chunks (limit ${config.maxChunksPerRepo})`, () =>
  assert.rejects(
    ingest(),
    expectIngestError(new RegExp(`${tooMany} chunks \\(limit ${tooMany - 1}\\)`)),
  ));

console.log(failures === 0 ? 'All checks passed' : `${failures} checks failed`);
process.exitCode = failures === 0 ? 0 : 1;
