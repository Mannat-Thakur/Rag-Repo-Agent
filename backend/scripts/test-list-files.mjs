// Read-only: queries Qdrant, makes no Gemini calls. Ingest the repo first.
import assert from 'node:assert/strict';
import { listRepoFiles } from '../src/services/vectorstore.service.js';

const repoId = 'mannat-thakur/rag-repo-agent';

const files = await listRepoFiles(repoId);
console.log(`${files.length} files indexed for ${repoId}:`);
for (const file of files) console.log(' -', file);

assert.ok(files.includes('backend/src/services/github.service.js'), 'expected file is missing');
assert.equal(new Set(files).size, files.length, 'paths must be unique');
console.log('ok: known file present, no duplicates');

// a tiny page size forces several requests; the result must not change
assert.deepEqual(await listRepoFiles(repoId, 10), files);
console.log('ok: pagination returns the same list');

assert.deepEqual(await listRepoFiles('nobody/not-indexed'), []);
console.log('ok: unknown repo returns an empty list');
