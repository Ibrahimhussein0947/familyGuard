import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, ClientIp, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { CreatePairingDto, DeviceRefreshDto, HeartbeatDto, PairDeviceDto, RemovalPinEventDto, RemovalRequestDto } from './devices.dto';
import { DevicesService } from './devices.service';

@Controller()
export class DevicesController {
  constructor(private readonly svc: DevicesService) {}

  // ── parent realm ──
  @Post('children/:childId/pairings') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  createPairing(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Body() dto: CreatePairingDto) {
    return this.svc.createPairing(u.id, c, dto);
  }

  @Get('children/:childId/devices') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.listForChild(u.id, c); }

  @Delete('devices/:deviceId') @UseGuards(UserAuthGuard)
  unpair(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) d: string) { return this.svc.unpair(u.id, d); }

  // ── device realm ──
  /** 6-digit codes expire in 10 minutes and are single-use; this strict limit makes guessing impractical. */
  @Post('device/controls/allow') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  allowControls(@CurrentDevice() d: AuthDevice, @ClientIp() ip: string | null) { return this.svc.allowControls(d.id, ip); }

  @Post('device/pair') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  pair(@Body() dto: PairDeviceDto, @ClientIp() ip: string | null) { return this.svc.pair(dto, ip); }

  @Post('device/auth/refresh') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  refresh(@Body() dto: DeviceRefreshDto) { return this.svc.refresh(dto.refreshToken); }

  @Post('device/heartbeat') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  heartbeat(@CurrentDevice() d: AuthDevice, @Body() dto: HeartbeatDto) { return this.svc.heartbeat(d.id, dto); }

  /** The child asks the family to allow removing the app. Nothing is removed by this call: a guardian decides. */
  @Post('device/removal-requests') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  removalRequest(@CurrentDevice() d: AuthDevice, @Body() dto: RemovalRequestDto) { return this.svc.requestRemoval(d.id, dto); }

  /** The phone tells the family about the removal password: a run of wrong tries, or a removal that the password allowed. */
  @Post('device/removal-pin-events') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  removalPinEvent(@CurrentDevice() d: AuthDevice, @Body() dto: RemovalPinEventDto) { return this.svc.removalPinEvent(d.id, dto); }

  /** The uninstall guard closed a screen where the app could be removed or switched off. */
  @Post('device/removal-attempts') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  removalAttempt(@CurrentDevice() d: AuthDevice) { return this.svc.removalAttempt(d.id); }
}
