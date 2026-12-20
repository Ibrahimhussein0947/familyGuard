import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { CallBatchDto, CallMeDto } from './calls.dto';
import { CallsService } from './calls.service';

@Controller()
export class CallsController {
  constructor(private readonly svc: CallsService) {}

  @Get('children/:childId/call-controls') @UseGuards(UserAuthGuard)
  view(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.view(u.id, c); }

  @Get('children/:childId/calls') @UseGuards(UserAuthGuard)
  log(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('limit') limit?: string, @Query('direction') direction?: string) {
    return this.svc.log(u.id, c, limit ? Number(limit) : undefined, direction);
  }

  @Delete('children/:childId/calls') @UseGuards(UserAuthGuard)
  clear(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.clearLog(u.id, c); }

  @Post('devices/:deviceId/call-me') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  callMe(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Body() dto: CallMeDto) { return this.svc.callMe(u.id, id, dto); }

  // ── device realm ──
  @Post('device/calls') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  ingest(@CurrentDevice() d: AuthDevice, @Body() dto: CallBatchDto) { return this.svc.ingest(d.id, dto); }
}
