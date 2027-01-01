// Real Qdrant with a temporary repoId, fake clone and fake embeddings: no Gemini calls.
// Run with: node --experimental-test-module-mocks scripts/test-reingest.mjs
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { listRelevantFiles } from '../src/services/github.service.ts';
import {
  deleteRepoVectors, getIndexedFiles, getStoredVectors, searchChunks,
} from '../src/services/vectorstore.service.ts';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'reingest-test-'));
let files = {}; // the current content of the fake repo
let commit = 0;
let embedded = []; // texts sent to the fake Gemini
let failEmbedding = false;

// A different, repeatable vector for each text
function vectorFor(text) {
  const vector = Array(3072).fill(0);
  vector[createHash('sha256').update(text).digest().readUInt16BE(0) % 3072] = 1;
  return vector;
}

mock.module('../src/services/github.service.ts', {
  namedExports: {
    listRelevantFiles, // the real one
    cloneRepo: async () => {
      const dir = path.join(tmp, randomUUID());
      await fs.mkdir(dir);
      for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text);
      return dir;
    },
    getHeadSha: async () => `commit-${++commit}`,
    cleanupClone: (dir) => fs.rm(dir, { recursive: true, force: true }),
  },
});
mock.module('../src/services/embedding.service.ts', {
  namedExports: {
    embedDocuments: async (texts, onEmbedded) => {
      if (failEmbedding) throw new Error('embedding failed');
      onEmbedded(texts.length, 0);
      embedded.push(...texts);
      return texts.map(vectorFor);
    },
  },
});
const { ingestRepo } = await import('../src/services/ingest.service.ts');

const logs = [];
const realLog = console.log;
console.log = (line) => logs.push(line);
const ok = (text) => realLog('ok:', text);

const repoIds = [`reingest-test/${randomUUID()}`, `reingest-test/${randomUUID()}`];
let progress = []; // everything the ingestion reported
async function ingest(repoId = repoIds[0]) {
  embedded = [];
  progress = [];
  logs.length = 0;
  return ingestRepo(`https://github.com/${repoId}`, (p) => progress.push(p));
}
const stored = async (repoId = repoIds[0]) => [...(await getIndexedFiles(repoId))].sort();
const count = async () => (await searchChunks(repoIds[0], vectorFor('any'), 100)).length;

try {
  files = { 'a.md': 'text A', 'b.md': 'text B', 'c.md': 'text C', 'copy.md': 'text A' };
  await ingest();
  assert.deepEqual(embedded.sort(), ['text A', 'text B', 'text C']);
  assert.match(logs[0], /reused 0\/4 chunks, embedding 3$/);
  assert.equal(await count(), 4);
  ok('first time: everything is embedded, identical text only once');

  assert.deepEqual([...new Set(progress.map((p) => p.stage))],
    ['cloning', 'filtering', 'chunking', 'embedding', 'storing', 'done']);
  assert.deepEqual([progress[0].files, progress[0].chunks], [null, null]);
  const { files: fileCount, chunks, chunksToEmbed, embeddedChunks } = progress.at(-1);
  assert.deepEqual([fileCount, chunks, chunksToEmbed, embeddedChunks], [4, 4, 3, 3]);
  ok('progress: all stages in order, 4 files, 4 pieces, 3 of 3 embedded');

  await ingest();
  assert.deepEqual(embedded, []);
  assert.match(logs[0], /reused 4\/4 chunks, embedding 0$/);
  assert.equal(await count(), 4); // replaced, not duplicated
  assert.deepEqual((await stored()).map(([, sha]) => sha), Array(4).fill('commit-2'));
  ok('no changes: nothing is embedded, and links point to the new commit');

  // b changed, c deleted, d added, copy renamed, a moved down two lines
  files = { 'a.md': '\n\ntext A', 'b.md': 'text B2', 'd.md': 'text D', 'renamed.md': 'text A' };
  await ingest();
  assert.deepEqual(embedded.sort(), ['text B2', 'text D']);
  assert.match(logs[0], /reused 2\/4 chunks, embedding 2$/);
  assert.deepEqual((await stored()).map(([name]) => name), ['a.md', 'b.md', 'd.md', 'renamed.md']);
  assert.equal(await count(), 4);
  ok(`changes: only new text is embedded. Log: "${logs[0].split(': ')[1]}"`);

  const found = await searchChunks(repoIds[0], vectorFor('text A'), 2);
  assert.ok(found.every((r) => r.content === 'text A' && r.score > 0.999));
  assert.equal(found.find((r) => r.relativePath === 'a.md').startLine, 3);
  ok('reused vectors still find the right text, with updated line numbers');

  files = { ...files, 'e.md': 'text E' };
  failEmbedding = true;
  await assert.rejects(ingest(), /embedding failed/);
  failEmbedding = false;
  assert.equal(await count(), 4);
  ok('a failed ingestion keeps the old chunks');

  await ingest(repoIds[1]);
  assert.match(logs[0], /reused 0\/5/);
  assert.equal((await getStoredVectors(repoIds[1], ['text A'])).size, 1);
  assert.equal(await count(), 4);
  ok('another repo with the same text shares nothing');

  realLog('\nAll checks passed');
} finally {
  for (const repoId of repoIds) await deleteRepoVectors(repoId);
  await fs.rm(tmp, { recursive: true, force: true });
}
