import { ApiError } from '@google/genai';
import { ai, isPermanentGeminiError } from '../config/gemini.ts';
import { config } from '../config/env.ts';

// Vectors from different models cannot be compared or reused. If this changes,
// start a new Qdrant collection and ingest every repo again.
const EMBEDDING_MODEL = 'gemini-embedding-001';
const BATCH_SIZE = 50;

type TaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'; // stored chunks, or a question
type CallModel = (texts: string[], taskType: TaskType, timeout: number) => Promise<number[][]>;

interface EmbedderOptions {
  callModel?: CallModel;
  chunksPerMinute?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
  log?: (message: string) => void;
}

const WINDOW_MS = 61000; // the quota is per 60s; one extra second as a safety margin
const MAX_ATTEMPTS = 5; // per batch
const MAX_WAIT_MS = 120000; // if Gemini asks for longer than this, give up
const DEFAULT_QUOTA_WAIT_MS = 60000; // for a 429 that does not say how long to wait

const DOCUMENT_TIMEOUT_MS = 60000;
const QUERY_TIMEOUT_MS = 10000;
const QUERY_RETRY_MS = 500;

// Called with the number of embedded texts and an estimate of the time left.
type OnEmbedded = (embedded: number, secondsLeft: number) => void;

const CALL_MS = 2000; // about how long one batch takes, only used for the estimate

const realSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGemini(
  texts: string[],
  taskType: TaskType,
  timeout: number,
): Promise<number[][]> {
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: texts,
    config: { taskType, httpOptions: { timeout } },
  });
  return (response.embeddings ?? []).map(({ values }) => {
    if (!values) throw new Error('Gemini returned an embedding without values');
    return values;
  });
}

const isQuotaError = (err: unknown): err is ApiError => err instanceof ApiError && err.status === 429;

// A short name for an error in our log: its HTTP status, or its type.
function errorLabel(err: unknown): number | string {
  if (err instanceof ApiError) return err.status;
  return err instanceof Error ? err.name : 'unknown';
}

// How long to wait before trying a batch again, or null to give up.
function retryWaitMs(err: unknown, attempt: number): number | null {
  if (isPermanentGeminiError(err)) return null;
  if (isQuotaError(err)) {
    // Gemini says how long to wait, e.g. "retryDelay":"58s". Add 1s, as it may be rounded down.
    const asked = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(err.message);
    const waitMs = asked ? Math.ceil(Number(asked[1]) * 1000) + 1000 : DEFAULT_QUOTA_WAIT_MS;
    return waitMs <= MAX_WAIT_MS ? waitMs : null;
  }
  return 1000 * 2 ** (attempt - 1); // 1s, 2s, 4s, 8s
}

// The options exist so tests can use a fake clock and a fake Gemini.
export function createEmbedder({
  callModel = callGemini,
  chunksPerMinute = config.embedChunksPerMinute,
  now = Date.now,
  sleep = realSleep,
  log = console.log,
}: EmbedderOptions = {}) {
  let sent: { at: number; count: number }[] = []; // every batch sent in the current window
  let queue: Promise<unknown> = Promise.resolve();

  // One batch at a time across all ingestions, so together they respect the limit.
  function runInTurn<Result>(task: () => Promise<Result>): Promise<Result> {
    const result = queue.then(task);
    queue = result.catch(() => {}); // one failed ingestion must not block the next
    return result;
  }

  async function wait(ms: number, reason: string): Promise<void> {
    log(`embedding: waiting ${Math.ceil(ms / 1000)}s (${reason})`);
    await sleep(ms);
  }

  // Wait until the last minute has room, then return how many chunks fit.
  async function waitForRoom(): Promise<number> {
    for (;;) {
      sent = sent.filter((s) => now() - s.at < WINDOW_MS);
      const used = sent.reduce((sum, s) => sum + s.count, 0);
      const oldest = sent[0];
      if (!oldest || used < chunksPerMinute) return chunksPerMinute - used;
      await wait(oldest.at + WINDOW_MS - now(), `limit of ${chunksPerMinute} chunks per minute`);
    }
  }

  // Nearly all the time goes into waiting for the limit, so count the waits.
  function estimateSecondsLeft(remaining: number): number {
    const recent = sent.filter((s) => now() - s.at < WINDOW_MS);
    const room = chunksPerMinute - recent.reduce((sum, s) => sum + s.count, 0);
    const waits = Math.max(0, Math.ceil((remaining - room) / chunksPerMinute));
    const oldest = recent[0];
    // the first wait has partly passed already, later ones take the full time
    const firstWaitMs = oldest ? oldest.at + WINDOW_MS - now() : WINDOW_MS;
    const waitMs = waits === 0 ? 0 : firstWaitMs + (waits - 1) * WINDOW_MS;
    return Math.ceil((waitMs + Math.ceil(remaining / BATCH_SIZE) * CALL_MS) / 1000);
  }

  // Embed the next texts that fit in the limit, retrying when Gemini is busy.
  async function embedNextBatch(texts: string[], start: number): Promise<number[][]> {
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
        const reason = quota ? 'Gemini quota reached' : `Gemini error ${errorLabel(err)}`;
        await wait(waitMs, `${reason}, attempt ${attempt} of ${MAX_ATTEMPTS} failed`);
      }
    }
  }

  // Embed many chunk texts. Returns one vector per input, same order.
  async function embedDocuments(
    texts: string[],
    onEmbedded: OnEmbedded = () => {},
  ): Promise<number[][]> {
    const vectors: number[][] = [];
    onEmbedded(0, estimateSecondsLeft(texts.length));
    while (vectors.length < texts.length) {
      vectors.push(...(await runInTurn(() => embedNextBatch(texts, vectors.length))));
      log(`embedded ${vectors.length}/${texts.length}`);
      onEmbedded(vectors.length, estimateSecondsLeft(texts.length - vectors.length));
    }
    return vectors;
  }

  // Embed one user question. A person is waiting, so this never joins the queue
  // above. It retries once for a brief error, but not when the quota is used up
  // or the request was already slow.
  async function embedQuery(text: string): Promise<number[]> {
    const embed = async () => {
      const [vector] = await callModel([text], 'RETRIEVAL_QUERY', QUERY_TIMEOUT_MS);
      if (!vector) throw new Error('Gemini returned no embedding for the question');
      return vector;
    };
    try {
      return await embed();
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'AbortError';
      const brief = err instanceof ApiError ? err.status >= 500 : !timedOut;
      if (!brief) throw err;
      await wait(QUERY_RETRY_MS, 'retrying a question');
      return embed();
    }
  }

  return { embedDocuments, embedQuery };
}

// One shared embedder, so every ingestion in this server uses the same limit.
export const { embedDocuments, embedQuery } = createEmbedder();
