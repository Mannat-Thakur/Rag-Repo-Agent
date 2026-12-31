import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { pool } from './pool.ts';

// The shape of the data in the tables. TypeScript trusts these and cannot look into
// the database, so they must match the SELECTs below and the files in migrations/.
export interface Repo {
  id: string; // "owner/repo" in lowercase
  commitSha: string;
  fileCount: number;
  chunkCount: number;
  createdAt: Date;
  ingestedAt: Date;
}

export interface ChatSession {
  id: string;
  repoId: string;
  createdAt: Date;
}

export type Role = 'user' | 'assistant';

// One numbered source of an answer.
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

export interface Message {
  id: string; // bigint: pg returns it as text, because it can be too large for a number
  role: Role;
  content: string;
  sources: Source[];
  toolCalls: ToolCall[];
  createdAt: Date;
}

// What the functions below take as input.
interface IngestedRepo {
  repoId: string;
  commitSha: string;
  files: number;
  chunks: number;
}

interface NewMessage {
  sessionId: string;
  role: Role;
  content: string;
  sources?: Source[];
  toolCalls?: ToolCall[];
}

interface Exchange {
  sessionId: string | null; // null starts a new session
  repoId: string;
  question: string;
  answer: string;
  sources: Source[];
  toolCalls: ToolCall[];
}

// Anything that can run a query: the pool, or the client of a running transaction.
type Database = Pick<PoolClient, 'query'>;

// Every query the app runs. Values are always passed as $1, $2, ..., never joined
// into the text, so PostgreSQL can never mistake user input for SQL.
export const SQL = {
  // Insert the repo, or update it if it was ingested before. created_at stays the same.
  saveRepo: `
    INSERT INTO repos (id, commit_sha, file_count, chunk_count)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (id) DO UPDATE SET
      commit_sha = EXCLUDED.commit_sha,
      file_count = EXCLUDED.file_count,
      chunk_count = EXCLUDED.chunk_count,
      ingested_at = now()`,

  getRepo: `
    SELECT id, commit_sha AS "commitSha", file_count AS "fileCount", chunk_count AS "chunkCount",
           created_at AS "createdAt", ingested_at AS "ingestedAt"
    FROM repos
    WHERE id = $1`,

  createSession: `
    INSERT INTO chat_sessions (repo_id)
    VALUES ($1)
    RETURNING id, repo_id AS "repoId", created_at AS "createdAt"`,

  getSession: `
    SELECT id, repo_id AS "repoId", created_at AS "createdAt"
    FROM chat_sessions
    WHERE id = $1`,

  // Lock the session until the transaction ends, so two questions sent at the same
  // time are saved one after the other and each answer stays next to its question.
  lockSession: `
    SELECT id
    FROM chat_sessions
    WHERE id = $1
    FOR UPDATE`,

  // The messages go too, because of ON DELETE CASCADE.
  deleteSession: `
    DELETE FROM chat_sessions
    WHERE id = $1`,

  addMessage: `
    INSERT INTO messages (session_id, role, content, sources, tool_calls)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, created_at AS "createdAt"`,

  listMessages: `
    SELECT id, role, content, sources, tool_calls AS "toolCalls", created_at AS "createdAt"
    FROM messages
    WHERE session_id = $1
    ORDER BY id`,

  // The newest $2 messages, oldest first: take them from the end, then turn them around.
  recentMessages: `
    SELECT role, content
    FROM (
      SELECT id, role, content
      FROM messages
      WHERE session_id = $1
      ORDER BY id DESC
      LIMIT $2
    ) AS recent
    ORDER BY id`,
};

// <Row> stands for whichever row type the query returns.
function firstRow<Row extends QueryResultRow>(result: QueryResult<Row>): Row | null {
  return result.rows[0] ?? null;
}

export async function saveRepo({ repoId, commitSha, files, chunks }: IngestedRepo): Promise<void> {
  await pool.query(SQL.saveRepo, [repoId, commitSha, files, chunks]);
}

export async function getRepo(repoId: string): Promise<Repo | null> {
  return firstRow(await pool.query<Repo>(SQL.getRepo, [repoId]));
}

export async function createSession(
  repoId: string,
  db: Database = pool,
): Promise<ChatSession | null> {
  return firstRow(await db.query<ChatSession>(SQL.createSession, [repoId]));
}

export async function getSession(sessionId: string): Promise<ChatSession | null> {
  return firstRow(await pool.query<ChatSession>(SQL.getSession, [sessionId]));
}

// Returns true if the session existed.
export async function deleteSession(sessionId: string): Promise<boolean> {
  const result = await pool.query(SQL.deleteSession, [sessionId]);
  return result.rowCount === 1;
}

export async function addMessage(
  { sessionId, role, content, sources = [], toolCalls = [] }: NewMessage,
  db: Database = pool,
): Promise<Pick<Message, 'id' | 'createdAt'> | null> {
  // pg turns JavaScript arrays into PostgreSQL arrays, so make them JSON ourselves
  const values = [sessionId, role, content, JSON.stringify(sources), JSON.stringify(toolCalls)];
  return firstRow(await db.query<Pick<Message, 'id' | 'createdAt'>>(SQL.addMessage, values));
}

// Save a question and its answer together: either both are stored or neither is.
// Without a sessionId, the new session is part of the same transaction.
// Returns the session id, or null if the session was deleted in the meantime.
export async function saveExchange({
  sessionId,
  repoId,
  question,
  answer,
  sources,
  toolCalls,
}: Exchange): Promise<string | null> {
  const client = await pool.connect();
  let failed = true;
  try {
    await client.query('BEGIN');
    const session = sessionId
      ? firstRow(await client.query<Pick<ChatSession, 'id'>>(SQL.lockSession, [sessionId]))
      : await createSession(repoId, client);
    if (session) {
      await addMessage({ sessionId: session.id, role: 'user', content: question }, client);
      await addMessage(
        { sessionId: session.id, role: 'assistant', content: answer, sources, toolCalls },
        client,
      );
    }
    await client.query('COMMIT');
    failed = false;
    return session?.id ?? null;
  } finally {
    // After an error, close the connection: PostgreSQL then undoes the transaction.
    client.release(failed);
  }
}

export async function recentMessages(
  sessionId: string,
  limit: number,
): Promise<Pick<Message, 'role' | 'content'>[]> {
  return (await pool.query<Pick<Message, 'role' | 'content'>>(SQL.recentMessages, [sessionId, limit])).rows;
}

export async function listMessages(sessionId: string): Promise<Message[]> {
  return (await pool.query<Message>(SQL.listMessages, [sessionId])).rows;
}
