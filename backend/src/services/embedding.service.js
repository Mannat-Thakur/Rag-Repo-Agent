import { ApiError } from '@google/genai';
import { ai } from '../config/gemini.js';
import { config } from '../config/env.js';

const EMBEDDING_MODEL = 'gemini-embedding-001';
const BATCH_SIZE = 50;

const WINDOW_MS = 61000; // the quota is per 60s; one extra second as a safety margin
const MAX_ATTEMPTS = 5; // per batch
const MAX_WAIT_MS = 120000; // if Gemini asks for longer than this, give up
const DEFAULT_QUOTA_WAIT_MS = 60000; // for a 429 that does not say how long to wait

const DOCUMENT_TIMEOUT_MS = 60000;
const QUERY_TIMEOUT_MS = 10000;
const QUERY_RETRY_MS = 500;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGemini(texts, taskType, timeout) {
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: texts,
    config: { taskType, httpOptions: { timeout } },
  });
  return response.embeddings.map((e) => e.values);
}

const isQuotaError = (err) => err instanceof ApiError && err.status === 429;

// How long to wait before trying a batch again, or null to give up.
function retryWaitMs(err, attempt) {
  if (isQuotaError(err)) {
    if (err.message.includes('PerDay')) return null; // waiting minutes will not help
    // Gemini says how long to wait, e.g. "retryDelay":"58s". Add 1s, as it may be rounded down.
    const asked = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(err.message);
    const waitMs = asked ? Math.ceil(Number(asked[1]) * 1000) + 1000 : DEFAULT_QUOTA_WAIT_MS;
    return waitMs <= MAX_WAIT_MS ? waitMs : null;
  }
  // other 4xx errors are our own mistake, so repeating the request cannot fix them
  if (err instanceof ApiError && err.status < 500) return null;
  return 1000 * 2 ** (attempt - 1); // 1s, 2s, 4s, 8s
}

// The options exist so tests can use a fake clock and a fake Gemini.
export function createEmbedder({
  callModel = callGemini,
  chunksPerMinute = config.embedChunksPerMinute,
  now = Date.now,
  sleep = realSleep,
  log = console.log,
} = {}) {
  let sent = []; // { at, count } for every batch sent in the current window
  let queue = Promise.resolve();

  // One batch at a time across all ingestions, so together they respect the limit.
  function runInTurn(task) {
    const result = queue.then(task);
    queue = result.catch(() => {}); // one failed ingestion must not block the next
    return result;
  }

  async function wait(ms, reason) {
    log(`embedding: waiting ${Math.ceil(ms / 1000)}s (${reason})`);
    await sleep(ms);
  }

  // Wait until the last minute has room, then return how many chunks fit.
  async function waitForRoom() {
    for (;;) {
      sent = sent.filter((s) => now() - s.at < WINDOW_MS);
      const used = sent.reduce((sum, s) => sum + s.count, 0);
      if (used < chunksPerMinute) return chunksPerMinute - used;
      await wait(sent[0].at + WINDOW_MS - now(), `limit of ${chunksPerMinute} chunks per minute`);
    }
  }

  // Embed the next texts that fit in the limit, retrying when Gemini is busy.
  async function embedNextBatch(texts, start) {
    for (let attempt = 1; ; attempt++) {
      const room = await waitForRoom();
      const batch = texts.slice(start, start + Math.min(BATCH_SIZE, room));
      try {
        const vectors = await callModel(batch, 'RETRIEVAL_DOCUMENT', DOCUMENT_TIMEOUT_MS);
        if (vectors.length !== batch.length) {
          throw new Error(`Gemini returned ${vectors.length} vectors for ${batch.length} chunks`);
        }
        sent.push({ at: now(), count: batch.length });
        return vectors;
      } catch (err) {
        const quota = isQuotaError(err);
        // A 429 embedded nothing. Other failures may still count, so assume they do.
        if (!quota) sent.push({ at: now(), count: batch.length });
        const waitMs = retryWaitMs(err, attempt);
        if (waitMs === null || attempt === MAX_ATTEMPTS) throw err;
        const reason = quota ? 'Gemini quota reached' : `Gemini error ${err.status ?? err.name}`;
        await wait(waitMs, `${reason}, attempt ${attempt} of ${MAX_ATTEMPTS} failed`);
      }
    }
  }

  // Embed many chunk texts. Returns one vector per input, same order.
  async function embedDocuments(texts) {
    const vectors = [];
    while (vectors.length < texts.length) {
      vectors.push(...(await runInTurn(() => embedNextBatch(texts, vectors.length))));
      log(`embedded ${vectors.length}/${texts.length}`);
    }
    return vectors;
  }

  // Embed one user question. A person is waiting, so this never joins the queue
  // above. It retries once for a brief error, but not when the quota is used up
  // or the request was already slow.
  async function embedQuery(text) {
    const embed = async () => (await callModel([text], 'RETRIEVAL_QUERY', QUERY_TIMEOUT_MS))[0];
    try {
      return await embed();
    } catch (err) {
      const brief = err instanceof ApiError ? err.status >= 500 : err.name !== 'AbortError';
      if (!brief) throw err;
      await wait(QUERY_RETRY_MS, 'retrying a question');
      return embed();
    }
  }

  return { embedDocuments, embedQuery };
}

// One shared embedder, so every ingestion in this server uses the same limit.
export const { embedDocuments, embedQuery } = createEmbedder();
