import { pool } from './pool.js';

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
};

const firstRow = (result) => result.rows[0] ?? null;

export async function saveRepo({ repoId, commitSha, files, chunks }) {
  await pool.query(SQL.saveRepo, [repoId, commitSha, files, chunks]);
}

export async function getRepo(repoId) {
  return firstRow(await pool.query(SQL.getRepo, [repoId]));
}

export async function createSession(repoId) {
  return firstRow(await pool.query(SQL.createSession, [repoId]));
}

export async function getSession(sessionId) {
  return firstRow(await pool.query(SQL.getSession, [sessionId]));
}

// Returns true if the session existed.
export async function deleteSession(sessionId) {
  const result = await pool.query(SQL.deleteSession, [sessionId]);
  return result.rowCount === 1;
}

export async function addMessage({ sessionId, role, content, sources = [], toolCalls = [] }) {
  // pg turns JavaScript arrays into PostgreSQL arrays, so make them JSON ourselves
  const values = [sessionId, role, content, JSON.stringify(sources), JSON.stringify(toolCalls)];
  return firstRow(await pool.query(SQL.addMessage, values));
}

export async function listMessages(sessionId) {
  return (await pool.query(SQL.listMessages, [sessionId])).rows;
}
