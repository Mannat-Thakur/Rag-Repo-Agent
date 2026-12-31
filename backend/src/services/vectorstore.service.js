import { QdrantClient } from '@qdrant/js-client-rest';
import { randomUUID } from 'crypto';
import { config } from '../config/env.ts';

const COLLECTION_NAME = 'repo_chunks';
const VECTOR_SIZE = 3072; // must equal gemini-embedding-001's output length
const UPSERT_BATCH_SIZE = 64;
const VECTOR_PAGE_SIZE = 64; // vectors are large, so read them in small pages

const client = new QdrantClient({
  url: config.qdrantUrl,
  apiKey: config.qdrantApiKey,
});

const repoFilter = (repoId) => ({
  must: [{ key: 'repoId', match: { value: repoId } }],
});

// Create the collection (and the repoId index) if it doesn't exist yet.
// Safe to call on every ingestion.
export async function ensureCollection() {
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
export async function deleteRepoVectors(repoId, keepIds = []) {
  const filter = repoFilter(repoId);
  if (keepIds.length > 0) filter.must_not = [{ has_id: keepIds }];
  await client.delete(COLLECTION_NAME, { wait: true, filter });
}

// Find vectors this repo already has for the given texts. Returns a Map from
// text to vector, so unchanged chunks do not have to be embedded again.
export async function getStoredVectors(repoId, texts) {
  const wanted = new Set(texts);
  const vectors = new Map();
  let offset;

  do {
    const page = await client.scroll(COLLECTION_NAME, {
      filter: repoFilter(repoId),
      limit: VECTOR_PAGE_SIZE,
      offset,
      with_payload: ['content'],
      with_vector: true,
    });
    for (const { payload, vector } of page.points) {
      if (wanted.has(payload.content)) vectors.set(payload.content, vector);
    }
    offset = page.next_page_offset; // null on the last page
  } while (offset != null);

  return vectors;
}

// Store chunks + their vectors. chunks[i] must correspond to vectors[i].
// Returns the ids of the stored points.
export async function upsertChunks(repoId, chunks, vectors) {
  if (chunks.length !== vectors.length) {
    throw new Error(
      `Chunk/vector count mismatch: ${chunks.length} chunks, ${vectors.length} vectors`
    );
  }
  if (vectors.length > 0 && vectors[0].length !== VECTOR_SIZE) {
    throw new Error(
      `Vector size ${vectors[0].length} does not match collection size ${VECTOR_SIZE}`
    );
  }

  const ids = chunks.map(() => randomUUID());
  for (let i = 0; i < chunks.length; i += UPSERT_BATCH_SIZE) {
    const points = chunks.slice(i, i + UPSERT_BATCH_SIZE).map((chunk, j) => ({
      id: ids[i + j],
      vector: vectors[i + j],
      payload: {
        repoId,
        content: chunk.content,
        ...chunk.metadata, // relativePath, chunkIndex, startLine, endLine
      },
    }));
    await client.upsert(COLLECTION_NAME, { wait: true, points });
  }
  return ids;
}

// Find the chunks closest in meaning to the query vector, within one repo.
export async function searchChunks(repoId, queryVector, limit = 5) {
  const result = await client.query(COLLECTION_NAME, {
    query: queryVector,
    limit,
    filter: repoFilter(repoId),
    with_payload: true,
  });
  return result.points.map((p) => ({ score: p.score, ...p.payload }));
}

// Map every file path indexed for one repo to the commit it was indexed at.
// Each file has many chunks, so we page through all of them and de-duplicate.
export async function getIndexedFiles(repoId, pageSize = 256) {
  const files = new Map();
  let offset;

  do {
    const page = await client.scroll(COLLECTION_NAME, {
      filter: repoFilter(repoId),
      limit: pageSize,
      offset,
      with_payload: ['relativePath', 'commitSha'], // skip the chunk content
      with_vector: false,
    });
    for (const { payload } of page.points) files.set(payload.relativePath, payload.commitSha);
    offset = page.next_page_offset; // null on the last page
  } while (offset != null);

  return files;
}

// List the unique file paths indexed for one repo, sorted alphabetically.
export async function listRepoFiles(repoId, pageSize) {
  return [...(await getIndexedFiles(repoId, pageSize)).keys()].sort();
}
