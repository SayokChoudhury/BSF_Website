import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type ListMediaQueryInput,
  listMediaQuerySchema,
  MAX_MEDIA_UPLOAD_BYTES,
  type MediaAssetView,
  mediaUuidParamSchema,
  type UpdateMediaBodyInput,
  updateMediaBodySchema,
  UpdateMediaSwaggerDto,
  type UploadedImageFile,
  type UploadMediaBodyInput,
  uploadMediaBodySchema,
} from './media.schemas.js';
import { MediaService } from './media.service.js';

@ApiTags('Admin Media')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/media')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List uploaded media assets (paginated & filterable)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'category', required: false, example: 'gallery' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'consentVerified', required: false, enum: ['true', 'false'] })
  @ApiResponse({ status: 200, description: 'Paginated media asset list' })
  async listMedia(
    @Query(new ZodValidationPipe(listMediaQuerySchema))
    query: ListMediaQueryInput,
  ) {
    return this.mediaService.listMedia(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('media:upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_MEDIA_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Upload and optimize an image (validates magic bytes, strips EXIF, converts to WebP)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'altText', 'category'],
      properties: {
        file: { type: 'string', format: 'binary' },
        altText: {
          type: 'string',
          example: 'Outreach workshop session at Bolpur',
        },
        category: { type: 'string', example: 'gallery' },
        consentVerified: { type: 'boolean', default: false },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Image optimized and stored' })
  @ApiResponse({ status: 413, description: 'File exceeds 5 MB limit' })
  @ApiResponse({ status: 422, description: 'Invalid image bytes or metadata' })
  async uploadMedia(
    @UploadedFile() file: UploadedImageFile | undefined,
    @Body(new ZodValidationPipe(uploadMediaBodySchema))
    body: UploadMediaBodyInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<MediaAssetView> {
    return this.mediaService.uploadMedia(
      file,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('media:upload')
  @ApiOperation({
    summary:
      'Update media asset metadata, consent, or the image focus crop',
  })
  @ApiBody({ type: UpdateMediaSwaggerDto })
  @ApiResponse({ status: 200, description: 'Media metadata updated' })
  @ApiResponse({ status: 404, description: 'Media asset not found' })
  async updateMedia(
    @Param('id', new ZodValidationPipe(mediaUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateMediaBodySchema))
    body: UpdateMediaBodyInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<MediaAssetView> {
    return this.mediaService.updateMedia(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('media:delete')
  @ApiOperation({
    summary:
      'Soft-delete an unreferenced media asset and remove object from storage',
  })
  @ApiResponse({ status: 200, description: 'Media asset deleted' })
  @ApiResponse({
    status: 409,
    description: 'Asset is still referenced by published content',
  })
  async deleteMedia(
    @Param('id', new ZodValidationPipe(mediaUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.mediaService.deleteMedia(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
