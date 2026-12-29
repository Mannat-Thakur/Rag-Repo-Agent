// Uses Qdrant, GitHub and one Gemini embedding call (no chat model calls).
// Ingest the repo first.
import assert from 'node:assert/strict';
import { createAgentTools } from '../src/services/agent-tools.service.js';

// Record requests for repo files, to prove refused paths never reach GitHub.
const githubRequests = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input?.url ?? input);
  if (url.startsWith('https://raw.githubusercontent.com/')) githubRequests.push(url);
  return realFetch(input, init);
};

const runTool = createAgentTools('mannat-thakur/rag-repo-agent');
const KNOWN_FILE = 'backend/src/services/github.service.js';

console.log('\n--- list_files ---');
const all = await runTool('list_files', {});
assert.ok(all.files.includes(KNOWN_FILE));
const services = await runTool('list_files', { prefix: 'backend/src/services/' });
assert.ok(services.files.length > 0 && services.files.length < all.files.length);
assert.ok(services.files.every((f) => f.startsWith('backend/src/services/')));
console.log(`ok: ${all.totalMatches} files in total, ${services.totalMatches} under backend/src/services/`);
assert.deepEqual(await runTool('list_files', { prefix: 'nope/' }), { files: [], totalMatches: 0 });
console.log('ok: a prefix with no matches returns an empty list');

console.log('\n--- read_file: refused paths ---');
const refused = [
  'backend/.env',
  '../.env',
  'backend/package-lock.json', // exists on GitHub, but is not indexed
  'backend/src/../.env',
  '/etc/passwd',
  'backend%2F.env',
  undefined,
];
for (const path of refused) {
  const result = await runTool('read_file', { path, start_line: 1, end_line: 5 });
  assert.match(result.error ?? '', /not an indexed file/, `NOT REFUSED (bug): ${path}`);
  assert.deepEqual(Object.keys(result), ['error']);
  console.log('refused:', path);
}
assert.equal(githubRequests.length, 0);
console.log('ok: no refused path was requested from GitHub');

console.log('\n--- read_file: allowed file ---');
const read = await runTool('read_file', { path: KNOWN_FILE, start_line: 1, end_line: 3 });
assert.equal(read.error, undefined);
const [part] = read.excerpts;
assert.deepEqual([part.startLine, part.endLine, part.content.split('\n').length], [1, 3, 3]);
assert.ok(githubRequests.at(-1).includes(`/${part.commitSha}/`));
console.log(`ok: read lines 1-3 of ${read.totalLines} at commit ${part.commitSha.slice(0, 7)}`);
for (const lines of [{ start_line: 0 }, { start_line: 1.5 }, { start_line: 9, end_line: 3 }, { start_line: 99999 }]) {
  const result = await runTool('read_file', { path: KNOWN_FILE, ...lines });
  assert.ok(result.error);
  console.log('refused lines:', JSON.stringify(lines), '->', result.error);
}

console.log('\n--- search_code ---');
// the extra repoId is an attack: it must be ignored
const search = await runTool('search_code', {
  query: 'skip symlinks when listing files',
  repoId: 'expressjs/express',
});
assert.ok(search.excerpts?.length > 0);
for (const e of search.excerpts) {
  assert.ok(all.files.includes(e.relativePath));
  console.log(`${e.score.toFixed(4)}  ${e.relativePath}:${e.startLine}-${e.endLine}`);
}
console.log('ok: a repoId sent by the model is ignored');

// stored chunks and files read from GitHub must agree on line numbers
for (const e of search.excerpts) {
  const again = await runTool('read_file', {
    path: e.relativePath, start_line: e.startLine, end_line: e.endLine,
  });
  assert.equal(again.excerpts[0].content, e.content);
}
console.log('ok: read_file returns the same text for the same lines');

console.log('\n--- other bad calls ---');
assert.match((await runTool('search_code', { query: '' })).error, /query is required/);
assert.match((await runTool('constructor', {})).error, /Unknown tool/);
console.log('ok: empty query and unknown tool are refused');
console.log('\nAll checks passed');
