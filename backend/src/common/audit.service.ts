import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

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
    try {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: e.actorUserId ?? null, actorDeviceId: e.actorDeviceId ?? null, familyId: e.familyId ?? null,
          action: e.action, entity: e.entity, entityId: e.entityId ?? null, metadata: e.metadata, ip: e.ip ?? null,
        },
      });
    } catch (err) {
      this.log.error(`audit write failed for ${e.action}: ${(err as Error).message}`);
    }
  }
}
