import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, env } from 'prisma/config';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node ./node_modules/tsx/dist/cli.mjs prisma/seed.ts',
  },
  datasource: {
    url:
      process.env.DIRECT_URL?.trim() ||
      process.env.BSF_DATABASE_URL?.trim() ||
      env('DATABASE_URL'),
  },
});
