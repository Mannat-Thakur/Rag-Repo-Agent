import { QdrantClient, type Schemas } from '@qdrant/js-client-rest';
import { randomUUID } from 'crypto';
import { config } from '../config/env.ts';
import type { Chunk, SearchResult } from '../types.ts';

const COLLECTION_NAME = 'repo_chunks';
const VECTOR_SIZE = 3072; // must equal gemini-embedding-001's output length
const UPSERT_BATCH_SIZE = 64;
const VECTOR_PAGE_SIZE = 64; // vectors are large, so read them in small pages

const client = new QdrantClient({
  url: config.qdrantUrl,
  apiKey: config.qdrantApiKey,
});

// What we store next to each vector: everything a search returns, except the score.
type StoredChunk = Omit<SearchResult, 'score'>;

// Qdrant cannot know what we stored, so it calls every payload "unknown". Only
// upsertChunks writes them, so here we tell TypeScript what they are. This is a promise,
// not a check. A read that asks for some fields gets only those.
const toStoredChunk = (payload: unknown) => payload as StoredChunk;

const repoFilter = (repoId: string): Schemas['Filter'] => ({
  must: [{ key: 'repoId', match: { value: repoId } }],
});

// Create the collection (and the repoId index) if it doesn't exist yet.
// Safe to call on every ingestion.
export async function ensureCollection(): Promise<void> {
  const { collections } = await client.getCollections();
  if (collections.some((c) => c.name === COLLECTION_NAME)) return;

  await client.createCollection(COLLECTION_NAME, {
    vectors: { size: VECTOR_SIZE, distance: 'Cosine' },
  });

  await client.createPayloadIndex(COLLECTION_NAME, {
    field_name: 'repoId',
    field_schema: 'keyword',
    wait: true,
  });
}

// Remove the stored chunks of one repo, except the ids in keepIds.
export async function deleteRepoVectors(repoId: string, keepIds: string[] = []): Promise<void> {
  const filter = repoFilter(repoId);
  if (keepIds.length > 0) filter.must_not = [{ has_id: keepIds }];
  await client.delete(COLLECTION_NAME, { wait: true, filter });
}

// Find vectors this repo already has for the given texts. Returns a Map from
// text to vector, so unchanged chunks do not have to be embedded again.
export async function getStoredVectors(
  repoId: string,
  texts: string[],
): Promise<Map<string, number[]>> {
  const wanted = new Set(texts);
  const vectors = new Map<string, number[]>();
  let offset: Schemas['ScrollResult']['next_page_offset'];

  do {
    const page = await client.scroll(COLLECTION_NAME, {
      filter: repoFilter(repoId),
      limit: VECTOR_PAGE_SIZE,
      offset,
      with_payload: ['content'],
      with_vector: true,
    });
    for (const { payload, vector } of page.points) {
      const { content } = toStoredChunk(payload);
      // we store one plain vector per chunk; Qdrant also supports other kinds
      if (wanted.has(content)) vectors.set(content, vector as number[]);
    }
    offset = page.next_page_offset; // null on the last page
  } while (offset != null);

  return vectors;
}

// Store chunks + their vectors. chunks[i] must correspond to vectors[i].
// Returns the ids of the stored points.
export async function upsertChunks(
  repoId: string,
  chunks: Chunk[],
  vectors: number[][],
): Promise<string[]> {
  if (chunks.length !== vectors.length) {
    throw new Error(
      `Chunk/vector count mismatch: ${chunks.length} chunks, ${vectors.length} vectors`
    );
  }
  const firstVector = vectors[0];
  if (firstVector && firstVector.length !== VECTOR_SIZE) {
    throw new Error(
      `Vector size ${firstVector.length} does not match collection size ${VECTOR_SIZE}`
    );
  }

  const points = chunks.map((chunk, i) => {
    const vector = vectors[i];
    if (!vector) throw new Error(`Chunk ${i} has no vector`);
    const payload: StoredChunk = { repoId, content: chunk.content, ...chunk.metadata };
    return { id: randomUUID(), vector, payload };
  });
  for (let i = 0; i < points.length; i += UPSERT_BATCH_SIZE) {
    const batch = points.slice(i, i + UPSERT_BATCH_SIZE);
    await client.upsert(COLLECTION_NAME, { wait: true, points: batch });
  }
  return points.map((point) => point.id);
}

// Find the chunks closest in meaning to the query vector, within one repo.
export async function searchChunks(
  repoId: string,
  queryVector: number[],
  limit = 5,
): Promise<SearchResult[]> {
  const result = await client.query(COLLECTION_NAME, {
    query: queryVector,
    limit,
    filter: repoFilter(repoId),
    with_payload: true,
  });
  return result.points.map((p) => ({ score: p.score, ...toStoredChunk(p.payload) }));
}

// Map every file path indexed for one repo to the commit it was indexed at.
// Each file has many chunks, so we page through all of them and de-duplicate.
export async function getIndexedFiles(
  repoId: string,
  pageSize = 256,
): Promise<Map<string, string | undefined>> {
  const files = new Map<string, string | undefined>();
  let offset: Schemas['ScrollResult']['next_page_offset'];

  do {
    const page = await client.scroll(COLLECTION_NAME, {
      filter: repoFilter(repoId),
      limit: pageSize,
      offset,
      with_payload: ['relativePath', 'commitSha'], // skip the chunk content
      with_vector: false,
    });
    for (const { payload } of page.points) {
      const { relativePath, commitSha } = toStoredChunk(payload);
      files.set(relativePath, commitSha);
    }
    offset = page.next_page_offset; // null on the last page
  } while (offset != null);

  return files;
}

// List the unique file paths indexed for one repo, sorted alphabetically.
export async function listRepoFiles(repoId: string, pageSize?: number): Promise<string[]> {
  return [...(await getIndexedFiles(repoId, pageSize)).keys()].sort();
}
