import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

interface MigrationOptions {
  databaseUrl: string;
  direction: 'up' | 'down';
  log?: (message: string) => void;
}

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations', import.meta.url));

// "up" runs every migration that has not run yet; "down" undoes only the latest one.
// The pgmigrations table in the database remembers which have run.
export async function runMigrations({
  databaseUrl,
  direction,
  log = console.log,
}: MigrationOptions): Promise<string[]> {
  const migrations = await runner({
    databaseUrl,
    direction,
    count: direction === 'down' ? 1 : Infinity,
    dir: MIGRATIONS_DIR,
    migrationsTable: 'pgmigrations',
    log,
  });
  return migrations.map((migration) => migration.name);
}
