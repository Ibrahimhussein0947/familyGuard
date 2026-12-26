import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Optional, Param, ParseUUIDPipe, Post, Put, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AI_CLIENT, TextWriter } from '../ai/claude.client';
import { AuditService } from '../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { GenerateDto, MaterialQueryDto, ReviewDto } from './library.dto';
import { checkSlides, parseLesson, pictureSystem, Slide } from './picture';
import { PictureDto, PictureEditDto } from './picture.dto';

const PAGE = 20;
const AUTHORS = ['ADMIN', 'EDUCATION_ADMIN'] as const;
const REVIEWERS = ['ADMIN', 'CONTENT_REVIEWER'] as const;

/** Staff only: drawn lessons made from approved passages. Like other content, nothing reaches a pupil before a review. */
@Controller('admin/learning/pictures')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN', 'EDUCATION_ADMIN', 'CONTENT_REVIEWER')
export class PictureController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() @Inject(AI_CLIENT) private readonly ai: TextWriter | null) {}

  private log(u: AuthUser, action: string, id: string, ip: string | null, reason: string) {
    return this.audit.record({ actorUserId: u.id, action, entity: 'picture_lessons', entityId: id, metadata: { reason }, ip });
  }

  private async passage(id: string) {
    const p = await this.prisma.learningPassage.findFirst({ where: { id, status: 'APPROVED' } });
    if (!p) throw new NotFoundException('Choose an approved passage.');
    return p;
  }

  private slides(raw: unknown): Slide[] {
    const slides = checkSlides(raw);
    if (!slides) throw new BadRequestException('The steps are not in the right form. Each needs words and drawings inside the 100 by 100 sheet.');
    return slides;
  }

  private async create(u: AuthUser, passageId: string, title: string, slides: Slide[], origin: 'AI' | 'STAFF', ip: string | null) {
    const made = await this.prisma.pictureLesson.create({ data: { passageId, title, slides: slides as unknown as Prisma.InputJsonValue, origin, createdBy: u.id } });
    await this.log(u, 'ADMIN_PICTURE_ADDED', made.id, ip, `${origin}: ${title}`);
    return { id: made.id };
  }

  @Get()
  async list(@Query() q: MaterialQueryDto) {
    const page = q.page ?? 1;
    const [total, items] = await Promise.all([
      this.prisma.pictureLesson.count(),
      this.prisma.pictureLesson.findMany({
        orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE,
        include: { passage: { select: { grade: true, subject: true, topic: true, source: true, page: true, text: true } } },
      }),
    ]);
    return { total, page, pageSize: PAGE, items };
  }

  @Post() @Roles(...AUTHORS)
  async add(@CurrentUser() u: AuthUser, @Body() dto: PictureDto, @ClientIp() ip: string | null) {
    const p = await this.passage(dto.passageId);
    return this.create(u, p.id, dto.title.trim(), this.slides(dto.slides), 'STAFF', ip);
  }

  @Post('generate') @Roles(...AUTHORS) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async generate(@CurrentUser() u: AuthUser, @Body() dto: GenerateDto, @ClientIp() ip: string | null) {
    if (!this.ai || this.ai.local) throw new ServiceUnavailableException('Drawing needs an AI key on this server. You can write a picture lesson by hand.');
    const p = await this.passage(dto.passageId);
    const made = parseLesson(await this.ai.write(pictureSystem(p.grade, p.subject), `Make a picture lesson from this material:\n<material>\n${p.text}\n</material>`, 8000, 90_000));
    if (!made) throw new ServiceUnavailableException('The AI did not return a usable lesson. Try again.');
    return this.create(u, p.id, made.title, made.slides, 'AI', ip);
  }

  /** An edited lesson waits for a review again. */
  @Put(':id') @Roles(...AUTHORS)
  async edit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PictureEditDto, @ClientIp() ip: string | null) {
    const done = await this.prisma.pictureLesson.updateMany({
      where: { id }, data: { title: dto.title.trim(), slides: this.slides(dto.slides) as unknown as Prisma.InputJsonValue, status: 'DRAFT', reviewedBy: null, reviewedAt: null },
    });
    if (!done.count) throw new NotFoundException('Not found');
    await this.log(u, 'ADMIN_PICTURE_EDITED', id, ip, dto.title);
    return { id };
  }

  @Post(':id/review') @HttpCode(200) @Roles(...REVIEWERS)
  async review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto, @ClientIp() ip: string | null) {
    const done = await this.prisma.pictureLesson.updateMany({ where: { id }, data: { status: dto.status, reviewedBy: u.id, reviewedAt: new Date() } });
    if (!done.count) throw new NotFoundException('Not found');
    await this.log(u, 'ADMIN_PICTURE_REVIEWED', id, ip, dto.status);
    return { id, status: dto.status };
  }
}
