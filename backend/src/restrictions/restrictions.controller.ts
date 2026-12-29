import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { AppActionDto, SetLimitsDto, SetLocationSharingDto, SetRemovalPinDto, SetSchedulesDto, SetWebsitesDto, UnlockDto } from './restrictions.dto';
import { SetTrustedContactsDto } from '../safety/safety.dto';
import { SetWebProtectionDto } from '../web-protection/web-protection.dto';
import { SetRemoteCameraDto } from '../remote-camera/remote-camera.dto';
import { SetBlockedDto, SetCallControlsDto } from '../calls/calls.dto';
import { RestrictionsService } from './restrictions.service';

@Controller()
export class RestrictionsController {
  constructor(private readonly svc: RestrictionsService) {}

  // ── device realm ──
  @Get('device/policy') @UseGuards(DeviceAuthGuard)
  devicePolicy(@CurrentDevice() d: AuthDevice) { return this.svc.deviceSnapshot(d.id, d.childId); }

  // ── parent realm ──
  @Get('children/:childId/policy') @UseGuards(UserAuthGuard)
  policy(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.parentPolicy(u.id, c); }

  @Get('children/:childId/restrictions') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.listRestrictions(u.id, c); }

  @Put('children/:childId/limits') @UseGuards(UserAuthGuard)
  limits(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetLimitsDto) { return this.svc.setLimits(u.id, c, dto); }

  @Put('children/:childId/schedules') @UseGuards(UserAuthGuard)
  schedules(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetSchedulesDto) { return this.svc.setSchedules(u.id, c, dto); }

  @Post('children/:childId/unlock') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  unlock(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: UnlockDto) { return this.svc.unlock(u.id, c, dto); }

  @Delete('children/:childId/unlock') @UseGuards(UserAuthGuard)
  lockAgain(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.lockAgain(u.id, c); }

  @Put('children/:childId/websites') @UseGuards(UserAuthGuard)
  websites(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetWebsitesDto) { return this.svc.setWebsites(u.id, c, dto); }

  @Put('children/:childId/remote-camera') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  remoteCamera(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetRemoteCameraDto) { return this.svc.setRemoteCamera(u.id, c, dto); }

  @Put('children/:childId/call-controls') @UseGuards(UserAuthGuard)
  callControls(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetCallControlsDto) { return this.svc.setCallControls(u.id, c, dto); }

  @Put('children/:childId/blocked-numbers') @UseGuards(UserAuthGuard)
  blockedNumbers(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetBlockedDto) { return this.svc.setBlockedNumbers(u.id, c, dto); }

  @Put('device/blocked-numbers') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  childBlocks(@CurrentDevice() d: AuthDevice, @Body() dto: SetBlockedDto) { return this.svc.setChildBlocks(d.id, dto); }

  @Put('children/:childId/web-protection') @UseGuards(UserAuthGuard)
  webProtection(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetWebProtectionDto) { return this.svc.setWebProtection(u.id, c, dto); }

  @Put('children/:childId/location-sharing') @UseGuards(UserAuthGuard)
  locationSharing(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetLocationSharingDto) { return this.svc.setLocationSharing(u.id, c, dto); }

  @Get('children/:childId/removal-pin') @UseGuards(UserAuthGuard)
  removalPin(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.removalPinStatus(u.id, c); }

  @Put('children/:childId/removal-pin') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  setRemovalPin(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetRemovalPinDto) { return this.svc.setRemovalPin(u.id, c, dto); }

  @Delete('children/:childId/removal-pin') @UseGuards(UserAuthGuard)
  clearRemovalPin(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.clearRemovalPin(u.id, c); }

  @Get('children/:childId/trusted-contacts') @UseGuards(UserAuthGuard)
  getTrusted(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.trustedContacts(u.id, c); }

  @Put('children/:childId/trusted-contacts') @UseGuards(UserAuthGuard)
  setTrusted(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: SetTrustedContactsDto) { return this.svc.setTrustedContacts(u.id, c, dto); }

  @Post('children/:childId/apps/block') @HttpCode(200) @UseGuards(UserAuthGuard)
  block(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: AppActionDto, @Headers('idempotency-key') key?: string) {
    return this.svc.blockApp(u.id, c, dto, key);
  }

  @Post('children/:childId/apps/unblock') @HttpCode(200) @UseGuards(UserAuthGuard)
  unblock(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: AppActionDto, @Headers('idempotency-key') key?: string) {
    return this.svc.unblockApp(u.id, c, dto, key);
  }

  @Post('children/:childId/apps/allow') @HttpCode(200) @UseGuards(UserAuthGuard)
  allow(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: AppActionDto, @Headers('idempotency-key') key?: string) {
    return this.svc.allowApp(u.id, c, dto, key);
  }
}
