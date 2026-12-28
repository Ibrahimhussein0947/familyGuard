import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { ArenaService, QUESTIONS } from './arena.service';

export class FriendCodeDto {
  @IsString() @Length(8, 8) code: string;
}

export class ClimbDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day: string;
  @IsInt() @Min(0) @Max(QUESTIONS) correct: number;
  @IsInt() @Min(0) @Max(86_400) seconds: number;
}

@Controller()
export class ArenaController {
  constructor(private readonly svc: ArenaService) {}

  @Get('device/arena') @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  home(@CurrentDevice() d: AuthDevice) { return this.svc.home(d.childId); }

  @Post('device/arena/score') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  score(@CurrentDevice() d: AuthDevice, @Body() dto: ClimbDto) { return this.svc.score(d.childId, dto.day, dto.correct, dto.seconds); }

  // a small limit, so codes cannot be tried one after another
  @Post('device/arena/friends') @HttpCode(200) @UseGuards(DeviceAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  add(@CurrentDevice() d: AuthDevice, @Body() dto: FriendCodeDto) { return this.svc.add(d.childId, dto.code); }

  @Delete('device/arena/friends/:id') @UseGuards(DeviceAuthGuard)
  remove(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(d.childId, id); }

  @Get('children/:childId/game-friends') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string) { return this.svc.parentList(u.id, c); }

  @Post('children/:childId/game-friends/:id/approve') @HttpCode(200) @UseGuards(UserAuthGuard)
  approve(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.approve(u.id, c, id); }

  @Delete('children/:childId/game-friends/:id') @UseGuards(UserAuthGuard)
  parentRemove(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.parentRemove(u.id, c, id); }
}
