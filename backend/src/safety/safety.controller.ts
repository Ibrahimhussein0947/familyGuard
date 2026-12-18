import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { CreateZoneDto, SosDto, WebUsageBatchDto } from './safety.dto';
import { SafetyService } from './safety.service';

@Controller()
export class SafetyController {
  constructor(private readonly svc: SafetyService) {}

  // ── device realm ──
  @Post('device/sos') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  sos(@CurrentDevice() d: AuthDevice, @Body() dto: SosDto) { return this.svc.sos(d, dto); }

  @Post('device/web-usage') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  webUsage(@CurrentDevice() d: AuthDevice, @Body() dto: WebUsageBatchDto) { return this.svc.ingestWebUsage(d, dto); }

  // ── parent realm ──
  @Get('children/:childId/safe-zones') @UseGuards(UserAuthGuard)
  zones(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.listZones(u.id, c); }

  @Post('children/:childId/safe-zones') @UseGuards(UserAuthGuard)
  createZone(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: CreateZoneDto) { return this.svc.createZone(u.id, c, dto); }

  @Delete('safe-zones/:zoneId') @UseGuards(UserAuthGuard)
  deleteZone(@CurrentUser() u: AuthUser, @Param('zoneId', ParseUUIDPipe) z: string) { return this.svc.deleteZone(u.id, z); }

  @Get('children/:childId/sos') @UseGuards(UserAuthGuard)
  sosList(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.listSos(u.id, c); }

  @Post('sos/:id/acknowledge') @HttpCode(200) @UseGuards(UserAuthGuard)
  sosAck(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.acknowledgeSos(u.id, id); }

  @Get('children/:childId/safety-signals') @UseGuards(UserAuthGuard)
  signals(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('includeDismissed') inc?: string) {
    return this.svc.listSignals(u.id, c, inc === 'true');
  }

  @Post('safety-signals/:id/dismiss') @HttpCode(200) @UseGuards(UserAuthGuard)
  dismiss(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.dismissSignal(u.id, id); }

  @Get('children/:childId/web-summary') @UseGuards(UserAuthGuard)
  web(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.webSummary(u.id, c, from, to);
  }
}
