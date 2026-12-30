// Usage: npm run migrate        run all new migrations
//        npm run migrate:undo   undo the latest one. This deletes the data in its tables!
import { config } from '../src/config/env.js';
import { runMigrations } from '../src/db/migrate.js';

const direction = process.argv[2];
if (!['up', 'down'].includes(direction)) {
  console.error('Usage: node scripts/migrate.mjs up|down');
  process.exit(1);
}

const { hostname, pathname } = new URL(config.databaseUrl); // never print the password
console.log(`Database: ${pathname.slice(1)} on ${hostname}`);
try {
  const names = await runMigrations({ databaseUrl: config.databaseUrl, direction, log: () => {} });
  for (const name of names) console.log(`${direction === 'up' ? 'ran' : 'undid'}: ${name}`);
  if (names.length === 0) console.log('Nothing to do.');
} catch (err) {
  console.error('Migration failed, nothing was changed:', err.message || err.code);
  process.exitCode = 1;
}
