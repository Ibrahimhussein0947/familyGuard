import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { IngestLocationDto } from './location.dto';
import { LocationService } from './location.service';

@Controller()
export class LocationController {
  constructor(private readonly svc: LocationService) {}

  // ── device realm ──
  @Post('device/location') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  ingest(@CurrentDevice() d: AuthDevice, @Body() dto: IngestLocationDto) { return this.svc.ingest(d, dto); }

  // ── parent realm ──
  @Get('children/:childId/location/latest') @UseGuards(UserAuthGuard)
  latest(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.latest(u.id, c); }

  @Get('children/:childId/location/history') @UseGuards(UserAuthGuard)
  history(
    @CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string,
    @Query('from') from: string, @Query('to') to: string, @Query('deviceId') deviceId?: string,
  ) {
    return this.svc.history(u.id, c, from, to, deviceId);
  }
}
