import { BadRequestException, ConflictException } from '@nestjs/common';
import { ContentStatus } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import {
  createFaqCategorySchema,
  createFaqSchema,
} from '../../src/modules/faqs/faqs.schemas.js';
import { FaqsService } from '../../src/modules/faqs/faqs.service.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'cm@bsf.local',
  fullName: 'Content Manager',
  lastLoginAt: null,
  roles: ['CONTENT_MANAGER'],
  permissions: ['content:read_draft', 'content:write', 'content:publish'],
};
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const FAQ_ID = '33333333-3333-4333-8333-333333333333';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('FAQ Zod Schemas', () => {
  it('normalizes valid category slugs and enforces valid UUIDs on FAQ creation', () => {
    const categoryResult = createFaqCategorySchema.safeParse({
      name: 'Visiting Hours',
      slug: ' Visiting-Hours ',
      displayOrder: '3',
    });
    expect(categoryResult.success).toBe(true);
    if (categoryResult.success) {
      expect(categoryResult.data.slug).toBe('visiting-hours');
      expect(categoryResult.data.displayOrder).toBe(3);
    }

    const badFaq = createFaqSchema.safeParse({
      categoryId: 'not-a-uuid',
      question: 'Short',
      answer: 'Also valid length',
    });
    expect(badFaq.success).toBe(false);
  });
});

describe('FaqsService', () => {
  it('rejects duplicate category name or slug with 409 ConflictException', async () => {
    const prisma = {
      faqCategory: {
        findFirst: vi.fn().mockResolvedValue({ id: CATEGORY_ID }),
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.createCategory(
        {
          name: 'General Rehabilitation',
          slug: 'general-rehabilitation',
          displayOrder: 0,
        },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks deleting an FAQ category when FAQs still reference it', async () => {
    const deleteCategoryMock = vi.fn();
    const prisma = {
      faqCategory: {
        findUnique: vi.fn().mockResolvedValue({
          id: CATEGORY_ID,
          slug: 'general-rehabilitation',
        }),
        delete: deleteCategoryMock,
      },
      faq: {
        count: vi.fn().mockResolvedValue(2),
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.deleteCategory(CATEGORY_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ConflictException);
    expect(deleteCategoryMock).not.toHaveBeenCalled();
  });

  it('rejects creating an FAQ when categoryId does not exist', async () => {
    const prisma = {
      faqCategory: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.createFaq(
        {
          categoryId: CATEGORY_ID,
          question: 'How do families schedule a clinical consultation?',
          answer: '<p>Please contact the front desk team.</p>',
          displayOrder: 0,
        },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('sanitizes HTML in FAQ answers when creating a draft FAQ', async () => {
    const now = new Date();
    const faqCreateMock = vi.fn().mockImplementation(
      ({
        data,
      }: {
        data: {
          categoryId: string;
          question: string;
          answer: string;
          displayOrder: number;
          status: ContentStatus;
        };
      }) =>
        Promise.resolve({
          id: FAQ_ID,
          categoryId: data.categoryId,
          category: {
            id: CATEGORY_ID,
            name: 'General Rehabilitation',
            slug: 'general-rehabilitation',
          },
          question: data.question,
          answer: data.answer,
          displayOrder: data.displayOrder,
          status: data.status,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
    );

    const recordAuditMock = vi.fn();
    const prisma = {
      faqCategory: {
        findUnique: vi.fn().mockResolvedValue({ id: CATEGORY_ID }),
      },
      faq: {
        create: faqCreateMock,
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: recordAuditMock } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const created = await service.createFaq(
      {
        categoryId: CATEGORY_ID,
        question: 'What documents are needed for assessment?',
        answer:
          '<p onclick="alert(1)">Bring prior discharge notes.</p><script>steal()</script>',
        displayOrder: 1,
      },
      ACTOR,
      CLIENT_INFO,
    );

    expect(created.status).toBe(ContentStatus.DRAFT);
    expect(created.answer).toContain('<p>Bring prior discharge notes.</p>');
    expect(created.answer).not.toContain('<script');
    expect(created.answer).not.toContain('onclick');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FAQ_CREATED',
        resourceType: 'FAQ',
        resourceId: FAQ_ID,
      }),
    );
  });

  it('filters out empty categories from public FAQs and preserves ordering', async () => {
    const prisma = {
      faqCategory: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'cat-empty',
            name: 'Empty Category',
            slug: 'empty-category',
            displayOrder: 0,
            faqs: [],
          },
          {
            id: CATEGORY_ID,
            name: 'General Rehabilitation',
            slug: 'general-rehabilitation',
            displayOrder: 1,
            faqs: [
              {
                id: FAQ_ID,
                question: 'Sample published FAQ question?',
                answer: '<p>Sample published answer.</p>',
                displayOrder: 0,
              },
            ],
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const groups = await service.listPublicFaqs();
    expect(groups).toHaveLength(1);
    expect(groups[0]?.slug).toBe('general-rehabilitation');
    expect(groups[0]?.faqs).toHaveLength(1);
  });

  it('publishes an FAQ, records FAQ_PUBLISHED audit entry, and revalidates faqs tag', async () => {
    const now = new Date();
    const recordAuditMock = vi.fn();
    const revalidateTagsMock = vi.fn();

    const prisma = {
      faq: {
        findFirst: vi.fn().mockResolvedValue({
          id: FAQ_ID,
          categoryId: CATEGORY_ID,
          category: {
            id: CATEGORY_ID,
            name: 'General Rehabilitation',
            slug: 'general-rehabilitation',
          },
          question: 'Published question?',
          answer: '<p>Answer body.</p>',
          displayOrder: 0,
          status: ContentStatus.DRAFT,
          publishedAt: null,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
        update: vi.fn().mockResolvedValue({
          id: FAQ_ID,
          categoryId: CATEGORY_ID,
          category: {
            id: CATEGORY_ID,
            name: 'General Rehabilitation',
            slug: 'general-rehabilitation',
          },
          question: 'Published question?',
          answer: '<p>Answer body.</p>',
          displayOrder: 0,
          status: ContentStatus.PUBLISHED,
          publishedAt: now,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
      },
    } as unknown as PrismaService;

    const service = new FaqsService(
      prisma,
      { record: recordAuditMock } as unknown as AuditLogsService,
      { revalidateTags: revalidateTagsMock } as unknown as RevalidationService,
    );

    const published = await service.publishFaq(FAQ_ID, ACTOR, CLIENT_INFO);
    expect(published.status).toBe(ContentStatus.PUBLISHED);
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FAQ_PUBLISHED',
        resourceType: 'FAQ',
        resourceId: FAQ_ID,
      }),
    );
    expect(revalidateTagsMock).toHaveBeenCalledWith(['faqs']);
  });
});
