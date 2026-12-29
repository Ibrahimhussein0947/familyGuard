import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, Max, Min, ValidateNested } from 'class-validator';
import { AuthDevice, CurrentDevice, DeviceAuthGuard } from '../common/guards';
import { LEVELS, MAX_MOVES } from './vault';
import { VaultService } from './vault.service';

export class StartRunDto {
  @IsInt() @Min(1) @Max(LEVELS) level: number;
}

export class MoveDto {
  @IsInt() @Min(0) @Max(20) s: number;
  @IsInt() @Min(0) @Max(86_400_000) t: number;
}

export class SubmitRunDto {
  @IsArray() @ArrayMaxSize(MAX_MOVES) @ValidateNested({ each: true }) @Type(() => MoveDto) moves: MoveDto[];
}

@Controller('device/vault')
@UseGuards(DeviceAuthGuard)
export class VaultController {
  constructor(private readonly svc: VaultService) {}

  @Get() @Throttle({ default: { limit: 30, ttl: 60_000 } })
  home(@CurrentDevice() d: AuthDevice) { return this.svc.home(d.childId); }

  @Post('runs') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  start(@CurrentDevice() d: AuthDevice, @Body() dto: StartRunDto) { return this.svc.start(d.childId, dto.level); }

  @Post('runs/:id/submit') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  submit(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitRunDto) { return this.svc.submit(d.childId, id, dto.moves); }
}
