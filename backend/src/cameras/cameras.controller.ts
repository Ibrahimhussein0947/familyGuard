import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuthCamera, AuthUser, CameraAuthGuard, CurrentCamera, CurrentUser, UserAuthGuard } from '../common/guards';
import { CamerasService } from './cameras.service';
import { CameraRefreshDto, CreateCameraDto, UpdateCameraDto } from './cameras.dto';

interface UploadedImage { buffer: Buffer; mimetype: string; size: number }

@Controller()
export class CamerasController {
  constructor(private readonly svc: CamerasService) {}

  // ── parent realm ──
  @Post('families/:familyId/cameras') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string, @Body() dto: CreateCameraDto) {
    return this.svc.create(u.id, f, dto);
  }

  @Get('families/:familyId/cameras') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('familyId', ParseUUIDPipe) f: string) { return this.svc.list(u.id, f); }

  @Patch('cameras/:cameraId') @UseGuards(UserAuthGuard)
  update(@CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string, @Body() dto: UpdateCameraDto) {
    return this.svc.update(u.id, id, dto);
  }

  @Delete('cameras/:cameraId') @UseGuards(UserAuthGuard)
  remove(@CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string) { return this.svc.remove(u.id, id); }

  @Post('cameras/:cameraId/rotate-credential') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  rotate(@CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string) { return this.svc.rotateCredential(u.id, id); }

  @Get('cameras/:cameraId/events') @UseGuards(UserAuthGuard)
  events(@CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string, @Query('limit') limit?: string) {
    return this.svc.listEvents(u.id, id, limit ? Number(limit) : undefined);
  }

  @Post('cameras/:cameraId/events/:eventId/ack') @HttpCode(200) @UseGuards(UserAuthGuard)
  ack(@CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string, @Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.svc.acknowledgeEvent(u.id, id, eventId);
  }

  @Get('cameras/:cameraId/events/:eventId/snapshot') @UseGuards(UserAuthGuard)
  async snapshot(
    @CurrentUser() u: AuthUser, @Param('cameraId', ParseUUIDPipe) id: string, @Param('eventId', ParseUUIDPipe) eventId: string, @Res() res: Response,
  ) {
    const s = await this.svc.snapshot(u.id, id, eventId);
    res.setHeader('Cache-Control', 'private, max-age=86400').setHeader('Content-Type', s.imageType).send(s.data);
  }

  // ── camera-bridge realm ──
  @Post('camera/auth/refresh') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  refresh(@Body() dto: CameraRefreshDto) { return this.svc.refresh(dto.refreshToken); }

  @Post('camera/heartbeat') @HttpCode(200) @UseGuards(CameraAuthGuard)
  heartbeat(@CurrentCamera() c: AuthCamera) { return this.svc.heartbeat(c.id); }

  @Post('camera/snapshot') @HttpCode(200) @UseGuards(CameraAuthGuard)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 3_000_000 } }))
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  ingest(@CurrentCamera() c: AuthCamera, @UploadedFile() file?: UploadedImage) {
    if (!file) throw new BadRequestException('No image uploaded');
    return this.svc.ingestSnapshot(c.id, file.buffer, file.mimetype);
  }
}
