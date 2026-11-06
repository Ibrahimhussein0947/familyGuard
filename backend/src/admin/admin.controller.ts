import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { Roles, RolesGuard, UserAuthGuard } from '../common/guards';

/** Aggregate platform health only. Admins do not get access to any child's usage content. */
@Controller('admin')
@UseGuards(UserAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('stats')
  async stats() {
    const [users, families, children, devices, activeDevices] = await Promise.all([
      this.prisma.user.count(), this.prisma.familyAccount.count(), this.prisma.childProfile.count(),
      this.prisma.device.count(), this.prisma.device.count({ where: { status: 'ACTIVE' } }),
    ]);
    return { users, families, children, devices, activeDevices };
  }

  /** Command success rate and latency over the last 24 h. */
  @Get('command-health')
  async commandHealth() {
    const since = new Date(Date.now() - 24 * 3600_000);
    const grouped = await this.prisma.remoteCommand.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true });
    const latency = await this.prisma.$queryRaw<{ avg_s: number | null }[]>`
      SELECT avg(extract(epoch FROM (completed_at - created_at)))::float AS avg_s FROM remote_commands
      WHERE status = 'EXECUTED' AND created_at >= ${since}`;
    const byStatus = Object.fromEntries(grouped.map((g) => [g.status, g._count]));
    const done = (byStatus.EXECUTED ?? 0) + (byStatus.FAILED ?? 0) + (byStatus.EXPIRED ?? 0);
    return { last24h: byStatus, executedRate: done ? (byStatus.EXECUTED ?? 0) / done : null, avgSecondsToExecute: latency[0]?.avg_s ?? null };
  }
}
