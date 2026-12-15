import { loadBackupEnv, redactDatabaseUrl } from '../config/backup-env.js';
import { BackupStorageService } from '../infrastructure/backup/backup-storage.service.js';
import { BackupService } from '../infrastructure/backup/backup.service.js';

async function main(): Promise<void> {
  const config = loadBackupEnv();
  const storage = new BackupStorageService(config);
  const service = new BackupService(config, storage);

  console.log(
    `[db:backup] Starting encrypted pg_dump from ${redactDatabaseUrl(config.databaseUrl)} -> bucket="${config.s3Bucket}"`,
  );

  const summary = await service.createBackup();
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        objectKey: summary.objectKey,
        metaKey: summary.metaKey,
        createdAt: summary.createdAt,
        plaintextBytes: summary.plaintextBytes,
        encryptedBytes: summary.encryptedBytes,
        encryptedSha256: summary.encryptedSha256,
        prunedCount: summary.prunedCount,
      },
      null,
      2,
    ),
  );
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[db:backup] FAILED: ${msg}`);
  process.exit(1);
});
