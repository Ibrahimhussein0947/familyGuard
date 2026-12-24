import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PrismaService } from '../common/prisma.service';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { AdminLoginDto, BreakDecisionDto, DomainDto, HelpAppDto, HelpLimitsDto, HelpSchedulesDto, HelpWebProtectionDto, HelpWebsitesDto, ReleaseDto, PageQueryDto, PlanDto, ReasonDto, ReportQueryDto } from './admin.dto';
import { AdminAuthGuard } from './admin.guard';
import { RestrictionsService } from '../restrictions/restrictions.service';
import { ReleaseService } from '../devices/release.service';
import { AdminService, codeRequired } from './admin.service';

@Controller('admin')
export class AdminLoginController {
  constructor(private readonly admin: AdminService) {}

  @Get('login-options')
  options() { return { codeRequired: codeRequired() }; }

  @Post('login') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  login(@Body() dto: AdminLoginDto, @ClientIp() ip: string | null) { return this.admin.login(dto, ip); }
}

/** Accounts and platform health only. Admins do not get access to any child's usage content. */
@Controller('admin')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN', 'SUPPORT')
export class AdminController {
  constructor(private readonly prisma: PrismaService, private readonly admin: AdminService, private readonly restrictions: RestrictionsService, private readonly releases: ReleaseService) {}

  @Get('users')
  users(@Query() q: PageQueryDto) { return this.admin.users(q.page, q.search); }

  @Get('families')
  families(@Query() q: PageQueryDto) { return this.admin.families(q.page, q.search); }

  @Post('families/:id/plan') @HttpCode(200) @Roles('ADMIN')
  plan(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PlanDto, @ClientIp() ip: string | null) {
    return this.admin.setPlan(u, id, dto.planCode, dto.reason, ip);
  }

  @Get('families/:id/control') @Roles('ADMIN')
  control(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.admin.control(u, id, ip); }

  // ── releasing a phone for a parent who cannot (24 hour wait, the guardians can cancel) ──
  @Get('families/:id/releases') @Roles('ADMIN')
  pendingReleases(@Param('id', ParseUUIDPipe) id: string) { return this.releases.pending(id); }

  @Post('families/:id/devices/:deviceId/release') @HttpCode(200) @Roles('ADMIN')
  release(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('deviceId', ParseUUIDPipe) deviceId: string, @Body() dto: ReleaseDto, @ClientIp() ip: string | null) {
    return this.releases.request(u.id, id, deviceId, dto.requesterEmail, dto.checked, ip);
  }

  @Post('releases/:releaseId/cancel') @HttpCode(200) @Roles('ADMIN')
  cancelRelease(@CurrentUser() u: AuthUser, @Param('releaseId', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.releases.cancelByAdmin(u.id, id, ip); }

  // ── breaks: a child who cannot reach a parent asks for time away from bedtime, school time and limits ──
  @Get('break-requests')
  breakRequests() { return this.admin.breakRequests(); }

  @Post('break-requests/:requestId/decision') @HttpCode(200)
  decideBreak(@CurrentUser() u: AuthUser, @Param('requestId', ParseUUIDPipe) id: string, @Body() dto: BreakDecisionDto, @ClientIp() ip: string | null) {
    return this.admin.decideBreak(u, id, dto.approve, dto.minutes, dto.reason, ip);
  }

  // ── settings help: only while the parent has turned on "Let support help me" ──
  @Get('families/:id/help')
  help(@Param('id', ParseUUIDPipe) id: string) { return this.admin.helpOverview(id); }

  @Get('families/:id/help/children/:childId/settings')
  helpSettings(@Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string) { return this.admin.helpSettings(id, childId); }

  @Put('families/:id/help/children/:childId/limits')
  helpLimits(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpLimitsDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'screen-time limits', dto.why, ip, (o) => this.restrictions.setLimits(o, childId, dto));
  }

  @Put('families/:id/help/children/:childId/schedules')
  helpSchedules(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpSchedulesDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'bedtime and school schedules', dto.why, ip, (o) => this.restrictions.setSchedules(o, childId, dto));
  }

  @Put('families/:id/help/children/:childId/websites')
  helpWebsites(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpWebsitesDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'website rules', dto.why, ip, (o) => this.restrictions.setWebsites(o, childId, dto));
  }

  @Put('families/:id/help/children/:childId/web-protection')
  helpWebProtection(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpWebProtectionDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'web protection', dto.why, ip, (o) => this.restrictions.setWebProtection(o, childId, dto));
  }

  @Post('families/:id/help/children/:childId/apps/block') @HttpCode(200)
  helpBlock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpAppDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'an app block', dto.why, ip, (o) => this.restrictions.blockApp(o, childId, dto));
  }

  @Post('families/:id/help/children/:childId/apps/unblock') @HttpCode(200)
  helpUnblock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string, @Body() dto: HelpAppDto, @ClientIp() ip: string | null) {
    return this.admin.helpChange(u, id, childId, 'an app unblock', dto.why, ip, (o) => this.restrictions.unblockApp(o, childId, dto));
  }

  @Get('families/:id/children')
  children(@Param('id', ParseUUIDPipe) id: string) { return this.admin.children(id); }

  @Get('families/:id/children/:childId/report')
  report(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('childId', ParseUUIDPipe) childId: string,
    @Query() q: ReportQueryDto, @ClientIp() ip: string | null) {
    return this.admin.report(u, id, childId, q.kind, q.date, ip);
  }

  @Post('logout') @HttpCode(200) @Roles('ADMIN', 'SUPPORT', 'EDUCATION_ADMIN', 'CONTENT_REVIEWER')
  logout(@CurrentUser() u: AuthUser, @ClientIp() ip: string | null) { return this.admin.logout(u, ip); }

  @Get('domains')
  domains(@Query() q: PageQueryDto) { return this.admin.domains(q.page, q.search); }

  @Post('domains') @HttpCode(200) @Roles('ADMIN')
  setDomain(@CurrentUser() u: AuthUser, @Body() dto: DomainDto, @ClientIp() ip: string | null) {
    return this.admin.setDomain(u, dto.domain, dto.category === 'NONE' ? null : dto.category, dto.reason, ip);
  }

  @Get('audit')
  audit(@Query() q: PageQueryDto) { return this.admin.auditLog(q.page); }

  @Post('users/:id/suspend') @HttpCode(200) @Roles('ADMIN')
  suspend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientIp() ip: string | null) {
    return this.admin.suspend(u, id, dto.reason, ip);
  }

  @Post('users/:id/restore') @HttpCode(200) @Roles('ADMIN')
  restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientIp() ip: string | null) {
    return this.admin.restore(u, id, dto.reason, ip);
  }

  @Post('users/:id/sign-out') @HttpCode(200)
  signOut(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientIp() ip: string | null) {
    return this.admin.signOut(u, id, dto.reason, ip);
  }

  @Get('stats')
  async stats() {
    const [users, families, children, devices, activeDevices, openComplaints, openSafety, openBreaks] = await Promise.all([
      this.prisma.user.count(), this.prisma.familyAccount.count(), this.prisma.childProfile.count(),
      this.prisma.device.count(), this.prisma.device.count({ where: { status: 'ACTIVE' } }),
      this.prisma.complaint.count({ where: { status: 'OPEN' } }),
      this.prisma.complaint.count({ where: { status: 'OPEN', category: 'SAFETY' } }),
      // children waiting for staff to answer a break request that has not run out
      this.prisma.additionalTimeRequest.count({ where: { audience: 'SUPPORT', status: 'PENDING', expiresAt: { gt: new Date() } } }),
    ]);
    return { users, families, children, devices, activeDevices, openComplaints, openSafety, openBreaks };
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
