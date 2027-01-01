// Shapes of the data that moves between services. Anything used in only one file
// stays in that file.

// A file of a cloned repo that is worth ingesting.
export interface RepoFile {
  relativePath: string; // path inside the repo, used in citations
  fullPath: string; // path on this machine, used to read it
  sizeBytes: number;
}

// Where a piece of code came from.
export interface ChunkMetadata {
  relativePath: string;
  chunkIndex: number;
  startLine: number;
  endLine: number;
  commitSha?: string; // added after chunking. Very old chunks do not have it
}

// A piece of a file, before it is stored.
export interface Chunk {
  content: string;
  metadata: ChunkMetadata;
}

// A stored chunk that matched a search.
export interface SearchResult extends ChunkMetadata {
  repoId: string;
  content: string;
  score: number; // how close it is to the question, higher is closer
}

// One numbered source of an answer: [n] in the text points to it.
export interface Source {
  n: number;
  relativePath: string;
  startLine: number;
  endLine: number;
  score: number | null; // null when the lines came from read_file
  url: string;
}

// One tool the agent used. The model writes the arguments, so they can be anything.
export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  error?: string; // only there if the tool failed
}

// What the agent returns for one question.
export interface ChatAnswer {
  answer: string;
  sources: Source[];
  toolCalls: ToolCall[];
}

// Who wrote a message.
export type Role = 'user' | 'assistant';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

// The steps of an ingestion, in order.
export type IngestStage = 'cloning' | 'filtering' | 'chunking' | 'embedding' | 'storing' | 'done';

// How far a running ingestion is. The worker saves this with the job, and the API reads it.
export interface IngestProgress {
  stage: IngestStage;
  files: number | null; // each number is null until it is known
  chunks: number | null;
  chunksToEmbed: number | null; // fewer than chunks: repeated or stored text is skipped
  embeddedChunks: number | null;
  embeddingEndsAt: number | null; // our best guess, as a time in milliseconds
}

// What a finished ingestion reports.
export interface IngestResult {
  repoId: string;
  commitSha: string;
  files: number;
  chunks: number;
  seconds: number;
}
