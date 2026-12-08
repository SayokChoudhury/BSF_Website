/**
 * PM2 Process Profile — Dedicated 1 vCPU / 2 GB RAM Low-Memory VPS Deployment
 *
 * Uses direct Node entrypoints instead of `npm run start` wrappers to save
 * ~100-140 MB RAM, caps V8 heap size to prevent Linux OOM kills, and binds
 * strictly to 127.0.0.1 behind Nginx.
 */
module.exports = {
  apps: [
    {
      name: 'bsf-backend',
      cwd: './apps/backend',
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=384',
      max_memory_restart: '420M',
      env: {
        NODE_ENV: 'production',
        PORT: '4000',
        TRUST_PROXY_HOPS: '1',
        PG_POOL_MAX: '5',
        SHARP_MEMORY_CACHE_MB: '20',
        SHARP_CONCURRENCY: '1',
      },
    },
    {
      name: 'bsf-frontend',
      cwd: './apps/frontend',
      script: './node_modules/next/dist/bin/next',
      args: 'start -p 3000 -H 127.0.0.1',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=384',
      max_memory_restart: '420M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
