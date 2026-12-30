-- Up Migration

-- One row per ingested repository.
CREATE TABLE repos (
  id          text PRIMARY KEY CHECK (id = lower(id)), -- "owner/repo", the same id Qdrant uses
  commit_sha  text NOT NULL,                           -- the commit that was indexed
  file_count  integer NOT NULL CHECK (file_count >= 0),
  chunk_count integer NOT NULL CHECK (chunk_count >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),      -- first ingestion
  ingested_at timestamptz NOT NULL DEFAULT now()       -- latest ingestion
);

-- One row per conversation. There are no user accounts, so the id must be impossible to guess.
CREATE TABLE chat_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id    text NOT NULL REFERENCES repos (id) ON DELETE RESTRICT, -- a repo with chats cannot be deleted
  created_at timestamptz NOT NULL DEFAULT now()
);

-- PostgreSQL does not index foreign keys by itself. This finds the chats of a repo,
-- which PostgreSQL must also do whenever a repo is deleted.
CREATE INDEX chat_sessions_repo_id_idx ON chat_sessions (repo_id);

-- One row per question or answer.
CREATE TABLE messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- counts up, so it gives the order
  session_id uuid NOT NULL REFERENCES chat_sessions (id) ON DELETE CASCADE, -- deleted with its session
  role       text NOT NULL CHECK (role IN ('user', 'assistant')),
  content    text NOT NULL,
  sources    jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(sources) = 'array'),
  tool_calls jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(tool_calls) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Loads one conversation, already in order. Also used when a session is deleted.
CREATE INDEX messages_session_id_id_idx ON messages (session_id, id);

-- Down Migration

-- Reverse order: a table can only go once nothing points to it.
DROP TABLE messages;
DROP TABLE chat_sessions;
DROP TABLE repos;
