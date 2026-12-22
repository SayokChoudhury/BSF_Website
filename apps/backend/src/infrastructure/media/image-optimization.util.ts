import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import sharp, { type FitEnum, type OutputInfo } from 'sharp';
import {
  ALLOWED_MEDIA_MIME_TYPES,
  MAX_MEDIA_UPLOAD_BYTES,
  type UploadedImageFile,
} from '../../modules/media/media.schemas.js';

export interface OptimizeImageOptions {
  maxBytes?: number;
  allowedMimes?: Set<string>;
  maxWidth: number;
  maxHeight?: number;
  fit?: keyof FitEnum;
  quality: number;
  effort?: number;
  label: string;
}

export interface OptimizedWebpImageResult {
  buffer: Buffer;
  info: OutputInfo;
  inputMime: string;
}

/**
 * Shared image validation and EXIF-stripping WebP optimization pipeline used across
 * public Media Library uploads and private patient photograph uploads.
 */
export async function validateAndOptimizeImageToWebp(
  file: UploadedImageFile | undefined,
  options: OptimizeImageOptions,
): Promise<OptimizedWebpImageResult> {
  const maxBytes = options.maxBytes ?? MAX_MEDIA_UPLOAD_BYTES;
  const allowedMimes = options.allowedMimes ?? ALLOWED_MEDIA_MIME_TYPES;

  if (!file || !file.buffer || file.buffer.byteLength === 0) {
    throw new BadRequestException(`A ${options.label} file is required.`);
  }

  if (file.buffer.byteLength > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new BadRequestException(
      `${options.label.charAt(0).toUpperCase()}${options.label.slice(1)} exceeds the maximum allowed size of ${String(maxMb)} MB.`,
    );
  }

  const detectedType = await fileTypeFromBuffer(file.buffer);
  if (!detectedType || !allowedMimes.has(detectedType.mime)) {
    throw new UnprocessableEntityException({
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message:
        'Invalid file contents. Only JPEG, PNG, and WebP images are accepted.',
    });
  }

  let processed: { data: Buffer; info: OutputInfo };
  try {
    // Auto-orient first; omitting withMetadata() strips all EXIF/GPS camera metadata.
    processed = await sharp(file.buffer, { failOn: 'error' })
      .rotate()
      .resize({
        width: options.maxWidth,
        ...(options.maxHeight ? { height: options.maxHeight } : {}),
        ...(options.fit ? { fit: options.fit } : {}),
        withoutEnlargement: true,
      })
      .webp({
        quality: options.quality,
        ...(options.effort !== undefined ? { effort: options.effort } : {}),
      })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new UnprocessableEntityException({
      code: 'INVALID_IMAGE_DATA',
      message: `Uploaded ${options.label} is corrupted or cannot be processed.`,
    });
  }

  const outputType = await fileTypeFromBuffer(processed.data);
  if (
    processed.data.byteLength <= 0 ||
    processed.data.byteLength > maxBytes ||
    outputType?.mime !== 'image/webp'
  ) {
    throw new UnprocessableEntityException({
      code: 'INVALID_IMAGE_DATA',
      message: `Optimized ${options.label} failed final format/size verification.`,
    });
  }

  return {
    buffer: processed.data,
    info: processed.info,
    inputMime: detectedType.mime,
  };
}
