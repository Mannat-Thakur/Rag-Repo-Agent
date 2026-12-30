// Real PostgreSQL, but a separate test database: your data is not touched.
// Start PostgreSQL first, from the repo root: docker compose up -d --wait
import assert from 'node:assert/strict';
import pg from 'pg';
import { config } from '../src/config/env.js';

const url = new URL(config.databaseUrl);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Only run this against a local database');

const admin = new pg.Client({ connectionString: config.databaseUrl, connectionTimeoutMillis: 2000 });
try {
  await admin.connect();
} catch {
  console.error('Cannot reach PostgreSQL. Run "docker compose up -d --wait" in the repo root.');
  process.exit(1);
}
await admin.query('DROP DATABASE IF EXISTS rag_repo_agent_test WITH (FORCE)');
await admin.query('CREATE DATABASE rag_repo_agent_test');

// Point the app at the test database before loading its database code.
url.pathname = '/rag_repo_agent_test';
config.databaseUrl = url.href;
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const db = await import('../src/db/queries.js');

const migrate = (direction) =>
  runMigrations({ databaseUrl: config.databaseUrl, direction, log: () => {} });
const tables = async () => {
  const { rows } = await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1");
  return rows.map((row) => row.table_name);
};
const count = async (table) => // only called with the fixed names below
  Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
const rejects = (promise, constraint) =>
  assert.rejects(promise, (err) => err.constraint === constraint);
const TABLES = ['chat_sessions', 'messages', 'pgmigrations', 'repos'];

try {
  assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, 'rag_repo_agent_test');
  assert.equal((await migrate('up')).length, 1);
  assert.deepEqual(await tables(), TABLES);
  assert.deepEqual(await migrate('up'), []);
  console.log('ok: the migration creates 3 tables, and running it again changes nothing');

  // repos
  const repo = { repoId: 'owner/repo', commitSha: 'aaa', files: 3, chunks: 10 };
  await db.saveRepo(repo);
  const first = await db.getRepo('owner/repo');
  await db.saveRepo({ ...repo, commitSha: 'bbb', chunks: 12 });
  const second = await db.getRepo('owner/repo');
  assert.deepEqual([second.commitSha, second.fileCount, second.chunkCount], ['bbb', 3, 12]);
  assert.deepEqual(second.createdAt, first.createdAt);
  assert.ok(second.ingestedAt > first.ingestedAt);
  assert.equal(await count('repos'), 1);
  await rejects(db.saveRepo({ ...repo, repoId: 'Owner/Repo' }), 'repos_id_check');
  console.log('ok: ingesting a repo again updates its row, and ids must be lowercase');

  // sessions and messages
  const session = await db.createSession('owner/repo');
  const other = await db.createSession('owner/repo');
  assert.match(session.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(await db.getSession(session.id), session);
  const attack = "'); DROP TABLE messages; --";
  const sources = [{ n: 1, relativePath: 'a.js', startLine: 1, score: null }];
  const toolCalls = [{ name: 'read_file', args: { path: 'a.js' } }];
  await db.addMessage({ sessionId: session.id, role: 'user', content: attack });
  await db.addMessage({
    sessionId: session.id, role: 'assistant', content: 'Answer [1]', sources, toolCalls,
  });
  await db.addMessage({ sessionId: other.id, role: 'user', content: 'other chat' });
  const messages = await db.listMessages(session.id);
  assert.deepEqual(
    messages.map((m) => [m.role, m.content, m.sources, m.toolCalls]),
    [['user', attack, [], []], ['assistant', 'Answer [1]', sources, toolCalls]]);
  assert.deepEqual((await db.recentMessages(session.id, 1)).map((m) => m.content), ['Answer [1]']);
  assert.deepEqual((await db.recentMessages(session.id, 6)).map((m) => m.role), ['user', 'assistant']);
  console.log('ok: messages come back in order with their JSON, and SQL in a question is just text');

  // relations
  const nobody = '00000000-0000-4000-8000-000000000000';
  await rejects(db.createSession('not/ingested'), 'chat_sessions_repo_id_fkey');
  await rejects(db.addMessage({ sessionId: nobody, role: 'user', content: 'x' }), 'messages_session_id_fkey');
  await rejects(db.addMessage({ sessionId: session.id, role: 'system', content: 'x' }), 'messages_role_check');
  await rejects(pool.query('DELETE FROM repos WHERE id = $1', ['owner/repo']), 'chat_sessions_repo_id_fkey');
  console.log('ok: no session without a repo, no message without a session, no deleting a repo with chats');

  // indexes: tables this small are always read in full, so forbid that and check the plan
  const client = await pool.connect();
  const plan = async (sql, values) =>
    JSON.stringify((await client.query(`EXPLAIN (FORMAT JSON) ${sql}`, values)).rows);
  await client.query('SET enable_seqscan = off');
  const listPlan = await plan(db.SQL.listMessages, [session.id]);
  assert.match(listPlan, /messages_session_id_id_idx/);
  const byRepo = await plan('SELECT id FROM chat_sessions WHERE repo_id = $1', ['owner/repo']);
  assert.match(byRepo, /chat_sessions_repo_id_idx/);
  client.release(true); // close it, so the setting does not leak to other queries
  console.log('ok: PostgreSQL can use both indexes');

  // cascade
  assert.equal(await db.deleteSession(session.id), true);
  assert.equal(await db.getSession(session.id), null);
  assert.deepEqual(await db.listMessages(session.id), []);
  assert.equal((await db.listMessages(other.id)).length, 1);
  assert.equal(await count('repos'), 1);
  assert.equal(await db.deleteSession(session.id), false);
  console.log('ok: deleting a session deletes its messages, but not other chats or the repo');

  // undo
  assert.equal((await migrate('down')).length, 1);
  assert.deepEqual(await tables(), ['pgmigrations']);
  assert.equal((await migrate('up')).length, 1);
  assert.deepEqual(await tables(), TABLES);
  assert.equal(await count('messages'), 0);
  console.log('ok: undoing the migration removes the tables, and it can run again');

  console.log('\nAll checks passed');
} finally {
  await pool.end();
  await admin.query('DROP DATABASE rag_repo_agent_test WITH (FORCE)');
  await admin.end();
}
