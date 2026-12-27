import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { loadStatementBrandingData } from '../../src/modules/finance/statement-queue.util.js';

describe('loadStatementBrandingData', () => {
  it('reads legacy site identity values and returns authority branding fields', async () => {
    const signatureId = '77777777-7777-4777-8777-777777777777';
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue({
          valueJson: {
            chairmanName: 'Dr. Legacy Name',
            chairmanDesignation: 'Director',
            chairmanSignatureMediaId: signatureId,
          },
        }),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: signatureId,
            storageKey: 'authority/signature.webp',
            publicUrl: 'https://cdn.example/authority.webp',
          },
        ]),
      },
    } as unknown as PrismaClient;
    const fetchMediaDataUri = vi
      .fn()
      .mockResolvedValue('data:image/webp;base64,AAAA');

    const branding = await loadStatementBrandingData(
      prisma,
      fetchMediaDataUri,
    );

    expect(branding.authorityName).toBe('Dr. Legacy Name');
    expect(branding.authorityDesignation).toBe('Director');
    expect(branding.authoritySignatureDataUri).toBe(
      'data:image/webp;base64,AAAA',
    );
    expect(fetchMediaDataUri).toHaveBeenCalledWith(
      'authority/signature.webp',
      'https://cdn.example/authority.webp',
    );
  });
});
