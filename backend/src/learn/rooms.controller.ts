import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, IsString, Length, Max, Min } from 'class-validator';
import { AuthDevice, CurrentDevice, DeviceAuthGuard } from '../common/guards';
import { Game, GAMES, OPTIONS, QUESTIONS } from './rooms';
import { RoomsService } from './rooms.service';

export class NewRoomDto {
  @IsIn(GAMES as unknown as string[]) game: Game;
  @IsInt() @Min(1) @Max(3) level: number;
}

export class JoinRoomDto {
  @IsString() @Length(6, 6) code: string;
}

export class RoomAnswerDto {
  @IsInt() @Min(0) @Max(QUESTIONS - 1) index: number;
  @IsInt() @Min(0) @Max(OPTIONS - 1) choice: number;
}

export class WearDto {
  @IsString() @Length(2, 20) avatar: string;
}

@Controller('device/rooms')
@UseGuards(DeviceAuthGuard)
export class RoomsController {
  constructor(private readonly svc: RoomsService) {}

  @Get() @Throttle({ default: { limit: 30, ttl: 60_000 } })
  home(@CurrentDevice() d: AuthDevice) { return this.svc.home(d.childId); }

  @Post() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@CurrentDevice() d: AuthDevice, @Body() dto: NewRoomDto) { return this.svc.create(d.childId, dto.game, dto.level); }

  // a small limit, so codes cannot be tried one after another
  @Post('join') @HttpCode(200) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  join(@CurrentDevice() d: AuthDevice, @Body() dto: JoinRoomDto) { return this.svc.join(d.childId, dto.code); }

  @Get('shop') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  shop(@CurrentDevice() d: AuthDevice) { return this.svc.shop(d.childId); }

  @Post('shop') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  wear(@CurrentDevice() d: AuthDevice, @Body() dto: WearDto) { return this.svc.wear(d.childId, dto.avatar); }

  // the phone asks every two seconds while it waits
  @Get(':id') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  view(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.view(d.childId, id); }

  @Post(':id/start') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  start(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.start(d.childId, id); }

  @Post(':id/answers') @HttpCode(200) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  answer(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoomAnswerDto) { return this.svc.answer(d.childId, id, dto.index, dto.choice); }
}
