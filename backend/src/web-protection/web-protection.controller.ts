import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { BlockedBatchDto, ClassifyDto } from './web-protection.dto';
import { WebProtectionService } from './web-protection.service';

@Controller()
export class WebProtectionController {
  constructor(private readonly svc: WebProtectionService) {}

  // ── parent realm (the switch itself is PUT /children/:id/web-protection, in the restrictions controller, because it changes the policy) ──
  @Get('children/:childId/web-protection') @UseGuards(UserAuthGuard)
  view(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.view(u.id, c); }

  // ── device realm ──
  @Get('device/web-lists') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  lists(@CurrentDevice() d: AuthDevice, @Query('version') version?: string) { return this.svc.lists(d, version); }

  @Post('device/web-classify') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  classify(@CurrentDevice() d: AuthDevice, @Body() dto: ClassifyDto) { return this.svc.classify(d, dto.domains); }

  @Post('device/web-blocked') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  blocked(@CurrentDevice() d: AuthDevice, @Body() dto: BlockedBatchDto) { return this.svc.blocked(d, dto); }
}
