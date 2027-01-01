// Real Redis, fake ingestion: no Gemini, Qdrant or GitHub calls.
// Uses its own temporary queue, so real jobs are not touched.
// Start Redis first, from the repo root: docker compose up -d --wait
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const isCrashWorker = process.argv[2] === 'crash-worker';
const REAL_REDIS = isCrashWorker ? null : (process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const redisPort = REAL_REDIS && Number(new URL(REAL_REDIS).port || 6379);

// A proxy in front of Redis, so we can simulate an outage without stopping Redis.
let mode = 'down'; // up | down (refuses connections) | frozen (connects, never answers)
const sockets = new Set();
const proxy = net.createServer((client) => {
  if (mode === 'down') return client.destroy();
  const upstream = net.connect(redisPort, new URL(REAL_REDIS).hostname);
  for (const [from, to] of [[client, upstream], [upstream, client]]) {
    sockets.add(from);
    from.on('data', (data) => mode === 'up' && to.write(data));
    from.on('close', () => { sockets.delete(from); to.destroy(); });
    from.on('error', () => {});
  }
});
function setMode(next) {
  mode = next;
  if (next !== 'frozen') for (const socket of sockets) socket.destroy();
}

if (!isCrashWorker) {
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  process.env.REDIS_URL = `redis://127.0.0.1:${proxy.address().port}`;
  process.env.INGEST_QUEUE_NAME = `ingest-test-${randomUUID()}`;
  process.env.INGEST_RETRY_DELAY_MS = '200';
}
const { startIngestWorker } = await import('../src/workers/ingest.worker.ts');
// Notice a dead worker within seconds; normally this takes 30s to 60s.
const QUICK_RECOVERY = { lockDuration: 1500, stalledInterval: 1000 };

// Child process: takes a job, never finishes it, and gets killed by the test.
if (isCrashWorker) {
  await startIngestWorker({
    options: QUICK_RECOVERY,
    ingest: (_url, onProgress) => {
      onProgress({ stage: 'embedding' });
      process.send('started');
      return new Promise(() => {});
    },
  });
  await new Promise(() => {});
}

const { ApiError } = await import('@google/genai');
const { default: express } = await import('express');
const { Queue, Worker } = await import('bullmq');
const { Redis } = await import('ioredis');
const { GEMINI_BUSY_MESSAGE } = await import('../src/config/gemini.ts');
const { IngestError } = await import('../src/services/ingest.service.ts');
const { startIngest, getIngestStatus } = await import('../src/controllers/ingest.controller.ts');
const { closeIngestQueue } = await import('../src/services/ingest-queue.service.ts');

// The real controllers, without the rate limiter (it allows only 10 ingestions an hour).
const app = express().use(express.json());
app.post('/ingest', startIngest);
app.get('/ingest/:jobId', getIngestStatus);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/ingest`;

async function read(response) {
  return { code: response.status, body: await response.json() };
}
const post = async (repo) =>
  read(await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ repoUrl: `https://github.com/${repo}` }),
  }));
const get = async (id) => read(await fetch(`${base}/${id}`));
async function until(id, ...statuses) {
  for (let i = 0; i < 400; i++) {
    const { body } = await get(id);
    if (statuses.includes(body.status)) return body;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Job ${id} never became ${statuses.join(' or ')}`);
}
const finished = (id) => until(id, 'completed', 'failed');

// The fake ingestion: the repo name decides what happens.
const runs = {};
let active = 0;
let mostActive = 0;
let release;
const noDatabase = async () => {}; // saving the repo is tested in test-chat-sessions.mjs
const NOTHING_KNOWN = { files: null, chunks: null, chunksToEmbed: null, embeddedChunks: null };
const RESULT = { repoId: 'o/ok', commitSha: 'abc', files: 1, chunks: 2, seconds: 3 };
const geminiError = (status, text = '') => new ApiError({ status, message: `raw Gemini ${text}` });
async function fakeIngest(repoUrl, onProgress) {
  const name = /\/([^/]+)\.git$/.exec(repoUrl)[1];
  runs[name] = (runs[name] ?? 0) + 1;
  active += 1;
  mostActive = Math.max(mostActive, active);
  try {
    onProgress({ ...NOTHING_KNOWN, stage: 'cloning' });
    if (name === 'slow') {
      await new Promise((resolve) => { release = resolve; });
      onProgress({ stage: 'embedding', files: 14, chunks: 216, chunksToEmbed: 213, embeddedChunks: 160, embeddingEndsAt: Date.now() + 60000 });
      await new Promise((resolve) => { release = resolve; });
    }
    else await new Promise((resolve) => setTimeout(resolve, 30));
    if (name === 'flaky' && runs[name] === 1) throw new Error('raw network detail');
    if (name === 'invalid') throw new IngestError('No ingestible files found in this repository');
    if (name === 'busy') throw geminiError(503);
    if (name === 'daily') throw geminiError(429, 'PerDay');
    if (name === 'broken') throw new Error('raw internal detail');
    return RESULT;
  } finally {
    active -= 1;
  }
}

const redis = new Redis(REAL_REDIS); // direct connection, for setup and cleanup
const rawQueue = new Queue(process.env.INGEST_QUEUE_NAME, { connection: redis });
const realError = console.error;
const realLog = console.log;
const ok = (text) => realLog('ok:', text);
const errors = [];
console.error = (...args) => errors.push(args.map(String).join(' ')); // failures below are expected
console.log = () => {};

try {
  // 1) Redis is down when the API starts
  let startedAt = Date.now();
  let r = await post('o/ok');
  assert.equal(r.code, 503);
  assert.deepEqual(r.body, { error: 'Ingestion is temporarily unavailable. Please try again later.' });
  assert.ok(Date.now() - startedAt < 3000);
  assert.equal((await get(randomUUID())).code, 503);
  ok(`Redis down: 503 after ${Date.now() - startedAt}ms for both endpoints`);

  setMode('up');
  await new Promise((resolve) => setTimeout(resolve, 2500)); // reconnects by itself

  // 2) the API only adds a job; responses keep their shape
  r = await post('o/slow');
  const slowId = r.body.jobId;
  assert.equal(r.code, 202);
  assert.deepEqual(r.body, { jobId: slowId, status: 'queued' });
  assert.deepEqual((await get(slowId)).body,
    {
      jobId: slowId, status: 'queued', stage: null, result: null, error: null, repoId: 'o/slow',
      jobsAhead: 0, willRetry: false, ...NOTHING_KNOWN, secondsLeft: null,
    });
  ok('the API recovers, and a new job waits as "queued" with no worker running');

  // 3) duplicates, one job at a time (two workers on purpose), then a clean stop
  assert.equal((await post('O/Slow.git')).body.jobId, slowId);
  const workers = [
    await startIngestWorker({ ingest: fakeIngest, save: noDatabase, options: QUICK_RECOVERY }),
    await startIngestWorker({ ingest: fakeIngest, save: noDatabase, options: QUICK_RECOVERY }),
  ];
  assert.equal((await until(slowId, 'running')).status, 'running');
  assert.deepEqual((await post('o/slow')).body, { jobId: slowId, status: 'running' });
  ok('the same repo returns the same job while queued and while running');

  const okId = (await post('o/ok')).body.jobId;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const lineId = (await post('o/line')).body.jobId;
  assert.deepEqual([(await get(okId)).body.jobsAhead, (await get(lineId)).body.jobsAhead], [1, 2]);
  ok('waiting jobs know how many repos go first');

  let body = (await get(slowId)).body;
  assert.deepEqual([body.stage, body.files, body.jobsAhead], ['cloning', null, null]);
  release();
  await new Promise((resolve) => setTimeout(resolve, 200));
  body = (await get(slowId)).body;
  assert.deepEqual(
    [body.repoId, body.stage, body.files, body.chunks, body.embeddedChunks, body.chunksToEmbed],
    ['o/slow', 'embedding', 14, 216, 160, 213],
  );
  assert.ok(body.secondsLeft >= 55 && body.secondsLeft <= 60, `secondsLeft ${body.secondsLeft}`);
  assert.equal('embeddingEndsAt' in body, false);
  ok('a running job reports its repo, files, pieces and time left');
  release();
  assert.deepEqual(await finished(okId), {
    jobId: okId, status: 'completed', stage: 'done', result: RESULT, error: null, repoId: 'o/ok',
    jobsAhead: null, willRetry: false, ...NOTHING_KNOWN, files: 1, chunks: 2, secondsLeft: null,
  });
  assert.equal(mostActive, 1);
  ok('one job at a time, even with two workers; the finished job keeps its numbers');

  // 4) retries and safe messages
  const expected = [
    ['flaky', 2, 'completed', null],
    ['invalid', 1, 'failed', 'No ingestible files found in this repository'],
    ['daily', 1, 'failed', GEMINI_BUSY_MESSAGE],
    ['busy', 3, 'failed', GEMINI_BUSY_MESSAGE],
    ['broken', 3, 'failed', 'Ingestion failed due to an internal error'],
  ];
  const retryId = (await post('o/flaky')).body.jobId;
  while (!(await get(retryId)).body.willRetry) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([(await get(retryId)).body.status, (await get(retryId)).body.stage], ['queued', null]);
  assert.equal((await finished(retryId)).willRetry, false);
  delete runs.flaky;
  ok('between two attempts, the job says that it will retry');

  const ids = [];
  for (const [name] of expected) ids.push((await post(`o/${name}`)).body.jobId);
  for (const [i, [name, wantRuns, status, error]] of expected.entries()) {
    const body = await finished(ids[i]);
    assert.deepEqual([runs[name], body.status, body.error], [wantRuns, status, error], name);
    ok(`${name}: ${status} after ${wantRuns} attempt(s)${error ? `, user sees "${error}"` : ''}`);
  }
  assert.ok(errors.some((line) => line.includes('raw internal detail')));
  ok('the real errors are in the server log only');

  assert.notEqual((await post('o/invalid')).body.jobId, ids[1]);
  ok('a finished repo can be ingested again');

  // 5) old finished jobs are deleted when the next job finishes
  await until(okId, 'completed');
  const dayAgo = Date.now() - 25 * 60 * 60 * 1000;
  await redis.zadd(rawQueue.toKey('completed'), dayAgo, okId);
  await finished((await post('o/ok2')).body.jobId);
  assert.equal((await get(okId)).code, 404);
  assert.equal((await get('not-a-job-id')).code, 404);
  assert.equal((await get('meta')).code, 404); // a real key inside the queue
  ok('a completed job older than a day is gone (404), and unknown ids give 404');

  // 6) clean stop: the running job finishes, the next one stays queued
  const lastId = (await post('o/slow')).body.jobId;
  await until(lastId, 'running');
  const nextId = (await post('o/next')).body.jobId;
  const stopped = Promise.all(workers.map((worker) => worker.stop()));
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  await new Promise((resolve) => setTimeout(resolve, 100));
  release();
  await stopped;
  assert.equal((await get(lastId)).body.status, 'completed');
  assert.equal((await get(nextId)).body.status, 'queued');
  ok('stopping lets the current job finish and keeps the next one queued');

  // 7) a worker killed during a job: another worker takes the job over
  const child = fork(fileURLToPath(import.meta.url), ['crash-worker'], {
    env: { ...process.env, REDIS_URL: REAL_REDIS },
    stdio: 'ignore',
  });
  await once(child, 'message');
  assert.equal((await get(nextId)).body.status, 'running');
  child.kill('SIGKILL');
  await once(child, 'exit');
  const rescuer = await startIngestWorker({ ingest: fakeIngest, save: noDatabase, options: QUICK_RECOVERY });
  assert.equal((await finished(nextId)).status, 'completed');
  await rescuer.stop();
  ok('a job survives a killed worker and is finished by the next one');

  // 8) an error that did not come from our worker code, like BullMQ's own
  const foreignId = (await post('o/foreign')).body.jobId;
  const foreignRedis = new Redis(REAL_REDIS, { maxRetriesPerRequest: null });
  const foreign = new Worker(rawQueue.name, async () => {
    throw Object.assign(new Error('job stalled more than allowable limit'), { name: 'UnrecoverableError' });
  }, { connection: foreignRedis });
  assert.equal((await finished(foreignId)).error, 'Ingestion failed due to an internal error');
  await foreign.close();
  foreignRedis.disconnect();
  ok("BullMQ's own error text is never shown");

  // 9) Redis accepts connections but does not answer
  setMode('frozen');
  startedAt = Date.now();
  assert.equal((await post('o/ok')).code, 503);
  assert.ok(Date.now() - startedAt < 5000);
  ok(`Redis frozen: 503 after ${Date.now() - startedAt}ms`);

  realLog('\nAll checks passed');
} catch (err) {
  realError(err);
  realError('\nServer log:\n' + errors.join('\n').slice(0, 3000));
  process.exitCode = 1;
} finally {
  setMode('up');
  await rawQueue.obliterate({ force: true });
  await rawQueue.close();
  redis.disconnect();
  await Promise.race([closeIngestQueue(), new Promise((resolve) => setTimeout(resolve, 1000))]);
  server.closeAllConnections();
  process.exit();
}
