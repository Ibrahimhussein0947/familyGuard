import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { AppIconsDto, AppsBatchDto, TimeDecisionDto, TimeRequestDto, DataBatchDto, UsageBatchDto } from './screen-time.dto';
import { ScreenTimeService } from './screen-time.service';

@Controller()
export class ScreenTimeController {
  constructor(private readonly svc: ScreenTimeService) {}

  // ── device realm ──
  @Post('device/usage') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  usage(@CurrentDevice() d: AuthDevice, @Body() dto: UsageBatchDto) { return this.svc.ingestUsage(d.id, dto); }

  @Post('device/data-usage') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  data(@CurrentDevice() d: AuthDevice, @Body() dto: DataBatchDto) { return this.svc.ingestData(d.id, dto); }

  @Post('device/apps') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  apps(@CurrentDevice() d: AuthDevice, @Body() dto: AppsBatchDto) { return this.svc.syncApps(d.id, dto); }

  @Post('device/app-icons') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  icons(@CurrentDevice() d: AuthDevice, @Body() dto: AppIconsDto) { return this.svc.saveIcons(d.id, dto); }

  @Post('device/time-requests') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  request(@CurrentDevice() d: AuthDevice, @Body() dto: TimeRequestDto) { return this.svc.createRequest(d, dto); }

  // ── parent realm ──
  @Get('children/:childId/usage') @UseGuards(UserAuthGuard)
  summary(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.usageSummary(u.id, c, from, to);
  }

  @Get('children/:childId/data-usage') @UseGuards(UserAuthGuard)
  dataSummary(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.dataSummary(u.id, c, from, to);
  }

  @Get('children/:childId/apps') @UseGuards(UserAuthGuard)
  installed(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.installedApps(u.id, c); }

  @Get('children/:childId/app-icons') @UseGuards(UserAuthGuard)
  appIcons(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.appIcons(u.id, c); }

  @Get('children/:childId/reports/daily') @UseGuards(UserAuthGuard)
  daily(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('date') date: string) { return this.svc.dailyReport(u.id, c, date); }

  @Get('children/:childId/time-requests') @UseGuards(UserAuthGuard)
  requests(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.listRequests(u.id, c); }

  @Post('time-requests/:requestId/decision') @HttpCode(200) @UseGuards(UserAuthGuard)
  decide(@CurrentUser() u: AuthUser, @Param('requestId', ParseUUIDPipe) id: string, @Body() dto: TimeDecisionDto) { return this.svc.decide(u.id, id, dto); }
}
