import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { tmpdir } from 'node:os';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { AnalysisQueryDto, AnswerKeyDto, CopyFoldersDto, DecisionDto, EduQuestionDto, FolderDto, QuestionIdsDto, ResourceInfoDto, ResourceQueryDto, TestCaseDto, TestRunDto, VerdictDto, LinkDto } from './dataset.dto';
import { DatasetService, MAX_MEDIA_BYTES, MAX_UPLOAD_BYTES } from './dataset.service';
import { QualityService } from './quality.service';

const AUTHORS = ['ADMIN', 'EDUCATION_ADMIN'] as const;
const REVIEWERS = ['ADMIN', 'CONTENT_REVIEWER'] as const;
type Upload = { buffer: Buffer; originalname: string } | undefined;
// a large file goes to disk as it arrives, never all into memory
const MEDIA = () => UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } }));
type Stored = { path: string; originalname: string; size: number } | undefined;
const FILE = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }));

/**
 * The AI Educational Dataset Manager. Education admins upload and correct, content reviewers approve and publish, an admin may do both.
 * Bulk upload is one request per file, so one bad file does not lose the rest.
 */
@Controller('admin/dataset')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN', 'EDUCATION_ADMIN', 'CONTENT_REVIEWER')
export class DatasetController {
  constructor(private readonly svc: DatasetService, private readonly quality: QualityService) {}

  @Get('resources')
  list(@Query() q: ResourceQueryDto) { return this.svc.list(q); }

  @Post('resources') @Roles(...AUTHORS) @Throttle({ default: { limit: 60, ttl: 60_000 } }) @FILE()
  upload(@CurrentUser() u: AuthUser, @Body() dto: ResourceInfoDto, @UploadedFile() file: Upload, @ClientIp() ip: string | null) { return this.svc.upload(u, dto, file, ip); }

  @Post('resources/:id/versions') @Roles(...AUTHORS) @Throttle({ default: { limit: 20, ttl: 60_000 } }) @FILE()
  newVersion(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResourceInfoDto, @UploadedFile() file: Upload, @ClientIp() ip: string | null) {
    return this.svc.upload(u, dto, file, ip, id);
  }

  @Post('link') @Roles(...AUTHORS) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  link(@CurrentUser() u: AuthUser, @Body() dto: LinkDto, @ClientIp() ip: string | null) { return this.svc.importLink(u, dto, ip); }

  @Post('media') @Roles(...AUTHORS) @Throttle({ default: { limit: 30, ttl: 60_000 } }) @MEDIA()
  media(@CurrentUser() u: AuthUser, @Body() dto: ResourceInfoDto, @UploadedFile() file: Stored, @ClientIp() ip: string | null) { return this.svc.uploadMedia(u, dto, file, ip); }

  @Post('resources/:id/media-versions') @Roles(...AUTHORS) @Throttle({ default: { limit: 20, ttl: 60_000 } }) @MEDIA()
  mediaVersion(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResourceInfoDto, @UploadedFile() file: Stored, @ClientIp() ip: string | null) {
    return this.svc.uploadMedia(u, dto, file, ip, id);
  }

  @Get('folders')
  folders() { return this.svc.folders(); }

  @Post('folders') @Roles(...AUTHORS)
  addFolder(@CurrentUser() u: AuthUser, @Body() dto: FolderDto, @ClientIp() ip: string | null) { return this.svc.addFolder(u, dto, ip); }

  @Post('folders/copy') @HttpCode(200) @Roles(...AUTHORS)
  copyFolders(@CurrentUser() u: AuthUser, @Body() dto: CopyFoldersDto, @ClientIp() ip: string | null) { return this.svc.copyFolders(u, dto, ip); }

  @Put('folders/:id') @Roles(...AUTHORS)
  editFolder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FolderDto, @ClientIp() ip: string | null) { return this.svc.editFolder(u, id, dto, ip); }

  @Delete('folders/:id') @Roles(...AUTHORS)
  removeFolder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.svc.removeFolder(u, id, ip); }

  @Get('resources/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) { return this.svc.detail(id); }

  @Get('resources/:id/issues')
  async issues(@Param('id', ParseUUIDPipe) id: string) { return { issues: await this.svc.issues(id) }; }

  @Get('resources/:id/file')
  async file(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    const f = await this.svc.file(u, id, ip);
    // always a download: an uploaded file is never shown as a page of this site
    const options = { type: f.mime, disposition: `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` };
    return Buffer.isBuffer(f.data) ? new StreamableFile(f.data, options) : new StreamableFile(f.data, options);
  }

  @Put('resources/:id') @Roles(...AUTHORS)
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResourceInfoDto, @ClientIp() ip: string | null) { return this.svc.update(u, id, dto, ip); }

  @Post('resources/:id/process') @HttpCode(200) @Roles(...AUTHORS) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  process(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.svc.process(u, id, ip); }

  @Post('resources/:id/similar-questions') @HttpCode(200) @Roles(...AUTHORS) @Throttle({ default: { limit: 4, ttl: 60_000 } })
  similar(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.svc.similarQuestions(u, id, ip); }

  @Post('resources/:id/questions') @Roles(...AUTHORS)
  addQuestion(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EduQuestionDto, @ClientIp() ip: string | null) { return this.svc.addQuestion(u, id, dto, ip); }

  @Put('resources/:id/questions/:questionId')
  editQuestion(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('questionId', ParseUUIDPipe) questionId: string, @Body() dto: EduQuestionDto, @ClientIp() ip: string | null) {
    return this.svc.editQuestion(u, id, questionId, dto, ip);
  }

  @Post('resources/:id/questions-review') @HttpCode(200) @Roles(...REVIEWERS)
  reviewQuestions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QuestionIdsDto, @ClientIp() ip: string | null) {
    return this.svc.reviewQuestions(u, id, dto.ids, dto.status, ip);
  }

  @Post('resources/:id/answer-key') @HttpCode(200)
  answerKey(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnswerKeyDto, @ClientIp() ip: string | null) { return this.svc.answerKey(u, id, dto, ip); }

  @Post('resources/:id/decision') @HttpCode(200) @Roles(...REVIEWERS)
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @ClientIp() ip: string | null) { return this.svc.decide(u, id, dto, ip); }

  @Post('resources/:id/publish') @HttpCode(200) @Roles(...REVIEWERS)
  publish(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.svc.publish(u, id, ip); }

  @Post('resources/:id/archive') @HttpCode(200) @Roles(...REVIEWERS)
  archive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.svc.archive(u, id, ip); }

  @Get('analysis')
  analysis(@Query() q: AnalysisQueryDto) { return this.svc.analysis(q); }

  @Get('knowledge')
  knowledge() { return this.svc.knowledge(); }

  @Get('training-export') @Roles('ADMIN')
  trainingExport(@CurrentUser() u: AuthUser, @ClientIp() ip: string | null) { return this.svc.trainingExport(u, ip); }

  // ── quality testing ──
  @Get('tests')
  async tests() {
    const [cases, runs, extraction] = await Promise.all([this.quality.cases(), this.quality.runs(), this.quality.extraction()]);
    return { cases, runs, extraction };
  }

  @Post('tests')
  addCase(@CurrentUser() u: AuthUser, @Body() dto: TestCaseDto) { return this.quality.addCase(u, dto); }

  @Delete('tests/:id')
  removeCase(@Param('id', ParseUUIDPipe) id: string) { return this.quality.removeCase(id); }

  @Post('tests/from-paper/:id') @HttpCode(200)
  fromPaper(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.quality.fromPaper(u, id); }

  @Post('test-runs') @Throttle({ default: { limit: 3, ttl: 60_000 } })
  startRun(@CurrentUser() u: AuthUser, @Body() dto: TestRunDto) { return this.quality.start(u, dto); }

  @Get('test-runs/:id')
  run(@Param('id', ParseUUIDPipe) id: string) { return this.quality.run(id); }

  @Post('test-runs/:id/verdict') @HttpCode(200)
  verdict(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VerdictDto) { return this.quality.verdict(id, dto); }
}
