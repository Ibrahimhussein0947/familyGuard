import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { EraseDto, LostModeDto, RingDto } from './find.dto';
import { FindPhoneService } from './find.service';

@Controller()
export class FindPhoneController {
  constructor(private readonly svc: FindPhoneService) {}

  // ── device realm ──
  @Get('device/lost-mode') @UseGuards(DeviceAuthGuard)
  lost(@CurrentDevice() d: AuthDevice) { return this.svc.deviceLostMode(d.id); }

  // ── parent realm ──
  @Get('devices/:deviceId/find') @UseGuards(UserAuthGuard)
  status(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string) { return this.svc.status(u.id, id); }

  @Post('devices/:deviceId/find/locate') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  locate(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string) { return this.svc.locate(u.id, id); }

  @Post('devices/:deviceId/find/ring') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  ring(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Body() dto: RingDto) { return this.svc.ring(u.id, id, dto.seconds); }

  @Put('devices/:deviceId/lost-mode') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  lostMode(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Body() dto: LostModeDto) { return this.svc.setLostMode(u.id, id, dto); }

  @Post('devices/:deviceId/erase') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  erase(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Body() _dto: EraseDto) { return this.svc.requestErase(u.id, id); }

  @Delete('devices/:deviceId/erase') @UseGuards(UserAuthGuard)
  cancelErase(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string) { return this.svc.cancelErase(u.id, id); }
}
