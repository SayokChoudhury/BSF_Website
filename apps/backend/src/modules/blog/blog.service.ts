import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sanitizeRichText } from '../../common/utils/html-sanitizer.util.js';
import {
  ACTIVE_MEDIA_REF_SELECT,
  assertMediaAssetExists,
  mapActiveMediaRef,
} from '../../common/utils/media-ref.util.js';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { getBackendEnv } from '../../config/env.schema.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { verifyPreviewToken } from '../pages/preview-token.util.js';
import type {
  BlogArticleView,
  CreateBlogArticleInput,
  ListAdminBlogQueryInput,
  ListPublicBlogQueryInput,
  UpdateBlogArticleInput,
} from './blog.schemas.js';

const BLOG_INCLUDE = {
  coverMedia: {
    select: ACTIVE_MEDIA_REF_SELECT,
  },
} satisfies Prisma.BlogArticleInclude;

type BlogWithMedia = Prisma.BlogArticleGetPayload<{
  include: typeof BLOG_INCLUDE;
}>;

function mapBlogArticle(row: BlogWithMedia): BlogArticleView {
  const coverMedia = mapActiveMediaRef(row.coverMedia);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    content: row.content,
    topic: row.topic,
    authorName: row.authorName,
    isMedicalTopic: row.isMedicalTopic,
    medicallyReviewed: row.medicallyReviewed,
    reviewerName: row.reviewerName,
    coverMediaId: coverMedia ? row.coverMediaId : null,
    coverMedia,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages awareness blog articles with HTML XSS sanitization,
 * topic/search queries, and mandatory medical-review verification for medical topics.
 */
@Injectable()
export class BlogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicArticles(query: ListPublicBlogQueryInput): Promise<{
    data: BlogArticleView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.BlogArticleWhereInput = {
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
      ...(query.topic
        ? { topic: { equals: query.topic, mode: 'insensitive' } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { excerpt: { contains: query.search, mode: 'insensitive' } },
              { topic: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.blogArticle.findMany({
        where,
        include: BLOG_INCLUDE,
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.blogArticle.count({ where }),
    ]);

    return {
      data: rows.map(mapBlogArticle),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getPublicArticleBySlug(slug: string): Promise<BlogArticleView> {
    const article = await this.prisma.blogArticle.findFirst({
      where: {
        slug: slug.trim().toLowerCase(),
        status: ContentStatus.PUBLISHED,
        deletedAt: null,
      },
      include: BLOG_INCLUDE,
    });

    if (!article) {
      throw new NotFoundException('Blog article not found.');
    }

    return mapBlogArticle(article);
  }

  async getDraftPreviewArticleBySlug(
    slug: string,
    token: string | undefined,
  ): Promise<BlogArticleView> {
    const normalizedSlug = slug.trim().toLowerCase();
    const secret = getBackendEnv().PREVIEW_SECRET;
    verifyPreviewToken(token, 'blog', normalizedSlug, secret);

    const article = await this.prisma.blogArticle.findFirst({
      where: {
        slug: normalizedSlug,
        deletedAt: null,
      },
      include: BLOG_INCLUDE,
    });

    if (!article) {
      throw new NotFoundException('Blog article not found.');
    }

    return mapBlogArticle(article);
  }

  async listAdminArticles(query: ListAdminBlogQueryInput): Promise<{
    data: BlogArticleView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.BlogArticleWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.topic
        ? { topic: { equals: query.topic, mode: 'insensitive' } }
        : {}),
      ...(query.isMedicalTopic !== undefined
        ? { isMedicalTopic: query.isMedicalTopic }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { slug: { contains: query.search, mode: 'insensitive' } },
              { excerpt: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.blogArticle.findMany({
        where,
        include: BLOG_INCLUDE,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.blogArticle.count({ where }),
    ]);

    return {
      data: rows.map(mapBlogArticle),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminArticleById(id: string): Promise<BlogArticleView> {
    const article = await this.findActiveArticleOrThrow(id);
    return mapBlogArticle(article);
  }

  async createArticle(
    input: CreateBlogArticleInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<BlogArticleView> {
    await this.assertUniqueActiveSlug(input.slug);
    await assertMediaAssetExists(
      this.prisma,
      input.coverMediaId,
      'coverMediaId',
    );

    const created = await this.prisma.blogArticle.create({
      data: {
        slug: input.slug,
        title: input.title,
        excerpt: input.excerpt,
        content: sanitizeRichText(input.content),
        topic: input.topic,
        authorName: input.authorName,
        isMedicalTopic: input.isMedicalTopic,
        medicallyReviewed: input.medicallyReviewed,
        reviewerName: input.reviewerName ?? null,
        coverMediaId: input.coverMediaId ?? null,
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        status: ContentStatus.DRAFT,
      },
      include: BLOG_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'BLOG_ARTICLE_CREATED',
      resourceType: 'BLOG_ARTICLE',
      resourceId: created.id,
      metadata: {
        slug: created.slug,
        topic: created.topic,
        isMedicalTopic: created.isMedicalTopic,
        medicallyReviewed: created.medicallyReviewed,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapBlogArticle(created);
  }

  async updateArticle(
    id: string,
    input: UpdateBlogArticleInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<BlogArticleView> {
    const existing = await this.findActiveArticleOrThrow(id);

    if (input.slug && input.slug !== existing.slug) {
      await this.assertUniqueActiveSlug(input.slug, existing.id);
    }

    if (input.coverMediaId !== undefined) {
      await assertMediaAssetExists(
        this.prisma,
        input.coverMediaId,
        'coverMediaId',
      );
    }

    const nextIsMedical = input.isMedicalTopic ?? existing.isMedicalTopic;
    const nextMedicallyReviewed =
      input.medicallyReviewed ?? existing.medicallyReviewed;

    if (
      existing.status === ContentStatus.PUBLISHED &&
      nextIsMedical &&
      !nextMedicallyReviewed
    ) {
      throw new BadRequestException(
        'Published medical-topic articles cannot have medicallyReviewed set to false.',
      );
    }

    const updated = await this.prisma.blogArticle.update({
      where: { id: existing.id },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.excerpt !== undefined ? { excerpt: input.excerpt } : {}),
        ...(input.content !== undefined
          ? { content: sanitizeRichText(input.content) }
          : {}),
        ...(input.topic !== undefined ? { topic: input.topic } : {}),
        ...(input.authorName !== undefined
          ? { authorName: input.authorName }
          : {}),
        ...(input.isMedicalTopic !== undefined
          ? { isMedicalTopic: input.isMedicalTopic }
          : {}),
        ...(input.medicallyReviewed !== undefined
          ? { medicallyReviewed: input.medicallyReviewed }
          : {}),
        ...(input.reviewerName !== undefined
          ? { reviewerName: input.reviewerName }
          : {}),
        ...(input.coverMediaId !== undefined
          ? { coverMediaId: input.coverMediaId }
          : {}),
        ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
        ...(input.seoDescription !== undefined
          ? { seoDescription: input.seoDescription }
          : {}),
      },
      include: BLOG_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'BLOG_ARTICLE_UPDATED',
      resourceType: 'BLOG_ARTICLE',
      resourceId: updated.id,
      metadata: {
        slug: updated.slug,
        isMedicalTopic: updated.isMedicalTopic,
        medicallyReviewed: updated.medicallyReviewed,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['blog', 'home']);
    }

    return mapBlogArticle(updated);
  }

  async publishArticle(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<BlogArticleView> {
    const existing = await this.findActiveArticleOrThrow(id);

    if (existing.isMedicalTopic && !existing.medicallyReviewed) {
      throw new BadRequestException(
        'Medical-topic articles cannot be published without medical review confirmation (medicallyReviewed = true).',
      );
    }

    const published = await this.prisma.blogArticle.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
      include: BLOG_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'BLOG_ARTICLE_PUBLISHED',
      resourceType: 'BLOG_ARTICLE',
      resourceId: published.id,
      metadata: {
        slug: published.slug,
        isMedicalTopic: published.isMedicalTopic,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['blog', 'home']);

    return mapBlogArticle(published);
  }

  async unpublishArticle(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<BlogArticleView> {
    const existing = await this.findActiveArticleOrThrow(id);

    const unpublished = await this.prisma.blogArticle.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
      include: BLOG_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'BLOG_ARTICLE_UNPUBLISHED',
      resourceType: 'BLOG_ARTICLE',
      resourceId: unpublished.id,
      metadata: { slug: unpublished.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['blog', 'home']);

    return mapBlogArticle(unpublished);
  }

  async deleteArticle(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveArticleOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.blogArticle.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'BLOG_ARTICLE_DELETED',
      resourceType: 'BLOG_ARTICLE',
      resourceId: existing.id,
      metadata: { slug: existing.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['blog', 'home']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveArticleOrThrow(id: string): Promise<BlogWithMedia> {
    const article = await this.prisma.blogArticle.findFirst({
      where: { id, deletedAt: null },
      include: BLOG_INCLUDE,
    });
    if (!article) {
      throw new NotFoundException('Blog article not found.');
    }
    return article;
  }

  private async assertUniqueActiveSlug(
    slug: string,
    excludeId?: string,
  ): Promise<void> {
    const conflict = await this.prisma.blogArticle.findFirst({
      where: {
        slug,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (conflict) {
      throw new ConflictException(
        `A blog article with slug "${slug}" already exists.`,
      );
    }
  }
}
