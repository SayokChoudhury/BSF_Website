import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ZodValidationException } from '../../src/common/pipes/zod-validation.pipe.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { SettingsService } from '../../src/modules/settings/settings.service.js';

const ADMIN_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin User',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['settings:manage'],
};

const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('SettingsService', () => {
  it('masks bankDetails in public settings when bankDetailsAuthorized is false', async () => {
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'donation_info',
            valueJson: {
              enabled: true,
              introText: 'Support us',
              bankDetailsAuthorized: false,
              bankDetails: {
                accountName: 'Should Be Hidden',
                accountNumber: '123456',
                ifscCode: 'SBIN0001',
                bankName: 'SBI',
              },
            },
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.donation_info.bankDetailsAuthorized).toBe(false);
    expect(pub.donation_info.bankDetails).toBeNull();
  });

  it('throws 404 NotFoundException for unknown setting key', async () => {
    const service = new SettingsService(
      {} as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting(
        'unknown_key',
        { foo: 'bar' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects unknown fields, empty payloads, and unauthorized bank details with 422', async () => {
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting('contact_info', {}, ADMIN_ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'contact_info',
        { unexpectedField: 'oops' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'donation_info',
        {
          bankDetailsAuthorized: false,
          bankDetails: {
            accountName: 'BSF',
            accountNumber: '123456',
            ifscCode: 'SBIN0001',
            bankName: 'SBI',
          },
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'announcement_banner',
        { ctaUrl: 'javascript:alert(1)' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);
  });

  it('rejects missing mediaAsset references on site_identity updates', async () => {
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting(
        'site_identity',
        { logoMediaId: '44444444-4444-4444-8444-444444444444' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('persists validated partial update, logs WEBSITE_SETTING_UPDATED, and revalidates settings tag', async () => {
    const now = new Date();
    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);

    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue({
          id: '55555555-5555-4555-8555-555555555555',
          key: 'contact_info',
          valueJson: {
            address: 'Old Address',
            city: 'Bolpur',
            district: 'Birbhum',
            state: 'West Bengal',
            phones: ['+910000000000'],
            whatsappNumber: '+910000000000',
            email: 'info@bsf.local',
            officeHours: 'Mon-Fri',
            googleMapsEmbedUrl: '',
            googleMapsLink: '',
          },
        }),
        upsert: vi.fn(async ({ update }: { update: { valueJson: unknown } }) => ({
          id: '55555555-5555-4555-8555-555555555555',
          key: 'contact_info',
          valueJson: update.valueJson,
          updatedById: ADMIN_ACTOR.id,
          updatedAt: now,
        })),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const updated = await service.updateSetting(
      'contact_info',
      { officeHours: 'Mon-Sat 9 AM - 6 PM' },
      ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(updated.key).toBe('contact_info');
    expect(updated.valueJson.officeHours).toBe('Mon-Sat 9 AM - 6 PM');
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_SETTING_UPDATED',
        resourceType: 'WEBSITE_SETTING',
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['settings']);
  });
});
