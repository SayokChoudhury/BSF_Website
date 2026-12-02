import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sanitizeRichText } from '../../common/utils/html-sanitizer.util.js';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  AdminFaqCategoryView,
  AdminFaqView,
  CreateFaqCategoryInput,
  CreateFaqInput,
  ListAdminFaqsQueryInput,
  PublicFaqCategoryGroupView,
  UpdateFaqCategoryInput,
  UpdateFaqInput,
} from './faqs.schemas.js';

const FAQ_INCLUDE = {
  category: {
    select: { id: true, name: true, slug: true },
  },
} satisfies Prisma.FaqInclude;

type FaqWithCategory = Prisma.FaqGetPayload<{
  include: typeof FAQ_INCLUDE;
}>;

function mapAdminFaq(row: FaqWithCategory): AdminFaqView {
  return {
    id: row.id,
    categoryId: row.categoryId,
    category: row.category,
    question: row.question,
    answer: row.answer,
    displayOrder: row.displayOrder,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages public categorised FAQs and administrative FAQ / category CRUD.
 */
@Injectable()
export class FaqsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicFaqs(): Promise<PublicFaqCategoryGroupView[]> {
    const categories = await this.prisma.faqCategory.findMany({
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      include: {
        faqs: {
          where: {
            status: ContentStatus.PUBLISHED,
            deletedAt: null,
          },
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            question: true,
            answer: true,
            displayOrder: true,
          },
        },
      },
    });

    return categories
      .filter((category) => category.faqs.length > 0)
      .map((category) => ({
        id: category.id,
        name: category.name,
        slug: category.slug,
        displayOrder: category.displayOrder,
        faqs: category.faqs,
      }));
  }

  async listAdminCategories(): Promise<AdminFaqCategoryView[]> {
    const categories = await this.prisma.faqCategory.findMany({
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            faqs: { where: { deletedAt: null } },
          },
        },
      },
    });

    return categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      displayOrder: cat.displayOrder,
      faqCount: cat._count.faqs,
      createdAt: cat.createdAt.toISOString(),
      updatedAt: cat.updatedAt.toISOString(),
    }));
  }

  async createCategory(
    input: CreateFaqCategoryInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqCategoryView> {
    await this.assertCategoryUnique(input.name, input.slug);

    const created = await this.prisma.faqCategory.create({
      data: {
        name: input.name,
        slug: input.slug,
        displayOrder: input.displayOrder,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_CATEGORY_CREATED',
      resourceType: 'FAQ_CATEGORY',
      resourceId: created.id,
      metadata: { name: created.name, slug: created.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['faqs']);

    return {
      id: created.id,
      name: created.name,
      slug: created.slug,
      displayOrder: created.displayOrder,
      faqCount: 0,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async updateCategory(
    id: string,
    input: UpdateFaqCategoryInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqCategoryView> {
    const existing = await this.prisma.faqCategory.findUnique({
      where: { id },
      include: {
        _count: { select: { faqs: { where: { deletedAt: null } } } },
      },
    });
    if (!existing) {
      throw new NotFoundException('FAQ category not found.');
    }

    await this.assertCategoryUnique(input.name, input.slug, existing.id);

    const updated = await this.prisma.faqCategory.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_CATEGORY_UPDATED',
      resourceType: 'FAQ_CATEGORY',
      resourceId: updated.id,
      metadata: { name: updated.name, slug: updated.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['faqs']);

    return {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      displayOrder: updated.displayOrder,
      faqCount: existing._count.faqs,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteCategory(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.faqCategory.findUnique({
      where: { id },
      select: { id: true, slug: true },
    });
    if (!existing) {
      throw new NotFoundException('FAQ category not found.');
    }

    const referencingCount = await this.prisma.faq.count({
      where: { categoryId: existing.id },
    });
    if (referencingCount > 0) {
      throw new ConflictException(
        'Cannot delete FAQ category while FAQ records are assigned to it.',
      );
    }

    await this.prisma.faqCategory.delete({
      where: { id: existing.id },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_CATEGORY_DELETED',
      resourceType: 'FAQ_CATEGORY',
      resourceId: existing.id,
      metadata: { slug: existing.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['faqs']);

    return { deleted: true, id: existing.id };
  }

  async listAdminFaqs(query: ListAdminFaqsQueryInput): Promise<{
    data: AdminFaqView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.FaqWhereInput = {
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { question: { contains: query.search, mode: 'insensitive' } },
              { answer: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.faq.findMany({
        where,
        include: FAQ_INCLUDE,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.faq.count({ where }),
    ]);

    return {
      data: rows.map(mapAdminFaq),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminFaqById(id: string): Promise<AdminFaqView> {
    const faq = await this.findActiveFaqOrThrow(id);
    return mapAdminFaq(faq);
  }

  async createFaq(
    input: CreateFaqInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqView> {
    await this.assertCategoryExists(input.categoryId);

    const created = await this.prisma.faq.create({
      data: {
        categoryId: input.categoryId,
        question: input.question,
        answer: sanitizeRichText(input.answer),
        displayOrder: input.displayOrder,
        status: ContentStatus.DRAFT,
      },
      include: FAQ_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_CREATED',
      resourceType: 'FAQ',
      resourceId: created.id,
      metadata: { categoryId: created.categoryId },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminFaq(created);
  }

  async updateFaq(
    id: string,
    input: UpdateFaqInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqView> {
    const existing = await this.findActiveFaqOrThrow(id);

    if (input.categoryId && input.categoryId !== existing.categoryId) {
      await this.assertCategoryExists(input.categoryId);
    }

    const updated = await this.prisma.faq.update({
      where: { id: existing.id },
      data: {
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.question !== undefined ? { question: input.question } : {}),
        ...(input.answer !== undefined
          ? { answer: sanitizeRichText(input.answer) }
          : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
      },
      include: FAQ_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_UPDATED',
      resourceType: 'FAQ',
      resourceId: updated.id,
      metadata: { status: updated.status },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['faqs']);
    }

    return mapAdminFaq(updated);
  }

  async publishFaq(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqView> {
    const existing = await this.findActiveFaqOrThrow(id);

    const published = await this.prisma.faq.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
      include: FAQ_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_PUBLISHED',
      resourceType: 'FAQ',
      resourceId: published.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['faqs']);

    return mapAdminFaq(published);
  }

  async unpublishFaq(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminFaqView> {
    const existing = await this.findActiveFaqOrThrow(id);

    const unpublished = await this.prisma.faq.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
      include: FAQ_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_UNPUBLISHED',
      resourceType: 'FAQ',
      resourceId: unpublished.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['faqs']);

    return mapAdminFaq(unpublished);
  }

  async deleteFaq(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveFaqOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.faq.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FAQ_DELETED',
      resourceType: 'FAQ',
      resourceId: existing.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['faqs']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveFaqOrThrow(id: string): Promise<FaqWithCategory> {
    const faq = await this.prisma.faq.findFirst({
      where: { id, deletedAt: null },
      include: FAQ_INCLUDE,
    });
    if (!faq) {
      throw new NotFoundException('FAQ item not found.');
    }
    return faq;
  }

  private async assertCategoryExists(categoryId: string): Promise<void> {
    const exists = await this.prisma.faqCategory.findUnique({
      where: { id: categoryId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Referenced FAQ category was not found.');
    }
  }

  private async assertCategoryUnique(
    name: string | undefined,
    slug: string | undefined,
    excludeId?: string,
  ): Promise<void> {
    if (!name && !slug) {
      return;
    }

    const orClauses: Prisma.FaqCategoryWhereInput[] = [];
    if (name) {
      orClauses.push({ name: { equals: name, mode: 'insensitive' } });
    }
    if (slug) {
      orClauses.push({ slug: { equals: slug, mode: 'insensitive' } });
    }

    const conflict = await this.prisma.faqCategory.findFirst({
      where: {
        OR: orClauses,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (conflict) {
      throw new ConflictException(
        'An FAQ category with that name or slug already exists.',
      );
    }
  }
}
