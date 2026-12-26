import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { AdminAuthGuard } from './admin.guard';
import { AnnouncementDto } from './announcements.dto';
import { AnnouncementsService } from './announcements.service';

@Controller('admin/announcements')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AnnouncementsController {
  constructor(private readonly svc: AnnouncementsService) {}

  @Get()
  list() { return this.svc.list(); }

  @Post() @Throttle({ default: { limit: 3, ttl: 60_000 } })
  send(@CurrentUser() u: AuthUser, @Body() dto: AnnouncementDto, @ClientIp() ip: string | null) { return this.svc.send(u.id, dto, ip); }
}
