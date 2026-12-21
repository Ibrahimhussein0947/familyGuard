import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { requestContext } from './request-context';

export interface AuditEntry {
  actorUserId?: string | null;
  actorDeviceId?: string | null;
  familyId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
}

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  /** Never throws: an audit failure must not break the user action, but it is logged loudly. */
  async record(e: AuditEntry): Promise<void> {
    const from = requestContext.getStore();
    if (from?.supportStaffId && e.actorUserId) {
      e = { ...e, actorUserId: from.supportStaffId, metadata: { ...((typeof e.metadata === 'object' && !Array.isArray(e.metadata) ? e.metadata : {}) as object), viaSupport: true } };
    }
    // for a person's action inside a family, also note which app or browser was used
    const metadata = e.familyId && e.actorUserId && from?.client && (e.metadata === undefined || (typeof e.metadata === 'object' && !Array.isArray(e.metadata)))
      ? { ...(e.metadata as object | undefined), client: from.client }
      : e.metadata;
    try {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: e.actorUserId ?? null, actorDeviceId: e.actorDeviceId ?? null, familyId: e.familyId ?? null,
          action: e.action, entity: e.entity, entityId: e.entityId ?? null, metadata: metadata as typeof e.metadata, ip: e.ip ?? from?.ip ?? null,
        },
      });
    } catch (err) {
      this.log.error(`audit write failed for ${e.action}: ${(err as Error).message}`);
    }
  }
}
