import { config } from '../config/env.ts';
import { GEMINI_BUSY_MESSAGE, isGeminiBusy } from '../config/gemini.ts';
import type { Chunk, IngestProgress, IngestResult } from '../types.ts';
import { cloneRepo, listRelevantFiles, cleanupClone, getHeadSha } from './github.service.ts';
import { chunkFile } from './chunking.service.ts';
import { embedDocuments } from './embedding.service.ts';
import {
  ensureCollection,
  deleteRepoVectors,
  getStoredVectors,
  upsertChunks,
} from './vectorstore.service.ts';

// Errors we raise on purpose; their messages are safe to show to users.
export class IngestError extends Error {}

// Updates some of the progress and passes all of it on.
type Report = (changes: Partial<IngestProgress>) => void;

// The message a user may see when ingestion fails; anything unexpected stays generic.
export function ingestErrorMessage(err: unknown): string {
  if (err instanceof IngestError) return err.message;
  if (isGeminiBusy(err)) return GEMINI_BUSY_MESSAGE;
  return 'Ingestion failed due to an internal error';
}

const GITHUB_URL_PATTERN =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const MAX_FILES = 500;

// Validate untrusted input and rebuild the clone URL ourselves,
// so nothing the user typed ever reaches `git clone` directly.
export function parseRepoUrl(repoUrl: unknown): { repoId: string; cloneUrl: string } {
  const [, owner, repo] = GITHUB_URL_PATTERN.exec(String(repoUrl).trim()) ?? [];
  if (!owner || !repo) {
    throw new IngestError('Only public https://github.com/<owner>/<repo> URLs are supported');
  }
  if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) {
    throw new IngestError('Invalid repository name');
  }
  return {
    repoId: `${owner}/${repo}`.toLowerCase(),
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
  };
}

// One vector per chunk, embedding only text this repo has no vector for yet.
// The vector depends only on the text, so it stays valid if a chunk moves.
async function getVectors(
  repoId: string,
  chunks: Chunk[],
  report: Report,
): Promise<number[][]> {
  const texts = chunks.map((c) => c.content);
  const vectors = await getStoredVectors(repoId, texts);
  const reused = texts.filter((text) => vectors.has(text)).length;

  const missing = [...new Set(texts)].filter((text) => !vectors.has(text));
  console.log(`${repoId}: reused ${reused}/${texts.length} chunks, embedding ${missing.length}`);
  report({ chunksToEmbed: missing.length, embeddedChunks: 0 });
  const embedded = await embedDocuments(missing, (embeddedChunks, secondsLeft) => {
    report({ embeddedChunks, embeddingEndsAt: Date.now() + secondsLeft * 1000 });
  });
  missing.forEach((text, i) => {
    const vector = embedded[i];
    if (vector) vectors.set(text, vector);
  });

  return texts.map((text) => {
    const vector = vectors.get(text);
    if (!vector) throw new Error('A chunk was not embedded');
    return vector;
  });
}

// Full pipeline: clone -> filter -> chunk -> embed -> store.
// onProgress lets a caller (e.g. a job worker) report how far it is.
export async function ingestRepo(
  repoUrl: string,
  onProgress: (progress: IngestProgress) => void = () => {},
): Promise<IngestResult> {
  const { repoId, cloneUrl } = parseRepoUrl(repoUrl);
  const startedAt = Date.now();
  let localPath: string | undefined;

  let progress: IngestProgress = {
    stage: 'cloning',
    files: null,
    chunks: null,
    chunksToEmbed: null,
    embeddedChunks: null,
    embeddingEndsAt: null,
  };
  const report: Report = (changes) => {
    progress = { ...progress, ...changes };
    onProgress(progress);
  };

  try {
    report({ stage: 'cloning' });
    try {
      localPath = await cloneRepo(cloneUrl);
    } catch (err) {
      // GitHub answers the same way for missing and private repos
      const reason = err instanceof Error ? err.message : '';
      if (/repository.* not found|could not read Username/i.test(reason)) {
        throw new IngestError('Repository not found. Only public repositories are supported');
      }
      throw err;
    }
    const commitSha = await getHeadSha(localPath);

    report({ stage: 'filtering' });
    const files = await listRelevantFiles(localPath);
    if (files.length === 0) {
      throw new IngestError('No ingestible files found in this repository');
    }
    if (files.length > MAX_FILES) {
      throw new IngestError(`Repository too large: ${files.length} files (limit ${MAX_FILES})`);
    }

    report({ stage: 'chunking', files: files.length });
    const chunks: Chunk[] = [];
    for (const file of files) chunks.push(...(await chunkFile(file)));
    for (const chunk of chunks) chunk.metadata.commitSha = commitSha;
    const maxChunks = config.maxChunksPerRepo;
    if (chunks.length > maxChunks) {
      throw new IngestError(`Repository too large: ${chunks.length} chunks (limit ${maxChunks})`);
    }

    report({ stage: 'embedding', chunks: chunks.length });
    await ensureCollection();
    const vectors = await getVectors(repoId, chunks, report);

    report({ stage: 'storing', embeddingEndsAt: null });
    // Store the new chunks before deleting the old ones, so a failure in between
    // never loses vectors we have already paid for.
    const newIds = await upsertChunks(repoId, chunks, vectors);
    await deleteRepoVectors(repoId, newIds);

    report({ stage: 'done' });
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