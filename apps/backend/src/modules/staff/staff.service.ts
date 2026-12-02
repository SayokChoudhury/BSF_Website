import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ACTIVE_MEDIA_REF_SELECT,
  assertMediaAssetExists,
  mapActiveMediaRef,
} from '../../common/utils/media-ref.util.js';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  AdminStaffMemberView,
  CreateStaffInput,
  ListAdminStaffQueryInput,
  PublicStaffMemberView,
  ReorderStaffInput,
  UpdateStaffInput,
} from './staff.schemas.js';

const STAFF_INCLUDE = {
  photoMedia: {
    select: ACTIVE_MEDIA_REF_SELECT,
  },
} satisfies Prisma.StaffMemberInclude;

type StaffWithPhoto = Prisma.StaffMemberGetPayload<{
  include: typeof STAFF_INCLUDE;
}>;

function mapPublicStaffMember(row: StaffWithPhoto): PublicStaffMemberView {
  return {
    id: row.id,
    fullName: row.fullName,
    designation: row.designation,
    // Hide unverified qualification claims from public visitors until explicitly verified.
    qualifications: row.qualificationsVerified ? row.qualifications : null,
    qualificationsVerified: row.qualificationsVerified,
    bio: row.bio,
    photoMedia: mapActiveMediaRef(row.photoMedia),
    displayOrder: row.displayOrder,
  };
}

function mapAdminStaffMember(row: StaffWithPhoto): AdminStaffMemberView {
  const photoMedia = mapActiveMediaRef(row.photoMedia);
  return {
    id: row.id,
    fullName: row.fullName,
    designation: row.designation,
    qualifications: row.qualifications,
    qualificationsVerified: row.qualificationsVerified,
    bio: row.bio,
    photoMediaId: photoMedia ? row.photoMediaId : null,
    photoMedia,
    displayOrder: row.displayOrder,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages staff profiles, qualification verification privacy gating,
 * display ordering, and frontend cache revalidation.
 */
@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicStaff(): Promise<PublicStaffMemberView[]> {
    const rows = await this.prisma.staffMember.findMany({
      where: {
        status: ContentStatus.PUBLISHED,
        deletedAt: null,
      },
      include: STAFF_INCLUDE,
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.map(mapPublicStaffMember);
  }

  async listAdminStaff(query: ListAdminStaffQueryInput): Promise<{
    data: AdminStaffMemberView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.StaffMemberWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.qualificationsVerified !== undefined
        ? { qualificationsVerified: query.qualificationsVerified }
        : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { designation: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.staffMember.findMany({
        where,
        include: STAFF_INCLUDE,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.staffMember.count({ where }),
    ]);

    return {
      data: rows.map(mapAdminStaffMember),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminStaffById(id: string): Promise<AdminStaffMemberView> {
    const row = await this.findActiveStaffOrThrow(id);
    return mapAdminStaffMember(row);
  }

  async createStaff(
    input: CreateStaffInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminStaffMemberView> {
    await assertMediaAssetExists(
      this.prisma,
      input.photoMediaId,
      'photoMediaId',
    );

    const created = await this.prisma.staffMember.create({
      data: {
        fullName: input.fullName,
        designation: input.designation,
        qualifications: input.qualifications ?? null,
        qualificationsVerified: input.qualificationsVerified,
        bio: input.bio,
        photoMediaId: input.photoMediaId ?? null,
        displayOrder: input.displayOrder,
        status: ContentStatus.DRAFT,
      },
      include: STAFF_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBER_CREATED',
      resourceType: 'STAFF_MEMBER',
      resourceId: created.id,
      metadata: {
        designation: created.designation,
        qualificationsVerified: created.qualificationsVerified,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminStaffMember(created);
  }

  async updateStaff(
    id: string,
    input: UpdateStaffInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminStaffMemberView> {
    const existing = await this.findActiveStaffOrThrow(id);

    if (input.photoMediaId !== undefined) {
      await assertMediaAssetExists(
        this.prisma,
        input.photoMediaId,
        'photoMediaId',
      );
    }

    const updated = await this.prisma.staffMember.update({
      where: { id: existing.id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.designation !== undefined
          ? { designation: input.designation }
          : {}),
        ...(input.qualifications !== undefined
          ? { qualifications: input.qualifications }
          : {}),
        ...(input.qualificationsVerified !== undefined
          ? { qualificationsVerified: input.qualificationsVerified }
          : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.photoMediaId !== undefined
          ? { photoMediaId: input.photoMediaId }
          : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
      },
      include: STAFF_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBER_UPDATED',
      resourceType: 'STAFF_MEMBER',
      resourceId: updated.id,
      metadata: {
        qualificationsVerified: updated.qualificationsVerified,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['staff', 'about']);
    }

    return mapAdminStaffMember(updated);
  }

  async reorderStaff(
    input: ReorderStaffInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ reorderedCount: number }> {
    const ids = input.items.map((item) => item.id);
    const activeRows = await this.prisma.staffMember.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });

    const foundSet = new Set(activeRows.map((row) => row.id));
    const missing = ids.filter((id) => !foundSet.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Staff member ID(s) not found: ${missing.join(', ')}`,
      );
    }

    await this.prisma.$transaction(
      input.items.map((item) =>
        this.prisma.staffMember.update({
          where: { id: item.id },
          data: { displayOrder: item.displayOrder },
        }),
      ),
    );

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBERS_REORDERED',
      resourceType: 'STAFF_MEMBER',
      metadata: {
        reorderedCount: input.items.length,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['staff', 'about']);

    return { reorderedCount: input.items.length };
  }

  async publishStaff(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminStaffMemberView> {
    const existing = await this.findActiveStaffOrThrow(id);

    const published = await this.prisma.staffMember.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
      include: STAFF_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBER_PUBLISHED',
      resourceType: 'STAFF_MEMBER',
      resourceId: published.id,
      metadata: {
        qualificationsVerified: published.qualificationsVerified,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['staff', 'about']);

    return mapAdminStaffMember(published);
  }

  async unpublishStaff(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminStaffMemberView> {
    const existing = await this.findActiveStaffOrThrow(id);

    const unpublished = await this.prisma.staffMember.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
      include: STAFF_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBER_UNPUBLISHED',
      resourceType: 'STAFF_MEMBER',
      resourceId: unpublished.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['staff', 'about']);

    return mapAdminStaffMember(unpublished);
  }

  async deleteStaff(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveStaffOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.staffMember.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'STAFF_MEMBER_DELETED',
      resourceType: 'STAFF_MEMBER',
      resourceId: existing.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['staff', 'about']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveStaffOrThrow(id: string): Promise<StaffWithPhoto> {
    const staff = await this.prisma.staffMember.findFirst({
      where: { id, deletedAt: null },
      include: STAFF_INCLUDE,
    });
    if (!staff) {
      throw new NotFoundException('Staff member not found.');
    }
    return staff;
  }
}
