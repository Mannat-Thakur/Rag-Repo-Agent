// The real API with a fake ingestion, to try the website's Reading screen without Gemini,
// Qdrant or GitHub. It needs Redis and uses its own queue, so real jobs are not touched.
//
//   node scripts/fake-ingest-server.mjs       then, in frontend/:
//   NEXT_PUBLIC_API_URL=http://localhost:5001 npm run dev
//
// Any repo works and takes about 25 seconds. Some repo names do something special:
//   demo/fail   fails with a reason
//   demo/retry  fails once, waits, then works
import { Queue } from 'bullmq';

process.env.PORT ??= '5001';
process.env.INGEST_QUEUE_NAME = 'ingest-fake'; // always, because this queue is emptied below
process.env.INGEST_RETRY_DELAY_MS ??= '6000';
const SPEED = Number(process.env.FAKE_SPEED ?? 1); // 5 makes it five times as fast

const { createRedis } = await import('../src/config/redis.ts');
const { IngestError, parseRepoUrl } = await import('../src/services/ingest.service.ts');
const { startIngestWorker } = await import('../src/workers/ingest.worker.ts');

const FILES = 14;
const CHUNKS = 216;
const TO_EMBED = 213;
const PER_BATCH = 20;
const BATCH_MS = 1500;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms / SPEED));
const failedOnce = new Set();

async function fakeIngest(repoUrl, onProgress) {
  const { repoId } = parseRepoUrl(repoUrl);
  let progress = {
    files: null, chunks: null, chunksToEmbed: null, embeddedChunks: null, embeddingEndsAt: null,
  };
  const report = (changes) => onProgress((progress = { ...progress, ...changes }));

  report({ stage: 'cloning' });
  await wait(2500);
  if (repoId === 'demo/fail') {
    throw new IngestError('Repository not found. Only public repositories are supported');
  }
  if (repoId === 'demo/retry' && !failedOnce.has(repoId)) {
    failedOnce.add(repoId);
    throw new Error('A fake error, on purpose');
  }
  report({ stage: 'filtering' });
  await wait(2500);
  report({ stage: 'chunking', files: FILES });
  await wait(2500);
  report({ stage: 'embedding', chunks: CHUNKS, chunksToEmbed: TO_EMBED });
  for (let done = 0; done < TO_EMBED; done += PER_BATCH) {
    const msLeft = Math.ceil((TO_EMBED - done) / PER_BATCH) * BATCH_MS;
    report({ embeddedChunks: done, embeddingEndsAt: Date.now() + msLeft / SPEED });
    await wait(BATCH_MS);
  }
  report({ stage: 'storing', embeddedChunks: TO_EMBED, embeddingEndsAt: null });
  await wait(2500);
  report({ stage: 'done' });
  return { repoId, commitSha: 'fake', files: FILES, chunks: CHUNKS, seconds: 25 };
}

// Start with an empty queue. Safe, because only this script uses it.
const connection = createRedis('fake queue');
const queue = new Queue(process.env.INGEST_QUEUE_NAME, { connection });
await queue.obliterate({ force: true });
await queue.close();
connection.disconnect();

await startIngestWorker({ ingest: fakeIngest, save: async () => {} });
await import('../src/app.ts');
