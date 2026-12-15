import { loadBackupEnv } from '../config/backup-env.js';
import { BackupStorageService } from '../infrastructure/backup/backup-storage.service.js';
import { BackupService } from '../infrastructure/backup/backup.service.js';

async function main(): Promise<void> {
  const config = loadBackupEnv();
  const storage = new BackupStorageService(config);
  const service = new BackupService(config, storage);

  const entries = await service.listBackups();
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        bucket: config.s3Bucket,
        count: entries.length,
        backups: entries,
      },
      null,
      2,
    ),
  );
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[db:backups:list] FAILED: ${msg}`);
  process.exit(1);
});
