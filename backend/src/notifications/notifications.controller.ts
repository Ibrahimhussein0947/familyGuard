import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { NotificationsService } from './notifications.service';

class PushTokenDto {
  @IsString() @Length(10, 512) token: string;
  @IsOptional() @IsIn(['android', 'ios', 'web']) platform?: string;
}

@Controller('notifications')
@UseGuards(UserAuthGuard)
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get() list(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) {
    return this.svc.list(u.id, unread === 'true');
  }
  @Post('read-all') readAll(@CurrentUser() u: AuthUser) { return this.svc.markAllRead(u.id); }
  @Post(':id/read') read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.markRead(u.id, id);
  }

  /** Register this phone for alerts. Call after login and whenever Firebase rotates the token. */
  @Put('push-token') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  register(@CurrentUser() u: AuthUser, @Body() dto: PushTokenDto) { return this.svc.registerToken(u.id, dto.token, dto.platform); }

  /** Call on logout so a shared phone stops receiving this guardian's alerts. */
  @Delete('push-token') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  remove(@CurrentUser() u: AuthUser, @Body() dto: PushTokenDto) { return this.svc.removeToken(u.id, dto.token); }
}
