import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ContentStatus,
  type Prisma,
  type Testimonial,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  AdminTestimonialView,
  CreateTestimonialInput,
  ListAdminTestimonialsQueryInput,
  PublicTestimonialView,
  UpdateTestimonialInput,
} from './testimonials.schemas.js';

function mapPublicTestimonial(row: Testimonial): PublicTestimonialView {
  return {
    id: row.id,
    authorDisplayName: row.authorDisplayName,
    relationLabel: row.relationLabel,
    quote: row.quote,
    displayOrder: row.displayOrder,
    publishedAt: row.publishedAt?.toISOString() ?? null,
  };
}

function mapAdminTestimonial(row: Testimonial): AdminTestimonialView {
  return {
    ...mapPublicTestimonial(row),
    consentDocumented: row.consentDocumented,
    consentReference: row.consentReference,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages public and administrative testimonials with strict documented consent gating.
 */
@Injectable()
export class TestimonialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicTestimonials(): Promise<PublicTestimonialView[]> {
    const rows = await this.prisma.testimonial.findMany({
      where: {
        status: ContentStatus.PUBLISHED,
        consentDocumented: true,
        deletedAt: null,
      },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.map(mapPublicTestimonial);
  }

  async listAdminTestimonials(query: ListAdminTestimonialsQueryInput): Promise<{
    data: AdminTestimonialView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.TestimonialWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.consentDocumented !== undefined
        ? { consentDocumented: query.consentDocumented }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.testimonial.findMany({
        where,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.testimonial.count({ where }),
    ]);

    return {
      data: rows.map(mapAdminTestimonial),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminTestimonialById(id: string): Promise<AdminTestimonialView> {
    const row = await this.findActiveTestimonialOrThrow(id);
    return mapAdminTestimonial(row);
  }

  async createTestimonial(
    input: CreateTestimonialInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminTestimonialView> {
    const created = await this.prisma.testimonial.create({
      data: {
        authorDisplayName: input.authorDisplayName,
        relationLabel: input.relationLabel ?? null,
        quote: input.quote,
        consentDocumented: input.consentDocumented,
        consentReference: input.consentReference ?? null,
        displayOrder: input.displayOrder,
        status: ContentStatus.DRAFT,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'TESTIMONIAL_CREATED',
      resourceType: 'TESTIMONIAL',
      resourceId: created.id,
      metadata: {
        consentDocumented: created.consentDocumented,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminTestimonial(created);
  }

  async updateTestimonial(
    id: string,
    input: UpdateTestimonialInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminTestimonialView> {
    const existing = await this.findActiveTestimonialOrThrow(id);

    const nextConsentDocumented =
      input.consentDocumented ?? existing.consentDocumented;
    if (existing.status === ContentStatus.PUBLISHED && !nextConsentDocumented) {
      throw new BadRequestException(
        'Published testimonials cannot have consentDocumented set to false.',
      );
    }

    const updated = await this.prisma.testimonial.update({
      where: { id: existing.id },
      data: {
        ...(input.authorDisplayName !== undefined
          ? { authorDisplayName: input.authorDisplayName }
          : {}),
        ...(input.relationLabel !== undefined
          ? { relationLabel: input.relationLabel }
          : {}),
        ...(input.quote !== undefined ? { quote: input.quote } : {}),
        ...(input.consentDocumented !== undefined
          ? { consentDocumented: input.consentDocumented }
          : {}),
        ...(input.consentReference !== undefined
          ? { consentReference: input.consentReference }
          : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'TESTIMONIAL_UPDATED',
      resourceType: 'TESTIMONIAL',
      resourceId: updated.id,
      metadata: {
        consentDocumented: updated.consentDocumented,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['testimonials', 'home']);
    }

    return mapAdminTestimonial(updated);
  }

  async publishTestimonial(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminTestimonialView> {
    const existing = await this.findActiveTestimonialOrThrow(id);

    if (!existing.consentDocumented) {
      throw new BadRequestException(
        'Testimonials cannot be published without documented consent (consentDocumented = true).',
      );
    }

    const published = await this.prisma.testimonial.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'TESTIMONIAL_PUBLISHED',
      resourceType: 'TESTIMONIAL',
      resourceId: published.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['testimonials', 'home']);

    return mapAdminTestimonial(published);
  }

  async unpublishTestimonial(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminTestimonialView> {
    const existing = await this.findActiveTestimonialOrThrow(id);

    const unpublished = await this.prisma.testimonial.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'TESTIMONIAL_UNPUBLISHED',
      resourceType: 'TESTIMONIAL',
      resourceId: unpublished.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['testimonials', 'home']);

    return mapAdminTestimonial(unpublished);
  }

  async deleteTestimonial(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveTestimonialOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.testimonial.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'TESTIMONIAL_DELETED',
      resourceType: 'TESTIMONIAL',
      resourceId: existing.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['testimonials', 'home']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveTestimonialOrThrow(id: string): Promise<Testimonial> {
    const item = await this.prisma.testimonial.findFirst({
      where: { id, deletedAt: null },
    });
    if (!item) {
      throw new NotFoundException('Testimonial not found.');
    }
    return item;
  }
}
