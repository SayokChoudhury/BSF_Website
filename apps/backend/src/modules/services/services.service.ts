import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { getBackendEnv } from '../../config/env.schema.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { verifyPreviewToken } from '../pages/preview-token.util.js';
import type {
  CreateServiceInput,
  ListAdminServicesQueryInput,
  ListPublicServicesQueryInput,
  ServiceView,
  UpdateServiceInput,
} from './services.schemas.js';

const SERVICE_INCLUDE = {
  coverMedia: {
    select: {
      id: true,
      publicUrl: true,
      altText: true,
      width: true,
      height: true,
      focusX: true,
      focusY: true,
      zoom: true,
      deletedAt: true,
    },
  },
} satisfies Prisma.ServiceInclude;

type ServiceWithMedia = Prisma.ServiceGetPayload<{
  include: typeof SERVICE_INCLUDE;
}>;

function mapService(row: ServiceWithMedia): ServiceView {
  const coverMedia =
    row.coverMedia && row.coverMedia.deletedAt === null
      ? {
          id: row.coverMedia.id,
          publicUrl: row.coverMedia.publicUrl,
          altText: row.coverMedia.altText,
          width: row.coverMedia.width,
          height: row.coverMedia.height,
          focusX: row.coverMedia.focusX ?? 50,
          focusY: row.coverMedia.focusY ?? 50,
          zoom: row.coverMedia.zoom ?? 1,
        }
      : null;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    shortSummary: row.shortSummary,
    description: row.description,
    category: row.category,
    isClinical: row.isClinical,
    clinicalReviewed: row.clinicalReviewed,
    coverMediaId: coverMedia ? row.coverMediaId : null,
    coverMedia,
    displayOrder: row.displayOrder,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages public and administrative rehabilitation services while enforcing
 * mandatory clinical review confirmation before any clinical service is published.
 */
@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicServices(
    query: ListPublicServicesQueryInput,
  ): Promise<ServiceView[]> {
    const rows = await this.prisma.service.findMany({
      where: {
        status: ContentStatus.PUBLISHED,
        deletedAt: null,
        ...(query.category
          ? { category: { equals: query.category, mode: 'insensitive' } }
          : {}),
      },
      include: SERVICE_INCLUDE,
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.map(mapService);
  }

  async getPublicServiceBySlug(slug: string): Promise<ServiceView> {
    const service = await this.prisma.service.findFirst({
      where: {
        slug: slug.trim().toLowerCase(),
        status: ContentStatus.PUBLISHED,
        deletedAt: null,
      },
      include: SERVICE_INCLUDE,
    });

    if (!service) {
      throw new NotFoundException('Service not found.');
    }

    return mapService(service);
  }

  async getDraftPreviewServiceBySlug(
    slug: string,
    token: string | undefined,
  ): Promise<ServiceView> {
    const normalizedSlug = slug.trim().toLowerCase();
    const secret = getBackendEnv().PREVIEW_SECRET;
    verifyPreviewToken(token, 'service', normalizedSlug, secret);

    const service = await this.prisma.service.findFirst({
      where: {
        slug: normalizedSlug,
        deletedAt: null,
      },
      include: SERVICE_INCLUDE,
    });

    if (!service) {
      throw new NotFoundException('Service not found.');
    }

    return mapService(service);
  }

  async listAdminServices(query: ListAdminServicesQueryInput): Promise<{
    data: ServiceView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.ServiceWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.category
        ? { category: { equals: query.category, mode: 'insensitive' } }
        : {}),
      ...(query.isClinical !== undefined
        ? { isClinical: query.isClinical }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { slug: { contains: query.search, mode: 'insensitive' } },
              { shortSummary: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.service.findMany({
        where,
        include: SERVICE_INCLUDE,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.service.count({ where }),
    ]);

    return {
      data: rows.map(mapService),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminServiceById(id: string): Promise<ServiceView> {
    const service = await this.findActiveServiceOrThrow(id);
    return mapService(service);
  }

  async createService(
    input: CreateServiceInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<ServiceView> {
    await this.assertUniqueActiveSlug(input.slug);
    await this.assertMediaExistsIfPresent(input.coverMediaId);

    const created = await this.prisma.service.create({
      data: {
        slug: input.slug,
        title: input.title,
        shortSummary: input.shortSummary,
        description: input.description,
        category: input.category,
        isClinical: input.isClinical,
        clinicalReviewed: input.clinicalReviewed,
        coverMediaId: input.coverMediaId ?? null,
        displayOrder: input.displayOrder,
        status: ContentStatus.DRAFT,
        createdById: actor.id,
        updatedById: actor.id,
      },
      include: SERVICE_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'SERVICE_CREATED',
      resourceType: 'SERVICE',
      resourceId: created.id,
      metadata: {
        slug: created.slug,
        isClinical: created.isClinical,
        clinicalReviewed: created.clinicalReviewed,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapService(created);
  }

  async updateService(
    id: string,
    input: UpdateServiceInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<ServiceView> {
    const existing = await this.findActiveServiceOrThrow(id);

    if (input.slug && input.slug !== existing.slug) {
      await this.assertUniqueActiveSlug(input.slug, existing.id);
    }

    if (input.coverMediaId !== undefined) {
      await this.assertMediaExistsIfPresent(input.coverMediaId);
    }

    const nextIsClinical = input.isClinical ?? existing.isClinical;
    const nextClinicalReviewed =
      input.clinicalReviewed ?? existing.clinicalReviewed;

    if (
      existing.status === ContentStatus.PUBLISHED &&
      nextIsClinical &&
      !nextClinicalReviewed
    ) {
      throw new BadRequestException(
        'Clinical services cannot remain published without clinical review confirmation.',
      );
    }

    const updated = await this.prisma.service.update({
      where: { id: existing.id },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.shortSummary !== undefined
          ? { shortSummary: input.shortSummary }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.isClinical !== undefined
          ? { isClinical: input.isClinical }
          : {}),
        ...(input.clinicalReviewed !== undefined
          ? { clinicalReviewed: input.clinicalReviewed }
          : {}),
        ...(input.coverMediaId !== undefined
          ? { coverMediaId: input.coverMediaId }
          : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
        updatedById: actor.id,
      },
      include: SERVICE_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'SERVICE_UPDATED',
      resourceType: 'SERVICE',
      resourceId: updated.id,
      metadata: {
        slug: updated.slug,
        isClinical: updated.isClinical,
        clinicalReviewed: updated.clinicalReviewed,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['services', 'home']);
    }

    return mapService(updated);
  }

  async publishService(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<ServiceView> {
    const existing = await this.findActiveServiceOrThrow(id);

    if (existing.isClinical && !existing.clinicalReviewed) {
      throw new BadRequestException(
        'Clinical services require clinical review confirmation before publishing.',
      );
    }

    const published = await this.prisma.service.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
        updatedById: actor.id,
      },
      include: SERVICE_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'SERVICE_PUBLISHED',
      resourceType: 'SERVICE',
      resourceId: published.id,
      metadata: {
        slug: published.slug,
        isClinical: published.isClinical,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['services', 'home']);

    return mapService(published);
  }

  async unpublishService(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<ServiceView> {
    const existing = await this.findActiveServiceOrThrow(id);

    const unpublished = await this.prisma.service.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.UNPUBLISHED,
        updatedById: actor.id,
      },
      include: SERVICE_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'SERVICE_UNPUBLISHED',
      resourceType: 'SERVICE',
      resourceId: unpublished.id,
      metadata: {
        slug: unpublished.slug,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['services', 'home']);

    return mapService(unpublished);
  }

  async deleteService(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveServiceOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.service.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
        updatedById: actor.id,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'SERVICE_DELETED',
      resourceType: 'SERVICE',
      resourceId: existing.id,
      metadata: {
        slug: existing.slug,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['services', 'home']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveServiceOrThrow(
    id: string,
  ): Promise<ServiceWithMedia> {
    const service = await this.prisma.service.findFirst({
      where: { id, deletedAt: null },
      include: SERVICE_INCLUDE,
    });
    if (!service) {
      throw new NotFoundException('Service not found.');
    }
    return service;
  }

  private async assertUniqueActiveSlug(
    slug: string,
    excludeId?: string,
  ): Promise<void> {
    const conflict = await this.prisma.service.findFirst({
      where: {
        slug,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (conflict) {
      throw new ConflictException(
        `A service with slug "${slug}" already exists.`,
      );
    }
  }

  private async assertMediaExistsIfPresent(
    coverMediaId?: string | null,
  ): Promise<void> {
    if (!coverMediaId) {
      return;
    }
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: coverMediaId, deletedAt: null },
      select: { id: true },
    });
    if (!asset) {
      throw new BadRequestException('Referenced coverMediaId was not found.');
    }
  }
}
