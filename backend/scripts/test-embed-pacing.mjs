// Offline: a fake clock and a fake Gemini, so waits take no real time and use no quota.
import assert from 'node:assert/strict';
import { ApiError } from '@google/genai';
import { GEMINI_BUSY_MESSAGE } from '../src/config/gemini.ts';
import { ingestErrorMessage } from '../src/services/ingest.service.ts';
import { createEmbedder } from '../src/services/embedding.service.ts';

const chunks = (n, name = 'chunk') => Array.from({ length: n }, (_, i) => `${name}-${i}`);
const geminiError = (status, detail = {}) =>
  new ApiError({ status, message: JSON.stringify({ error: { code: status, ...detail } }) });
const quotaError = (retryDelay, quotaId = 'PerMinute') =>
  geminiError(429, { details: [{ quotaId }, { retryDelay }] });

// `fail(callNumber)` may return an error for that call. Each call takes 2 fake seconds.
function setup({ fail = () => null, chunksPerMinute = 80 } = {}) {
  let time = 0;
  const calls = [];
  const logs = [];
  const sleeps = [];
  const embedder = createEmbedder({
    chunksPerMinute,
    now: () => time,
    sleep: async (ms) => { sleeps.push(ms); time += ms; },
    log: (line) => logs.push(line),
    callModel: async (texts, taskType) => {
      const call = { at: time, count: texts.length, taskType };
      calls.push(call);
      time += 2000;
      const error = fail(calls.length);
      if (error) throw error;
      return texts.map((text) => [text]);
    },
  });
  return { ...embedder, calls, logs, sleeps, now: () => time };
}

// The most chunks sent in any 60 seconds
const busiestMinute = (calls) =>
  Math.max(...calls.map((c) =>
    calls.filter((o) => o.at >= c.at && o.at <= c.at + 60000).reduce((sum, o) => sum + o.count, 0)));

// 1) pacing and progress, with the size that failed
let t = setup();
assert.deepEqual(await t.embedDocuments(chunks(159)), chunks(159).map((c) => [c]));
assert.equal(busiestMinute(t.calls), 80);
assert.deepEqual(t.logs.filter((l) => l.startsWith('embedded')),
  ['embedded 50/159', 'embedded 80/159', 'embedded 130/159', 'embedded 159/159']);
assert.equal(t.logs.filter((l) => l.includes('waiting')).length, t.sleeps.length);
console.log('ok: 159 chunks, at most 80 in any 60s, all vectors in order');
for (const line of t.logs) console.log('    log:', line);

// the estimate of the time left, compared with how long it really took on the fake clock
for (const count of [30, 159, 213, 630]) {
  t = setup();
  const estimates = [];
  await t.embedDocuments(chunks(count), (done, secondsLeft) => estimates.push({ done, secondsLeft, at: t.now() }));
  const end = t.now();
  assert.equal(estimates[0].done, 0);
  assert.deepEqual([estimates.at(-1).done, estimates.at(-1).secondsLeft], [count, 0]);
  const worst = Math.max(...estimates.map((e) => Math.abs((end - e.at) / 1000 - e.secondsLeft)));
  assert.ok(worst <= 20, `${count} chunks: off by ${worst}s`);
  console.log(`ok: ${count} chunks: first estimate ${estimates[0].secondsLeft}s, really ${(end - estimates[0].at) / 1000}s, never off by more than ${worst}s`);
}

// 2) the limit is configurable, and shared by ingestions running together
t = setup({ chunksPerMinute: 30 });
await t.embedDocuments(chunks(100));
assert.equal(busiestMinute(t.calls), 30);
t = setup();
const [a, b] = await Promise.all([
  t.embedDocuments(chunks(120, 'a')), t.embedDocuments(chunks(120, 'b')),
]);
assert.deepEqual([a, b], [chunks(120, 'a').map((c) => [c]), chunks(120, 'b').map((c) => [c])]);
assert.ok(busiestMinute(t.calls) <= 80);
console.log('ok: a limit of 30 works, and two ingestions together stay within 80');

// 3) a 429 waits as long as Gemini asks (plus 1s), then continues
t = setup({ fail: (n) => (n === 1 ? quotaError('37s') : null) });
assert.equal((await t.embedDocuments(chunks(10))).length, 10);
assert.deepEqual(t.sleeps, [38000]);
assert.match(t.logs[0], /waiting 38s \(Gemini quota reached/);
console.log('ok: Gemini asked for 37s, we waited 38s and finished');

// 4) sensible maximums
const failsAfter = async (error, wantCalls, label) => {
  t = setup({ fail: () => error });
  await assert.rejects(t.embedDocuments(chunks(10)), (err) => err === error);
  assert.equal(t.calls.length, wantCalls, label);
  console.log(`ok: ${label} -> ${wantCalls} call(s), then gives up`);
};
await failsAfter(quotaError('20s'), 5, 'a 429 that never clears');
await failsAfter(quotaError('60000s'), 1, 'a 429 asking for hours');
await failsAfter(quotaError('20s', 'PerDay'), 1, 'a daily quota');
await failsAfter(geminiError(400), 1, 'a bad request');

// 5) brief 503s are retried and still respect the limit
t = setup({ fail: (n) => (n <= 2 ? geminiError(503) : null) });
assert.equal((await t.embedDocuments(chunks(100))).length, 100);
assert.ok(busiestMinute(t.calls) <= 80);
console.log('ok: 503s are retried within the limit');

// 6) a failed ingestion does not block the next one
t = setup({ fail: (n) => (n === 1 ? geminiError(400) : null) });
const [bad, good] = await Promise.allSettled([
  t.embedDocuments(chunks(5)), t.embedDocuments(chunks(5)),
]);
assert.deepEqual([bad.status, good.status], ['rejected', 'fulfilled']);
console.log('ok: a failed ingestion does not block the next one');

// 7) a question is answered while ingestion is stuck waiting
let wake;
let isWaiting;
const waiting = new Promise((resolve) => { isWaiting = resolve; });
let time = 0;
const blocked = createEmbedder({
  chunksPerMinute: 80,
  now: () => time,
  sleep: (ms) => new Promise((resolve) => {
    wake = () => { time += ms; resolve(); };
    isWaiting();
  }),
  log: () => {},
  callModel: async (texts) => texts.map((text) => [text]),
});
let ingestionDone = false;
const ingestion = blocked.embedDocuments(chunks(100)).then(() => { ingestionDone = true; });
await waiting;
assert.deepEqual(await blocked.embedQuery('question'), ['question']);
assert.equal(ingestionDone, false);
wake();
await ingestion;
console.log('ok: a question does not wait behind ingestion');

// 8) questions fail fast: no waiting on a 429, one short retry on a 503
t = setup({ fail: () => quotaError('37s') });
await assert.rejects(t.embedQuery('q'));
assert.deepEqual([t.calls.length, t.sleeps], [1, []]);
t = setup({ fail: (n) => (n === 1 ? geminiError(503) : null) });
assert.deepEqual(await t.embedQuery('q'), ['q']);
assert.deepEqual(t.sleeps, [500]);
console.log('ok: a question never waits for quota, and retries a 503 once after 0.5s');

// 9) what the user sees when ingestion fails
assert.equal(ingestErrorMessage(quotaError('37s')), GEMINI_BUSY_MESSAGE);
assert.equal(ingestErrorMessage(geminiError(503)), GEMINI_BUSY_MESSAGE);
assert.match(ingestErrorMessage(new Error('secret detail')), /internal error/);
console.log(`ok: users see "${GEMINI_BUSY_MESSAGE}"`);

console.log('\nAll checks passed');
