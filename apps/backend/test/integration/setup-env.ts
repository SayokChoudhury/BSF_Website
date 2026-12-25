import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDir, '../../.env');

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else if (!process.env.CI && process.env.DATABASE_URL) {
  process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
    /\/bsf_db(?=\?|$)/,
    '/bsf_test_db',
  );
}

// Safety guard: integration/E2E tests MUST NEVER execute against remote,
// Pre-Production, or Production PostgreSQL databases.
if (process.env.DATABASE_URL) {
  const parsed = new URL(process.env.DATABASE_URL);
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\/+/, '').toLowerCase();
  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const isTestDb =
    dbName.includes('test') || dbName.includes('drill') || dbName === 'bsf_test_db';
  if (!isLocalHost || !isTestDb) {
    throw new Error(
      `[Test Environment Safety Guard] Refusing to run integration tests against host="${host}" db="${dbName}". Only local test databases (e.g. localhost/bsf_test_db) are permitted.`,
    );
  }
}
