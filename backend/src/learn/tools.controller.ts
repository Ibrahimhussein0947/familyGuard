import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { AuthDevice, CurrentDevice, DeviceAuthGuard } from '../common/guards';
import { MAX_PDF_BYTES } from './pdf-reader';
import { CoachDto, DocAskDto, DocUploadDto, DocVideoDto, HomeworkDto } from './tools.dto';
import { ToolsService } from './tools.service';

type Upload = { buffer: Buffer } | undefined;

@Controller('device/learn')
@UseGuards(DeviceAuthGuard)
export class ToolsController {
  constructor(private readonly svc: ToolsService) {}

  @Post('homework') @HttpCode(200) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4_000_000, files: 1 } }))
  homework(@CurrentDevice() d: AuthDevice, @Body() dto: HomeworkDto, @UploadedFile() file: Upload) { return this.svc.homework(d.childId, dto, file?.buffer); }

  @Get('documents')
  documents(@CurrentDevice() d: AuthDevice) { return this.svc.documents(d.childId); }

  @Post('documents') @Throttle({ default: { limit: 4, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PDF_BYTES, files: 1 } }))
  add(@CurrentDevice() d: AuthDevice, @Body() dto: DocUploadDto, @UploadedFile() file: Upload) { return this.svc.addDocument(d.childId, dto.title, file?.buffer); }

  @Delete('documents/:id')
  remove(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string) { return this.svc.removeDocument(d.childId, id); }

  @Post('documents/:id/ask') @HttpCode(200) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  ask(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DocAskDto) { return this.svc.askDocument(d.childId, id, dto); }

  @Post('documents/:id/video') @HttpCode(200) @Throttle({ default: { limit: 3, ttl: 60_000 } })
  video(@CurrentDevice() d: AuthDevice, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DocVideoDto) { return this.svc.videoDocument(d.childId, id, dto); }

  @Get('skills')
  skills(@CurrentDevice() d: AuthDevice) { return this.svc.tracks(d.childId); }

  @Post('skills/:track/steps/:step') @HttpCode(200)
  step(@CurrentDevice() d: AuthDevice, @Param('track') track: string, @Param('step', ParseIntPipe) step: number) { return this.svc.markStep(d.childId, track, step); }

  @Post('coach') @HttpCode(200) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  coach(@CurrentDevice() d: AuthDevice, @Body() dto: CoachDto) { return this.svc.coach(d.childId, dto); }
}
