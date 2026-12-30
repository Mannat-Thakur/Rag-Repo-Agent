import pg from 'pg';
import { config } from '../config/env.js';

// A pool keeps a few connections open and shares them, because opening a new one
// for every query is slow. It connects on the first query, not on import.
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: 2000, // fail quickly if the database is down
});

// Without this, losing an idle connection would crash the whole process.
pool.on('error', (err) => console.error('PostgreSQL connection problem:', err.message));
