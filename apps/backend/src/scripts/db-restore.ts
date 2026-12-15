import { loadBackupEnv, redactDatabaseUrl } from '../config/backup-env.js';
import { BackupStorageService } from '../infrastructure/backup/backup-storage.service.js';
import { BackupService } from '../infrastructure/backup/backup.service.js';

function parseCliArgs(argv: readonly string[]): {
  key?: string;
  latest: boolean;
  confirmTarget?: string;
} {
  let key: string | undefined;
  let latest = false;
  let confirmTarget: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--latest') {
      latest = true;
    } else if (arg === '--key' && argv[i + 1]) {
      key = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--key=')) {
      key = arg.slice('--key='.length);
    } else if (arg === '--confirm-target' && argv[i + 1]) {
      confirmTarget = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--confirm-target=')) {
      confirmTarget = arg.slice('--confirm-target='.length);
    }
  }

  return { key, latest, confirmTarget };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.confirmTarget) {
    throw new Error(
      'Missing required --confirm-target <databaseName> safety flag.',
    );
  }
  if (!args.key && !args.latest) {
    throw new Error('Specify --key <objectKey> or --latest.');
  }

  const config = loadBackupEnv();
  const storage = new BackupStorageService(config);
  const service = new BackupService(config, storage);

  console.log(
    `[db:restore] Verifying checksum/AES-GCM and restoring into ${redactDatabaseUrl(config.databaseUrl)}`,
  );

  const summary = await service.restoreBackup({
    key: args.key,
    latest: args.latest,
    confirmTarget: args.confirmTarget,
  });

  console.log(JSON.stringify({ status: 'ok', ...summary }, null, 2));
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[db:restore] FAILED: ${msg}`);
  process.exit(1);
});
