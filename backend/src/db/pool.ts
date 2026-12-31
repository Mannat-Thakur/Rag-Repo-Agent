import pg from 'pg';
import { config } from '../config/env.ts';

// A pool keeps a few connections open and shares them, because opening a new one
// for every query is slow. It connects on the first query, not on import.
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // fail quickly if the database is down or does not answer
  connectionTimeoutMillis: 2000,
  query_timeout: 3000,
});

// Node stops the whole process if an 'error' event has no listener, so a lost
// connection must always have one. The pool reports connections that are idle...
pool.on('error', (err) => console.error('PostgreSQL connection problem:', err.message));
// ...but not ones in use. There the running query fails too, and that is handled
// where the query is made, so nothing more is needed here.
pool.on('connect', (client) => client.on('error', () => {}));
