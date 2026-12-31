// Real PostgreSQL (a separate test database) and Redis (a temporary queue), with a
// fake agent: no Gemini or Qdrant calls.
// Start both first, from the repo root: docker compose up -d --wait
// Run with: node --experimental-test-module-mocks scripts/test-chat-sessions.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { mock } from 'node:test';
import express from 'express';
import pg from 'pg';

process.env.INGEST_QUEUE_NAME = `chat-test-${randomUUID()}`;
process.env.INGEST_RETRY_DELAY_MS = '200';
const { config } = await import('../src/config/env.ts');
config.geminiChatModel = 'fake-model';

const realUrl = new URL(config.databaseUrl);
assert.ok(['127.0.0.1', 'localhost'].includes(realUrl.hostname), 'Only run this against a local database');
const admin = new pg.Client({ connectionString: realUrl.href, connectionTimeoutMillis: 2000 });
try {
  await admin.connect();
} catch {
  console.error('Cannot reach PostgreSQL. Run "docker compose up -d --wait" in the repo root.');
  process.exit(1);
}
await admin.query('DROP DATABASE IF EXISTS rag_repo_agent_test_chats WITH (FORCE)');
await admin.query('CREATE DATABASE rag_repo_agent_test_chats');
const testUrl = new URL(realUrl);
testUrl.pathname = '/rag_repo_agent_test_chats';

// A proxy in front of PostgreSQL, so we can simulate an outage without stopping it.
let mode = 'up'; // up | down (refuses connections) | frozen (never answers)
const sockets = new Set();
const proxy = net.createServer((client) => {
  if (mode === 'down') return client.destroy();
  const upstream = net.connect(Number(realUrl.port || 5432), realUrl.hostname);
  for (const [from, to] of [[client, upstream], [upstream, client]]) {
    sockets.add(from);
    from.on('data', (data) => mode === 'up' && to.write(data));
    from.on('close', () => { sockets.delete(from); to.destroy(); });
    from.on('error', () => {});
  }
}).listen(0, '127.0.0.1');
await once(proxy, 'listening');
function setMode(next) {
  mode = next;
  if (next !== 'frozen') for (const socket of sockets) socket.destroy();
}
const proxyUrl = new URL(testUrl);
proxyUrl.host = `127.0.0.1:${proxy.address().port}`;
config.databaseUrl = proxyUrl.href;

// Fakes for everything that would use Gemini or Qdrant.
let geminiCalls = 0;
let duringAnswer = async () => {}; // lets a test change something while the agent works
mock.module('../src/services/embedding.service.ts', {
  namedExports: { embedQuery: async () => { geminiCalls += 1; return [0]; }, embedDocuments: async () => [] },
});
mock.module('../src/services/vectorstore.service.ts', {
  namedExports: {
    searchChunks: async () => [{ score: 0.9 }],
    ensureCollection() {}, deleteRepoVectors() {}, getStoredVectors() {}, upsertChunks() {}, getIndexedFiles() {},
  },
});
const SOURCES = [{ n: 1, relativePath: 'a.js', startLine: 1, endLine: 2, score: 0.9, url: 'https://x' }];
const TOOL_CALLS = [{ name: 'list_files', args: {} }];
mock.module('../src/services/agent.service.ts', {
  namedExports: {
    runAgent: async ({ question }) => {
      await duringAnswer();
      if (question === 'fail') throw new Error('agent failed');
      return { answer: `Answer to ${question} [1]`, sources: SOURCES, toolCalls: TOOL_CALLS };
    },
  },
});
// Follow-up questions are tested in test-history.mjs; here they must not reach Gemini.
mock.module('../src/services/followup.service.ts', {
  namedExports: {
    HISTORY_MESSAGES: 6,
    buildHistory: () => [],
    rewriteQuestion: async (question) => question,
  },
});
const { runMigrations } = await import('../src/db/migrate.ts');
await runMigrations({ databaseUrl: testUrl.href, direction: 'up', log: () => {} });
const { saveRepo } = await import('../src/db/queries.ts');
const { pool } = await import('../src/db/pool.ts');
const { default: chatRoutes } = await import('../src/routes/chat.routes.ts');
const { default: chatsRoutes } = await import('../src/routes/chats.routes.ts');
const { startIngestWorker } = await import('../src/workers/ingest.worker.ts');
const queue = await import('../src/services/ingest-queue.service.ts');

const server = express().use(express.json()).use('/chat', chatRoutes).use('/chats', chatsRoutes)
  .listen(0, '127.0.0.1');
await once(server, 'listening');
async function call(method, path, body) {
  const startedAt = Date.now();
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('json');
  return { code: response.status, body: isJson ? JSON.parse(text) : text, ms: Date.now() - startedAt };
}
const ask = (question, sessionId, repoId = 'o/one') => call('POST', '/chat', { repoId, sessionId, question });
const load = (id) => call('GET', `/chats/${id}`);

// Count rows through a direct connection that ignores the simulated outages.
const direct = new pg.Client({ connectionString: testUrl.href });
await direct.connect();
const counts = async () => {
  const { rows } = await direct.query(
    'SELECT (SELECT count(*) FROM chat_sessions)::int AS s, (SELECT count(*) FROM messages)::int AS m');
  return [rows[0].s, rows[0].m];
};

const realError = console.error;
const realLog = console.log;
const errors = [];
const ok = (text) => realLog('ok:', text);
console.error = (...args) => errors.push(args.map((a) => a?.stack ?? String(a)).join(' ')); // expected below
console.log = () => {};

try {
  // 1) the worker saves the repo, and tries again if the database is down
  let ingestions = 0;
  const worker = await startIngestWorker({
    ingest: async () => {
      ingestions += 1;
      setMode(ingestions === 1 ? 'down' : 'up');
      return { repoId: 'o/one', commitSha: `sha-${ingestions}`, files: 2, chunks: 5, seconds: 1 };
    },
  });
  const job = await queue.addIngestJob({ repoId: 'o/one', cloneUrl: 'https://github.com/o/one.git' });
  let status;
  for (let i = 0; i < 200 && !['completed', 'failed'].includes(status?.status); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    status = await queue.getIngestJob(job.id);
  }
  assert.equal(status.status, 'completed');
  assert.equal(ingestions, 2);
  const { rows: [row] } = await direct.query('SELECT * FROM repos');
  assert.deepEqual([row.id, row.commit_sha, row.file_count, row.chunk_count], ['o/one', 'sha-2', 2, 5]);
  await worker.stop();
  ok('the worker saves the repo row, and retries when PostgreSQL was down');

  // 2) a repo without a row
  let r = await ask('hello', undefined, 'o/old');
  assert.equal(r.code, 404);
  assert.match(r.body.error, /please ingest it again/);
  assert.equal(geminiCalls, 0);
  ok(`no repo row: 404 "${r.body.error}"`);

  // 3) a new chat, then a second question in it
  r = await ask('Q1');
  assert.equal(r.code, 200);
  const { sessionId, ...rest } = r.body;
  assert.deepEqual(rest, { answer: 'Answer to Q1 [1]', sources: SOURCES, toolCalls: TOOL_CALLS });
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  assert.equal((await ask('Q2', sessionId)).body.sessionId, sessionId);
  r = await load(sessionId);
  assert.deepEqual(Object.keys(r.body), ['sessionId', 'repoId', 'createdAt', 'messages']);
  assert.deepEqual(r.body.messages.map((m) => [m.role, m.content, m.sources.length, m.toolCalls.length]), [
    ['user', 'Q1', 0, 0], ['assistant', 'Answer to Q1 [1]', 1, 1],
    ['user', 'Q2', 0, 0], ['assistant', 'Answer to Q2 [1]', 1, 1],
  ]);
  assert.deepEqual(r.body.messages[1].sources, SOURCES);
  ok('a new chat gets a sessionId, continues with it, and loads in order');

  // 4) two questions at the same moment
  await Promise.all([ask('Q3', sessionId), ask('Q4', sessionId)]);
  const last = (await load(sessionId)).body.messages.slice(-4).map((m) => m.content);
  for (const i of [0, 2]) assert.equal(last[i + 1], `Answer to ${last[i]} [1]`);
  ok('two questions at once: each answer is stored next to its question');

  // 5) wrong sessions
  await saveRepo({ repoId: 'o/two', commitSha: 'x', files: 1, chunks: 1 });
  const callsBefore = geminiCalls;
  for (const [id, repoId] of [['nonsense', 'o/one'], [randomUUID(), 'o/one'], [42, 'o/one'], [sessionId, 'o/two']]) {
    r = await ask('hello', id, repoId);
    assert.deepEqual([r.code, r.body.error], [404, 'Chat session not found']);
  }
  assert.equal(geminiCalls, callsBefore);
  for (const id of ['nonsense', randomUUID()]) {
    assert.equal((await load(id)).code, 404);
    assert.equal((await call('DELETE', `/chats/${id}`)).code, 404);
  }
  assert.equal((await call('GET', '/chats')).code, 404);
  ok('bad, unknown and other-repo sessions: 404 without using Gemini. No route lists sessions');

  // 6) a failed answer leaves nothing behind
  let before = await counts();
  assert.equal((await ask('fail')).code, 500);
  assert.equal((await ask('fail', sessionId)).code, 500);
  assert.deepEqual(await counts(), before);
  ok('a failed answer saves nothing, not even an empty session');

  // 7) the second insert fails: the first one must be undone too
  await direct.query("ALTER TABLE messages ADD CONSTRAINT no_answers CHECK (role = 'user') NOT VALID");
  r = await ask('Q5');
  await direct.query('ALTER TABLE messages DROP CONSTRAINT no_answers');
  assert.deepEqual([r.code, r.body.answer, r.body.sessionId], [200, 'Answer to Q5 [1]', null]);
  assert.deepEqual(await counts(), before);
  ok('if storing the answer fails, the question and new session are undone too');

  // 8) PostgreSQL goes down while the agent is answering
  duringAnswer = async () => setMode('down');
  r = await ask('Q6', sessionId);
  duringAnswer = async () => {};
  assert.deepEqual([r.code, r.body.answer, r.body.sessionId], [200, 'Answer to Q6 [1]', sessionId]);
  assert.ok(errors.some((line) => line.startsWith('Answer could not be saved')));
  ok('PostgreSQL lost after answering: the user still gets the answer, and we log the error');

  // 9) PostgreSQL is down, then frozen
  for (const outage of ['down', 'frozen']) {
    if (outage === 'frozen') {
      setMode('up');
      assert.equal((await load(sessionId)).code, 200); // recovers by itself
    }
    setMode(outage);
    const calls = geminiCalls;
    r = await ask('hello');
    assert.deepEqual([r.code, r.body.error], [503, 'Chat is temporarily unavailable. Please try again later.']);
    assert.ok(r.ms < 6000);
    assert.equal(geminiCalls, calls);
    const [loaded, deleted] = await Promise.all([load(sessionId), call('DELETE', `/chats/${sessionId}`)]);
    assert.deepEqual([loaded.code, deleted.code], [503, 503]);
    ok(`PostgreSQL ${outage}: 503 after ${r.ms}ms, no Gemini call`);
  }
  setMode('up');

  // 10) deleting, also while an answer is being written
  const doomed = (await ask('Q7')).body.sessionId;
  duringAnswer = () => direct.query('DELETE FROM chat_sessions WHERE id = $1', [doomed]);
  r = await ask('Q8', doomed);
  duringAnswer = async () => {};
  assert.deepEqual([r.code, r.body.sessionId], [200, null]);
  assert.equal((await call('DELETE', `/chats/${sessionId}`)).code, 204);
  assert.equal((await load(sessionId)).code, 404);
  assert.equal((await call('DELETE', `/chats/${sessionId}`)).code, 404);
  assert.deepEqual(await counts(), [0, 0]);
  ok('deleting a chat removes everything, and an answer in progress does not bring it back');

  realLog('\nAll checks passed');
} catch (err) {
  realError(err);
  realError('\nServer log:\n' + errors.join('\n').slice(0, 3000));
  process.exitCode = 1;
} finally {
  setMode('up');
  const { Queue } = await import('bullmq');
  const { createRedis } = await import('../src/config/redis.ts');
  const redis = createRedis('cleanup');
  const testQueue = new Queue(config.ingestQueueName, { connection: redis });
  await testQueue.obliterate({ force: true });
  await direct.end();
  await pool.end();
  await admin.query('DROP DATABASE rag_repo_agent_test_chats WITH (FORCE)');
  process.exit();
}
