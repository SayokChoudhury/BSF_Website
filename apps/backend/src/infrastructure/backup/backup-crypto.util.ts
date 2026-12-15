import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  type DecipherGCM,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Transform, type Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const BACKUP_MAGIC_HEADER = Buffer.from('BSFBKP01', 'ascii');
export const BACKUP_IV_BYTES = 12;
export const BACKUP_AUTH_TAG_BYTES = 16;
export const BACKUP_HEADER_BYTES =
  BACKUP_MAGIC_HEADER.length + BACKUP_IV_BYTES;
export const BACKUP_MIN_ENCRYPTED_BYTES =
  BACKUP_HEADER_BYTES + BACKUP_AUTH_TAG_BYTES;

export interface EncryptedStreamResult {
  plaintextSha256: string;
  plaintextBytes: number;
  encryptedSha256: string;
  encryptedBytes: number;
}

export interface DecryptedStreamResult {
  plaintextSha256: string;
  plaintextBytes: number;
}

/**
 * Validates that a key buffer matches AES-256 requirements (32 bytes).
 */
function assertAes256Key(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error('AES-256-GCM encryption key must be exactly 32 bytes.');
  }
}

/**
 * Streaming AES-256-GCM cipher transform emitting:
 *   [8B "BSFBKP01"][12B random IV][ciphertext...][16B authTag]
 * Constant O(chunkSize) memory footprint regardless of dump size.
 */
export function createBackupEncryptTransform(key: Buffer): Transform {
  assertAes256Key(key);
  const iv = randomBytes(BACKUP_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  let headerEmitted = false;

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        if (!headerEmitted) {
          this.push(BACKUP_MAGIC_HEADER);
          this.push(iv);
          headerEmitted = true;
        }
        const encrypted = cipher.update(chunk);
        if (encrypted.length > 0) {
          this.push(encrypted);
        }
        callback();
      } catch (err) {
        callback(err instanceof Error ? err : new Error(String(err)));
      }
    },
    flush(callback) {
      try {
        if (!headerEmitted) {
          this.push(BACKUP_MAGIC_HEADER);
          this.push(iv);
          headerEmitted = true;
        }
        const finalChunk = cipher.final();
        if (finalChunk.length > 0) {
          this.push(finalChunk);
        }
        this.push(cipher.getAuthTag());
        callback();
      } catch (err) {
        callback(err instanceof Error ? err : new Error(String(err)));
      }
    },
  });
}

/**
 * Streaming AES-256-GCM decipher transform parsing:
 *   [8B "BSFBKP01"][12B IV][ciphertext...][16B trailing authTag]
 * Holds only header bytes + a 16-byte sliding tail buffer in RAM.
 */
export function createBackupDecryptTransform(key: Buffer): Transform {
  assertAes256Key(key);
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let decipher: DecipherGCM | null = null;
  let tail: Buffer<ArrayBufferLike> = Buffer.alloc(0);

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        let data: Buffer<ArrayBufferLike> =
          pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;

        if (!decipher) {
          if (data.length < BACKUP_HEADER_BYTES) {
            pending = data;
            callback();
            return;
          }
          const header = data.subarray(0, BACKUP_MAGIC_HEADER.length);
          if (!header.equals(BACKUP_MAGIC_HEADER)) {
            throw new Error(
              'Invalid encrypted backup header (expected BSFBKP01).',
            );
          }
          const iv = data.subarray(
            BACKUP_MAGIC_HEADER.length,
            BACKUP_HEADER_BYTES,
          );
          decipher = createDecipheriv('aes-256-gcm', key, iv);
          data = data.subarray(BACKUP_HEADER_BYTES);
          pending = Buffer.alloc(0);
        }

        const combined = tail.length > 0 ? Buffer.concat([tail, data]) : data;
        if (combined.length <= BACKUP_AUTH_TAG_BYTES) {
          tail = combined;
          callback();
          return;
        }

        const cipherBody = combined.subarray(
          0,
          combined.length - BACKUP_AUTH_TAG_BYTES,
        );
        tail = Buffer.from(
          combined.subarray(combined.length - BACKUP_AUTH_TAG_BYTES),
        );

        const decrypted = decipher.update(cipherBody);
        if (decrypted.length > 0) {
          this.push(decrypted);
        }
        callback();
      } catch (err) {
        callback(err instanceof Error ? err : new Error(String(err)));
      }
    },
    flush(callback) {
      try {
        if (!decipher || tail.length !== BACKUP_AUTH_TAG_BYTES) {
          throw new Error(
            'Encrypted backup stream is truncated or missing AES-GCM authentication tag.',
          );
        }
        decipher.setAuthTag(tail);
        const finalChunk = decipher.final();
        if (finalChunk.length > 0) {
          this.push(finalChunk);
        }
        callback();
      } catch (err) {
        callback(err instanceof Error ? err : new Error(String(err)));
      }
    },
  });
}

/**
 * Encrypts a readable pg_dump stream directly into a destination writable stream
 * while tracking both plaintext and ciphertext SHA-256 digests and sizes.
 */
export async function encryptBackupStream(
  input: Readable,
  output: Writable,
  key: Buffer,
): Promise<EncryptedStreamResult> {
  const plaintextHash = createHash('sha256');
  const encryptedHash = createHash('sha256');
  let plaintextBytes = 0;
  let encryptedBytes = 0;

  const plainMeter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      plaintextBytes += chunk.length;
      plaintextHash.update(chunk);
      callback(null, chunk);
    },
  });

  const cipherMeter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      encryptedBytes += chunk.length;
      encryptedHash.update(chunk);
      callback(null, chunk);
    },
  });

  await pipeline(
    input,
    plainMeter,
    createBackupEncryptTransform(key),
    cipherMeter,
    output,
  );

  return {
    plaintextSha256: plaintextHash.digest('hex'),
    plaintextBytes,
    encryptedSha256: encryptedHash.digest('hex'),
    encryptedBytes,
  };
}

/**
 * Computes SHA-256 hex digest and byte length of a local file using streaming IO.
 */
export async function computeFileSha256(
  filePath: string,
): Promise<{ sha256: string; bytes: number }> {
  const fileStat = await stat(filePath);
  const hash = createHash('sha256');
  await pipeline(
    createReadStream(filePath),
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        callback();
      },
    }),
  );
  return {
    sha256: hash.digest('hex'),
    bytes: fileStat.size,
  };
}

/**
 * Decrypts an encrypted backup file into a target file path, verifying
 * the AES-256-GCM authentication tag before returning.
 */
export async function decryptBackupFile(
  encryptedFilePath: string,
  decryptedFilePath: string,
  key: Buffer,
): Promise<DecryptedStreamResult> {
  const plainHash = createHash('sha256');
  let plaintextBytes = 0;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      plaintextBytes += chunk.length;
      plainHash.update(chunk);
      callback(null, chunk);
    },
  });

  await pipeline(
    createReadStream(encryptedFilePath),
    createBackupDecryptTransform(key),
    meter,
    createWriteStream(decryptedFilePath, { mode: 0o600 }),
  );

  return {
    plaintextSha256: plainHash.digest('hex'),
    plaintextBytes,
  };
}
