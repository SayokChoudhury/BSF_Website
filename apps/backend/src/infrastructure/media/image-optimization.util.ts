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
  minWidth?: number;
  minHeight?: number;
  limitInputPixels?: number;
  fit?: keyof FitEnum;
  orientation?: 'landscape' | 'portrait';
  quality: number;
  effort?: number;
  label: string;
}

export const DEFAULT_MAX_INPUT_PIXELS = 40_000_000; // 40 MP decompression-bomb guard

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

  const limitInputPixels = options.limitInputPixels ?? DEFAULT_MAX_INPUT_PIXELS;

  let processed: { data: Buffer; info: OutputInfo };
  try {
    const metadata = await sharp(file.buffer, {
      failOn: 'error',
      limitInputPixels,
    }).metadata();

    const orientedWidth =
      metadata.orientation && metadata.orientation >= 5
        ? metadata.height
        : metadata.width;
    const orientedHeight =
      metadata.orientation && metadata.orientation >= 5
        ? metadata.width
        : metadata.height;

    if (
      options.orientation &&
      typeof orientedWidth === 'number' &&
      typeof orientedHeight === 'number' &&
      (options.orientation === 'landscape'
        ? orientedWidth <= orientedHeight
        : orientedHeight <= orientedWidth)
    ) {
      throw new UnprocessableEntityException({
        code: 'IMAGE_ORIENTATION_INVALID',
        message: `Uploaded ${options.label} must use ${options.orientation} orientation.`,
      });
    }

    if (
      (options.minWidth &&
        typeof orientedWidth === 'number' &&
        orientedWidth < options.minWidth) ||
      (options.minHeight &&
        typeof orientedHeight === 'number' &&
        orientedHeight < options.minHeight)
    ) {
      const recommendation =
        options.orientation === 'portrait'
          ? ' (recommended 1080×1920px portrait)'
          : options.orientation === 'landscape'
            ? ' (recommended 1600×900px landscape)'
            : '';
      throw new UnprocessableEntityException({
        code: 'IMAGE_RESOLUTION_TOO_LOW',
        message: `Uploaded ${options.label} resolution (${String(orientedWidth ?? 0)}×${String(orientedHeight ?? 0)}px) is too low. Minimum required is ${String(options.minWidth ?? 1)}×${String(options.minHeight ?? 1)}px${recommendation}.`,
      });
    }

    // Auto-orient first; omitting withMetadata() strips all EXIF/GPS camera metadata.
    processed = await sharp(file.buffer, {
      failOn: 'error',
      limitInputPixels,
    })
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
  } catch (err) {
    if (err instanceof UnprocessableEntityException) {
      throw err;
    }
    throw new UnprocessableEntityException({
      code: 'INVALID_IMAGE_DATA',
      message: `Uploaded ${options.label} is corrupted, exceeds pixel safety limits, or cannot be processed.`,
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
