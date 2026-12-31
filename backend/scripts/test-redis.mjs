// Proves that data in Redis survives a restart. Restarts the local Redis container.
// Start Redis first, from the repo root: docker compose up -d --wait
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { config } from '../src/config/env.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const compose = (...args) =>
  execFileSync('docker', ['compose', ...args], { cwd: repoRoot, stdio: 'pipe' });

// This test restarts the container, so only run it against local Redis.
const { hostname } = new URL(config.redisUrl);
assert.ok(['127.0.0.1', 'localhost'].includes(hostname), 'REDIS_URL must point to local Redis');

async function connect() {
  // fail straight away instead of retrying forever
  const redis = new Redis(config.redisUrl, { lazyConnect: true, retryStrategy: () => null });
  redis.on('error', () => {}); // connect() below reports the problem
  try {
    await redis.connect();
  } catch {
    throw new Error('Cannot reach Redis. Run "docker compose up -d --wait" in the repo root.');
  }
  return redis;
}
// Redis picks a new run_id each time it starts
const runId = async (redis) => /run_id:(\w+)/.exec(await redis.info('server'))[1];

const key = `test:redis:${randomUUID()}`;
const value = `written at ${new Date().toISOString()}`;

let redis = await connect();
try {
  const [, appendonly] = await redis.config('GET', 'appendonly');
  const [, policy] = await redis.config('GET', 'maxmemory-policy');
  assert.equal(appendonly, 'yes');
  assert.equal(policy, 'noeviction');
  console.log(`ok: AOF is on and maxmemory-policy is ${policy}`);

  await redis.set(key, value, 'EX', 600); // expires by itself if this script crashes
  const before = await runId(redis);
  console.log('wrote:', value);
  redis.disconnect();

  console.log('restarting the Redis container...');
  compose('restart', 'redis');
  compose('up', '-d', '--wait', 'redis'); // wait until the health check passes

  redis = await connect();
  assert.notEqual(await runId(redis), before, 'Redis did not restart');
  console.log('ok: Redis really restarted (new run_id)');

  assert.equal(await redis.get(key), value);
  console.log('read: ', value);
  console.log('ok: the value survived the restart');
  await redis.del(key);
  console.log('\nAll checks passed');
} finally {
  redis.disconnect();
}
