import { GEMINI_BUSY_MESSAGE, isGeminiBusy } from '../config/gemini.js';
import { cloneRepo, listRelevantFiles, cleanupClone, getHeadSha } from './github.service.js';
import { chunkFile } from './chunking.service.js';
import { embedDocuments } from './embedding.service.js';
import { ensureCollection, deleteRepoVectors, upsertChunks } from './vectorstore.service.js';
export class IngestError extends Error {}

// The message a user may see when ingestion fails; anything unexpected stays generic.
export function ingestErrorMessage(err) {
  if (err instanceof IngestError) return err.message;
  if (isGeminiBusy(err)) return GEMINI_BUSY_MESSAGE;
  return 'Ingestion failed due to an internal error';
}

const GITHUB_URL_PATTERN =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const MAX_FILES = 500;
const MAX_CHUNKS = 3000;

// Validate untrusted input and rebuild the clone URL ourselves,
// so nothing the user typed ever reaches `git clone` directly.
export function parseRepoUrl(repoUrl) {
  const match = GITHUB_URL_PATTERN.exec(String(repoUrl).trim());
  if (!match) {
    throw new IngestError('Only public https://github.com/<owner>/<repo> URLs are supported');
  }
  const [, owner, repo] = match;
  if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) {
    throw new IngestError('Invalid repository name');
  }
  return {
    repoId: `${owner}/${repo}`.toLowerCase(),
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
  };
}

// Full pipeline: clone -> filter -> chunk -> embed -> store.
// onProgress(stage) lets a caller (e.g. a job worker) report status.
export async function ingestRepo(repoUrl, onProgress = () => {}) {
  const { repoId, cloneUrl } = parseRepoUrl(repoUrl);
  const startedAt = Date.now();
  let localPath;

  try {
    onProgress('cloning');
    try {
      localPath = await cloneRepo(cloneUrl);
    } catch (err) {
      // GitHub answers the same way for missing and private repos
      if (/repository.* not found|could not read Username/i.test(err.message)) {
        throw new IngestError('Repository not found. Only public repositories are supported');
      }
      throw err;
    }
    const commitSha = await getHeadSha(localPath);

    onProgress('filtering');
    const files = await listRelevantFiles(localPath);
    if (files.length === 0) {
      throw new IngestError('No ingestible files found in this repository');
    }
    if (files.length > MAX_FILES) {
      throw new IngestError(`Repository too large: ${files.length} files (limit ${MAX_FILES})`);
    }

    onProgress('chunking');
    const chunks = [];
        for (const file of files) chunks.push(...(await chunkFile(file)));
    for (const chunk of chunks) chunk.metadata.commitSha = commitSha;
    if (chunks.length > MAX_CHUNKS) {
      throw new IngestError(`Repository too large: ${chunks.length} chunks (limit ${MAX_CHUNKS})`);
    }

    onProgress('embedding');
    const vectors = await embedDocuments(chunks.map((c) => c.content));

    onProgress('storing');
    await ensureCollection();
    await deleteRepoVectors(repoId); // re-ingest replaces old data, never duplicates it
    await upsertChunks(repoId, chunks, vectors);

    onProgress('done');
    return {
      repoId,
      commitSha,
      files: files.length,
      chunks: chunks.length,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    };
  } finally {
    if (localPath) await cleanupClone(localPath);
  }
}