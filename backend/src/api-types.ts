// What the API receives and returns, as JSON. The website will use these same shapes,
// so this file must not import anything that only works on the server.
import type { ChatAnswer, IngestResult, IngestStage, JobStatus, Role } from './types.ts';

// Every failed request.
export interface ErrorResponse {
  error: string; // safe to show to users
}

// GET /health
export interface HealthResponse {
  status: 'ok';
  service: string;
}

// POST /ingest
export interface IngestRequest {
  repoUrl: string;
}

export interface StartIngestResponse {
  jobId: string;
  status: JobStatus;
}

// GET /ingest/:jobId
export interface IngestStatusResponse {
  jobId: string;
  status: JobStatus;
  stage: IngestStage | null; // null while waiting
  result: IngestResult | null; // only when completed
  error: string | null; // only when failed
  repoId: string; // "owner/repo"
  jobsAhead: number | null; // only while waiting in line: how many repos go first
  willRetry: boolean; // an attempt failed, and the job is waiting to start again

  // Progress. Each number is null until it is known.
  files: number | null;
  chunks: number | null;
  chunksToEmbed: number | null; // fewer than chunks: repeated or stored text is skipped
  embeddedChunks: number | null;
  secondsLeft: number | null; // an estimate, only while embedding
}

// POST /chat
export interface ChatRequest {
  repoId: string; // "owner/repo"
  question: string;
  sessionId?: string | null; // leave out to start a new chat
}

export interface ChatResponse extends ChatAnswer {
  sessionId: string | null; // null when a new chat could not be saved
}

// GET /chats/:sessionId
export interface SavedMessage extends Omit<ChatAnswer, 'answer'> {
  role: Role;
  content: string;
  createdAt: string; // JSON has no dates, so they are sent as text
}

export interface SavedChatResponse {
  sessionId: string;
  repoId: string;
  createdAt: string;
  messages: SavedMessage[];
}

// A request body before it is checked: we know which fields to look for, but each one
// can be missing or have any type. Users can send whatever they want.
export type Unchecked<Body> = { [Field in keyof Body]?: unknown };
