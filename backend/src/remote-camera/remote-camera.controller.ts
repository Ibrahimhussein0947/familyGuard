import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuthDevice, AuthUser, CurrentDevice, CurrentUser, DeviceAuthGuard, UserAuthGuard } from '../common/guards';
import { CaptureDto, UploadMetaDto } from './remote-camera.dto';
import { MAX_VIDEO_BYTES } from './remote-camera-rules';
import { RemoteCameraService } from './remote-camera.service';

@Controller()
export class RemoteCameraController {
  constructor(private readonly svc: RemoteCameraService) {}

  // ── parent realm ──
  @Get('devices/:deviceId/remote-camera') @UseGuards(UserAuthGuard)
  status(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string) { return this.svc.status(u.id, id); }

  @Post('devices/:deviceId/remote-camera/capture') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  capture(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Body() dto: CaptureDto) { return this.svc.request(u.id, id, dto); }

  @Post('remote-camera/requests/:commandId/cancel') @HttpCode(200) @UseGuards(UserAuthGuard)
  cancel(@CurrentUser() u: AuthUser, @Param('commandId', ParseUUIDPipe) id: string) { return this.svc.cancel(u.id, id); }

  @Get('devices/:deviceId/remote-camera/media') @UseGuards(UserAuthGuard)
  list(@CurrentUser() u: AuthUser, @Param('deviceId', ParseUUIDPipe) id: string, @Query('limit') limit?: string) { return this.svc.list(u.id, id, limit ? Number(limit) : undefined); }

  /** The decrypted file. Never cached by a browser or proxy. */
  @Get('remote-camera/media/:mediaId/file') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async file(@CurrentUser() u: AuthUser, @Param('mediaId', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.svc.file(u.id, id);
    res.setHeader('Cache-Control', 'no-store').setHeader('Content-Type', f.mime).setHeader('X-Content-Type-Options', 'nosniff').send(f.data);
  }

  @Delete('remote-camera/media/:mediaId') @UseGuards(UserAuthGuard)
  remove(@CurrentUser() u: AuthUser, @Param('mediaId', ParseUUIDPipe) id: string) { return this.svc.remove(u.id, id); }

  // ── device realm ──
  @Post('device/remote-media/:commandId') @HttpCode(200) @UseGuards(DeviceAuthGuard)
  @UseInterceptors(FileInterceptor('media', { limits: { fileSize: MAX_VIDEO_BYTES + 1 } }))
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  upload(
    @CurrentDevice() d: AuthDevice, @Param('commandId', ParseUUIDPipe) commandId: string, @Query() meta: UploadMetaDto,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.svc.ingest(d.id, commandId, file, meta);
  }
}
