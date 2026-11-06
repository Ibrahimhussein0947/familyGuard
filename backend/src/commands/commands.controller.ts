import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CommandStatus } from '@prisma/client';
import { IsEnum, IsObject, IsOptional } from 'class-validator';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { CommandsService } from './commands.service';

class DeviceReportDto {
  @IsEnum(CommandStatus) status: CommandStatus;
  @IsOptional() @IsObject() result?: Record<string, unknown>;
}

@Controller()
export class CommandsController {
  constructor(private readonly svc: CommandsService) {}

  // ── device realm ──
  @Get('device/commands/pending') @UseGuards(DeviceAuthGuard)
  pending(@CurrentDevice() d: AuthDevice) { return this.svc.pendingForDevice(d.id); }

  @Post('device/commands/:commandId/status') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  report(@CurrentDevice() d: AuthDevice, @Param('commandId', ParseUUIDPipe) id: string, @Body() dto: DeviceReportDto) {
    return this.svc.deviceReport(d.id, id, dto.status, dto.result);
  }

  // ── parent realm ──
  @Get('children/:childId/commands') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('childId', ParseUUIDPipe) c: string, @Query('status') status?: CommandStatus) {
    return this.svc.listForChild(u.id, c, status);
  }

  @Get('commands/:commandId') @UseGuards(UserAuthGuard)
  get(@CurrentUser() u: AuthUser, @Param('commandId', ParseUUIDPipe) id: string) { return this.svc.getForUser(u.id, id); }

  @Post('commands/:commandId/retry') @HttpCode(200) @UseGuards(UserAuthGuard)
  retry(@CurrentUser() u: AuthUser, @Param('commandId', ParseUUIDPipe) id: string) { return this.svc.retry(u.id, id); }

  @Post('devices/:deviceId/sync') @HttpCode(200) @UseGuards(UserAuthGuard)
  sync(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string) { return this.svc.requestUsageSync(u.id, id); }
}
