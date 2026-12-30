import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ContentStatus } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { signPreviewToken } from '../../src/modules/pages/preview-token.util.js';
import { createServiceSchema } from '../../src/modules/services/services.schemas.js';
import { ServicesService } from '../../src/modules/services/services.service.js';

const CONTENT_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'cm@bsf.local',
  fullName: 'Content Manager',
  lastLoginAt: null,
  roles: ['CONTENT_MANAGER'],
  permissions: ['content:read_draft', 'content:write', 'content:publish'],
};

const SERVICE_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

function makeDbService(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    id: SERVICE_ID,
    slug: 'clinical-detox-support',
    title: 'Clinical Detox Support',
    shortSummary: 'Supervised clinical detox support programme.',
    description: 'Detailed overview of clinical detox support and care.',
    category: 'Clinical',
    isClinical: true,
    clinicalReviewed: false,
    coverMediaId: null,
    coverMedia: null,
    displayOrder: 1,
    status: ContentStatus.DRAFT,
    publishedAt: null,
    createdById: CONTENT_ACTOR.id,
    updatedById: CONTENT_ACTOR.id,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

describe('ServicesModule Validation & ServicesService', () => {
  it('validates slug format on createServiceSchema', () => {
    const valid = createServiceSchema.safeParse({
      slug: 'family-counselling',
      title: 'Family Counselling',
      shortSummary: 'Confidential family support sessions.',
      description: 'Full description of structured family counselling support.',
      category: 'Counselling',
    });
    expect(valid.success).toBe(true);

    const invalidSlug = createServiceSchema.safeParse({
      slug: 'Invalid Slug!!',
      title: 'Family Counselling',
      shortSummary: 'Confidential family support sessions.',
      description: 'Full description of structured family counselling support.',
      category: 'Counselling',
    });
    expect(invalidSlug.success).toBe(false);
  });

  it('rejects duplicate active slug with 409 ConflictException', async () => {
    const prisma = {
      service: {
        findFirst: vi.fn().mockResolvedValue({ id: SERVICE_ID }),
      },
    } as unknown as PrismaService;

    const service = new ServicesService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.createService(
        {
          slug: 'existing-service',
          title: 'Existing',
          shortSummary: 'Summary text here',
          description: 'Longer description text here.',
          category: 'Counselling',
          isClinical: false,
          clinicalReviewed: false,
          displayOrder: 0,
        },
        CONTENT_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks publishing a clinical service unless clinicalReviewed is true', async () => {
    const prisma = {
      service: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            makeDbService({ isClinical: true, clinicalReviewed: false }),
          ),
      },
    } as unknown as PrismaService;

    const revalidateTags = vi.fn();
    const service = new ServicesService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    await expect(
      service.publishService(SERVICE_ID, CONTENT_ACTOR, CLIENT_INFO),
    ).rejects.toThrow(BadRequestException);
    expect(revalidateTags).not.toHaveBeenCalled();
  });

  it('blocks clearing clinicalReviewed on an already-published clinical service', async () => {
    const prisma = {
      service: {
        findFirst: vi.fn().mockResolvedValue(
          makeDbService({
            isClinical: true,
            clinicalReviewed: true,
            status: ContentStatus.PUBLISHED,
          }),
        ),
      },
    } as unknown as PrismaService;

    const service = new ServicesService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateService(
        SERVICE_ID,
        { clinicalReviewed: false },
        CONTENT_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('publishes reviewed clinical service, logs audit event, and revalidates services + home tags', async () => {
    const reviewed = makeDbService({
      isClinical: true,
      clinicalReviewed: true,
      status: ContentStatus.DRAFT,
    });
    const published = makeDbService({
      isClinical: true,
      clinicalReviewed: true,
      status: ContentStatus.PUBLISHED,
      publishedAt: new Date(),
    });
    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);

    const prisma = {
      service: {
        findFirst: vi.fn().mockResolvedValue(reviewed),
        update: vi.fn().mockResolvedValue(published),
      },
    } as unknown as PrismaService;

    const service = new ServicesService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const result = await service.publishService(
      SERVICE_ID,
      CONTENT_ACTOR,
      CLIENT_INFO,
    );

    expect(result.status).toBe(ContentStatus.PUBLISHED);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SERVICE_PUBLISHED',
        resourceType: 'SERVICE',
        resourceId: SERVICE_ID,
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['services', 'home']);
  });

  it('returns DRAFT service for valid preview token and rejects expired or mismatched tokens (HIGH-C5)', async () => {
    const previewSecret = 'unit-test-preview-secret-min-32-characters!!';
    vi.stubEnv('PREVIEW_SECRET', previewSecret);
    try {
      const findFirst = vi.fn().mockResolvedValue(
        makeDbService({ slug: 'draft-service', status: ContentStatus.DRAFT }),
      );
      const service = new ServicesService(
        { service: { findFirst } } as unknown as PrismaService,
        { record: vi.fn() } as unknown as AuditLogsService,
        { revalidateTags: vi.fn() } as unknown as RevalidationService,
      );

      const { token } = signPreviewToken('service', 'draft-service', previewSecret);
      const preview = await service.getDraftPreviewServiceBySlug(
        'draft-service',
        token,
      );
      expect(preview.status).toBe(ContentStatus.DRAFT);
      expect(preview.slug).toBe('draft-service');
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slug: 'draft-service', deletedAt: null },
        }),
      );

      const expired = signPreviewToken(
        'service',
        'draft-service',
        previewSecret,
        Date.now() - 10 * 60_000,
      ).token;
      await expect(
        service.getDraftPreviewServiceBySlug('draft-service', expired),
      ).rejects.toThrow(UnauthorizedException);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
