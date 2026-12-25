import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AuditService } from '../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { ReviewDto } from './library.dto';
import { LabelsDto, MistakeDto, SkillDto } from './skill-map.dto';

const AUTHORS = ['ADMIN', 'EDUCATION_ADMIN'] as const;
const REVIEWERS = ['ADMIN', 'CONTENT_REVIEWER'] as const;
const WAITING = { status: 'DRAFT', reviewedBy: null, reviewedAt: null } as const;
const LABELLED_TYPES = ['MULTIPLE_CHOICE', 'TRUE_FALSE'];

const taken = (message: string) => (e: unknown) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(message);
  throw e;
};

/** Staff only: small skills, what each needs first, the usual mistakes, and which wrong option shows which mistake. */
@Controller('admin/learning')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN', 'EDUCATION_ADMIN', 'CONTENT_REVIEWER')
export class SkillMapController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private log(u: AuthUser, action: string, entity: string, id: string, ip: string | null, reason: string) {
    return this.audit.record({ actorUserId: u.id, action, entity, entityId: id, metadata: { reason }, ip });
  }

  @Get('skills')
  async list() {
    const rows = await this.prisma.skill.findMany({
      orderBy: [{ grade: 'asc' }, { subject: 'asc' }, { topic: 'asc' }, { position: 'asc' }, { code: 'asc' }],
      include: { mistakes: { orderBy: { code: 'asc' } }, needs: { select: { needsId: true } }, _count: { select: { questions: { where: { status: 'APPROVED' } } } } },
    });
    // totals only, never which child
    const counts = await this.prisma.$queryRaw<{ id: string; answers: number; pupils: number }[]>`
      SELECT mistake_id::text AS id, count(*)::int AS answers, count(DISTINCT child_id)::int AS pupils FROM skill_results WHERE mistake_id IS NOT NULL GROUP BY mistake_id`;
    const seen = new Map(counts.map((c) => [c.id, c]));
    return rows.map(({ needs, _count, mistakes, ...s }) => ({
      ...s, needs: needs.map((n) => n.needsId), approvedQuestions: _count.questions,
      mistakes: mistakes.map((m) => ({ ...m, answers: seen.get(m.id)?.answers ?? 0, pupils: seen.get(m.id)?.pupils ?? 0 })),
    }));
  }

  /** A skill cannot need itself, directly or through others, or "go back a step" would never end. */
  private async checkNeeds(subject: string, needs: string[], self?: string) {
    if (!needs.length) return;
    if ((await this.prisma.skill.count({ where: { id: { in: needs }, subject } })) !== new Set(needs).size) throw new BadRequestException('A needed skill was not found in this subject.');
    if (!self) return; // nothing needs a skill that does not exist yet
    const links = await this.prisma.skillPrerequisite.findMany();
    const seen = new Set<string>();
    const next = [...needs];
    while (next.length) {
      const id = next.pop()!;
      if (id === self) throw new BadRequestException('These skills would need each other in a circle.');
      if (seen.has(id)) continue;
      seen.add(id);
      next.push(...links.filter((l) => l.skillId === id).map((l) => l.needsId));
    }
  }

  private skillData({ grade, subject, topic, code, name, position }: SkillDto) {
    return { grade, subject, topic: topic.trim(), code, name: { ...name }, position: position ?? 0 };
  }

  @Post('skills') @Roles(...AUTHORS)
  async add(@CurrentUser() u: AuthUser, @Body() dto: SkillDto, @ClientIp() ip: string | null) {
    await this.checkNeeds(dto.subject, dto.needs);
    const s = await this.prisma.skill
      .create({ data: { ...this.skillData(dto), createdBy: u.id, needs: { create: [...new Set(dto.needs)].map((needsId) => ({ needsId })) } } })
      .catch(taken('This grade and subject already has a skill with that code.'));
    await this.log(u, 'ADMIN_SKILL_ADDED', 'skills', s.id, ip, dto.code);
    return { id: s.id, status: s.status };
  }

  @Put('skills/:id') @Roles(...AUTHORS)
  async edit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SkillDto, @ClientIp() ip: string | null) {
    const old = await this.prisma.skill.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Not found');
    await this.checkNeeds(dto.subject, dto.needs, id);
    // questions are labelled for one grade and subject, and other skills may only need one of their own subject
    if (old.grade !== dto.grade || old.subject !== dto.subject) {
      const used = await this.prisma.skill.count({ where: { id, OR: [{ questions: { some: {} } }, { neededBy: { some: {} } }] } });
      if (used) throw new ConflictException('Questions or other skills use this one, so its grade and subject cannot change.');
    }
    await this.prisma.skill
      .update({ where: { id }, data: { ...this.skillData(dto), ...WAITING, needs: { deleteMany: {}, create: [...new Set(dto.needs)].map((needsId) => ({ needsId })) } } })
      .catch(taken('This grade and subject already has a skill with that code.'));
    await this.log(u, 'ADMIN_SKILL_EDITED', 'skills', id, ip, dto.code);
    return { status: 'DRAFT' };
  }

  @Post('skills/:id/review') @HttpCode(200) @Roles(...REVIEWERS)
  async review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto, @ClientIp() ip: string | null) {
    const r = await this.prisma.skill.updateMany({ where: { id }, data: { status: dto.status, reviewedBy: u.id, reviewedAt: new Date() } });
    if (!r.count) throw new NotFoundException('Not found');
    await this.log(u, `ADMIN_SKILL_${dto.status}`, 'skills', id, ip, 'review');
    return { status: dto.status };
  }

  private mistakeData({ code, description, pupilHint, parentAdvice }: MistakeDto) {
    return { code, description: { ...description }, pupilHint: { ...pupilHint }, parentAdvice: { ...parentAdvice } };
  }

  /** A new or changed mistake is read by pupils and parents, so its skill waits for review again. */
  @Post('skills/:id/mistakes') @Roles(...AUTHORS)
  async addMistake(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) skillId: string, @Body() dto: MistakeDto, @ClientIp() ip: string | null) {
    if (!(await this.prisma.skill.count({ where: { id: skillId } }))) throw new NotFoundException('Not found');
    const [m] = await this.prisma.$transaction([
      this.prisma.mistake.create({ data: { ...this.mistakeData(dto), skillId } }),
      this.prisma.skill.update({ where: { id: skillId }, data: WAITING }),
    ]).catch(taken('This skill already has a mistake with that code.'));
    await this.log(u, 'ADMIN_MISTAKE_ADDED', 'mistakes', m.id, ip, dto.code);
    return { id: m.id };
  }

  @Put('mistakes/:id') @Roles(...AUTHORS)
  async editMistake(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MistakeDto, @ClientIp() ip: string | null) {
    const old = await this.prisma.mistake.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Not found');
    await this.prisma.$transaction([
      this.prisma.mistake.update({ where: { id }, data: this.mistakeData(dto) }),
      this.prisma.skill.update({ where: { id: old.skillId }, data: WAITING }),
    ]).catch(taken('This skill already has a mistake with that code.'));
    await this.log(u, 'ADMIN_MISTAKE_EDITED', 'mistakes', id, ip, dto.code);
    return { id };
  }

  @Delete('mistakes/:id') @Roles(...AUTHORS)
  async removeMistake(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    const old = await this.prisma.mistake.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Not found');
    await this.prisma.$transaction([
      this.prisma.$executeRaw`UPDATE learning_questions SET option_mistakes = array_replace(option_mistakes, ${id}, '') WHERE skill_id = ${old.skillId}::uuid`,
      this.prisma.mistake.delete({ where: { id } }),
    ]);
    await this.log(u, 'ADMIN_MISTAKE_REMOVED', 'mistakes', id, ip, old.code);
    return { removed: true };
  }

  /** Labels are never sent to a phone, so the question itself does not need another review. */
  @Put('questions/:id/labels') @Roles(...AUTHORS, 'CONTENT_REVIEWER')
  async label(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LabelsDto, @ClientIp() ip: string | null) {
    const q = await this.prisma.learningQuestion.findUnique({ where: { id } });
    if (!q) throw new NotFoundException('Not found');
    let optionMistakes: string[] = [];
    if (dto.skillId) {
      if (!LABELLED_TYPES.includes(q.type) || q.answerIndex === null) throw new BadRequestException('Only multiple choice and true or false questions with a right answer can be labelled.');
      const skill = await this.prisma.skill.findFirst({ where: { id: dto.skillId, grade: q.grade, subject: q.subject }, include: { mistakes: { select: { id: true } } } });
      if (!skill) throw new BadRequestException('Choose a skill of the same grade and subject.');
      const given = dto.optionMistakes;
      if (given.length && given.length !== q.options.length) throw new BadRequestException('Give one label for each choice.');
      if (given[q.answerIndex]) throw new BadRequestException('The right answer cannot show a mistake.');
      const own = new Set(skill.mistakes.map((m) => m.id));
      if (given.some((m) => m && !own.has(m))) throw new BadRequestException('A mistake does not belong to this skill.');
      optionMistakes = q.options.map((_, i) => given[i] ?? '');
    }
    await this.prisma.learningQuestion.update({ where: { id }, data: { skillId: dto.skillId, optionMistakes } });
    await this.log(u, 'ADMIN_QUESTION_LABELLED', 'learning_questions', id, ip, 'labels');
    return { skillId: dto.skillId, optionMistakes };
  }
}
