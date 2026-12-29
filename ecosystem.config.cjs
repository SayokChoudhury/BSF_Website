/**
 * PM2 Process Profile — Hostinger KVM 1 (1 vCPU / 4 GB RAM) Single-vCPU Production Deployment
 *
 * Uses direct Node entrypoints instead of `npm run start` wrappers to save
 * ~100-140 MB RAM. Uses comfortable V8 heap ceilings for 4 GB RAM, keeps one
 * fork-mode process per app for the single CPU core, and binds strictly to
 * 127.0.0.1 behind Nginx.
 */
module.exports = {
  apps: [
    {
      name: 'bsf-backend',
      cwd: './apps/backend',
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=768',
      max_memory_restart: '900M',
      env: {
        NODE_ENV: 'production',
        PORT: '4000',
        HOST: '127.0.0.1',
        TRUST_PROXY_HOPS: '1',
        PG_POOL_MAX: '5',
        SHARP_MEMORY_CACHE_MB: '50',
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
      node_args: '--max-old-space-size=512',
      max_memory_restart: '640M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
