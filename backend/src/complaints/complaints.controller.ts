import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ComplaintStatus } from '@prisma/client';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AuthDevice, AuthUser, ClientIp, CurrentDevice, CurrentUser, DeviceAuthGuard, Roles, RolesGuard, UserAuthGuard } from '../common/guards';
import { AnswerDto, ComplaintDto } from './complaints.dto';
import { ComplaintsService } from './complaints.service';

const limit = { default: { limit: 5, ttl: 60_000 } };

@Controller('complaints')
@UseGuards(UserAuthGuard)
export class ParentComplaintsController {
  constructor(private readonly svc: ComplaintsService) {}
  @Post() @Throttle(limit) send(@CurrentUser() u: AuthUser, @Body() dto: ComplaintDto) { return this.svc.fromParent(u.id, dto); }
  @Get() list(@CurrentUser() u: AuthUser) { return this.svc.mine({ userId: u.id }); }
}

@Controller('device/complaints')
@UseGuards(DeviceAuthGuard)
export class ChildComplaintsController {
  constructor(private readonly svc: ComplaintsService) {}
  @Post() @Throttle(limit) send(@CurrentDevice() d: AuthDevice, @Body() dto: ComplaintDto) { return this.svc.fromChild(d, dto); }
  @Get() list(@CurrentDevice() d: AuthDevice) { return this.svc.mine({ childId: d.childId }); }
}

@Controller('admin/complaints')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN', 'SUPPORT')
export class AdminComplaintsController {
  constructor(private readonly svc: ComplaintsService) {}

  @Get()
  list(@Query('page') page?: string, @Query('status') status?: string) {
    const wanted = ['OPEN', 'ANSWERED', 'RESOLVED'].includes(status ?? '') ? (status as ComplaintStatus) : undefined;
    return this.svc.list(Math.max(1, Math.min(100000, Math.floor(Number(page)) || 1)), wanted);
  }

  @Post(':id/answer') @HttpCode(200)
  answer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnswerDto, @ClientIp() ip: string | null) {
    return this.svc.answer(u, id, dto, ip);
  }
}
