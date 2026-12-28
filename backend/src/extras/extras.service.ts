import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { localDate } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';
import { ChildExtrasDto, ContactAskDto, PhoneFreeDto } from './extras.dto';
import { pledgeSummary } from './pledge';
import { makeQuestions, QUIZ_MINUTES, QUIZ_QUESTIONS, QUIZ_REWARDS_PER_DAY } from './quiz';

@Injectable()
export class ExtrasService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private async myFamily(userId: string, familyId: string) {
    const f = await this.prisma.familyAccount.findFirst({ where: { id: familyId, members: { some: { userId } } } });
    if (!f) throw new NotFoundException('Not found');
    return f;
  }

  async phoneFree(userId: string, familyId: string) {
    const f = await this.myFamily(userId, familyId);
    const today = localDate(await this.access.familyTimezone(familyId));
    const mine = await this.prisma.pledgeCheck.findUnique({ where: { familyId_userId_day: { familyId, userId, day: today } } });
    return { ...(await pledgeSummary(this.prisma, f, today)), keptToday: mine?.kept ?? null };
  }

  async setPhoneFree(userId: string, familyId: string, dto: PhoneFreeDto) {
    await this.myFamily(userId, familyId);
    const { startMinute, endMinute } = dto;
    if ((startMinute === null) !== (endMinute === null) || (startMinute !== null && startMinute === endMinute)) {
      throw new BadRequestException('Choose a different start and end time, or switch it off.');
    }
    await this.prisma.familyAccount.update({ where: { id: familyId }, data: { phoneFreeStart: startMinute, phoneFreeEnd: endMinute } });
    await this.audit.record({ actorUserId: userId, familyId, action: 'PHONE_FREE_TIME_SET', entity: 'family_accounts', entityId: familyId });
    return this.phoneFree(userId, familyId);
  }

  async pledge(userId: string, familyId: string, kept: boolean) {
    const f = await this.myFamily(userId, familyId);
    if (f.phoneFreeStart === null) throw new BadRequestException('Set a family phone-free time first.');
    const day = localDate(await this.access.familyTimezone(familyId));
    await this.prisma.pledgeCheck.upsert({ where: { familyId_userId_day: { familyId, userId, day } }, create: { familyId, userId, day, kept }, update: { kept } });
    return this.phoneFree(userId, familyId);
  }

  async childExtras(userId: string, childId: string) {
    const c = await this.access.child(userId, childId);
    return { quizEnabled: c.quizEnabled, sosSmsPhone: c.sosSmsPhone, dataLimitMb: c.dataLimitMb, learnEnabled: c.learnEnabled, uploadsEnabled: c.uploadsEnabled, approveNewApps: c.approveNewApps, gamesEnabled: c.gamesEnabled, gamesMinutes: c.gamesMinutes };
  }

  /** The phone picks these up with its next policy check. */
  async setChildExtras(userId: string, childId: string, dto: ChildExtrasDto) {
    const child = await this.access.child(userId, childId);
    await this.prisma.childProfile.update({ where: { id: childId }, data: { quizEnabled: dto.quizEnabled, sosSmsPhone: dto.sosSmsPhone, dataLimitMb: dto.dataLimitMb, learnEnabled: dto.learnEnabled, uploadsEnabled: dto.uploadsEnabled, approveNewApps: dto.approveNewApps, gamesEnabled: dto.gamesEnabled, gamesMinutes: dto.gamesMinutes } });
    // consent withdrawn: what was uploaded under it goes too
    if (dto.uploadsEnabled === false) await this.prisma.learnDoc.deleteMany({ where: { childId } });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'CHILD_EXTRAS_UPDATED', entity: 'child_profiles', entityId: childId });
    return this.childExtras(userId, childId);
  }

  async askContact(childId: string, dto: ContactAskDto) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.trustedContactsOnly) throw new ConflictException('Trusted contacts is off, so you can already call any number.');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Say who this number belongs to.');
    if (await this.prisma.trustedContact.findUnique({ where: { childId_phone: { childId, phone: dto.phone } } })) {
      throw new ConflictException('This number is already on your list.');
    }
    const waiting = await this.prisma.contactRequest.findMany({ where: { childId, status: 'PENDING' } });
    if (waiting.some((w) => w.phone === dto.phone)) throw new ConflictException('You already asked for this number.');
    if (waiting.length >= 3) throw new ConflictException('Wait for your parent to answer your other requests first.');
    const r = await this.prisma.contactRequest.create({ data: { childId, name, phone: dto.phone } });
    await this.notifications.notifyGuardians(child.familyId, 'SAFETY_ALERT', `${child.displayName} asked to add a number`,
      `${child.displayName} wants ${name} on the trusted contacts. Open Safety to decide.`, { childId, kind: 'CONTACT_REQUEST' });
    return { id: r.id, status: r.status };
  }

  async contactRequests(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.contactRequest.findMany({ where: { childId, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, phone: true } });
  }

  /** Approving adds the number to the trusted list; the phone picks it up with its next policy check. */
  async decideContact(userId: string, requestId: string, approve: boolean) {
    const r = await this.prisma.contactRequest.findUnique({ where: { id: requestId } });
    if (!r) throw new NotFoundException('Not found');
    const child = await this.access.child(userId, r.childId);
    const status = approve ? 'APPROVED' : 'DECLINED';
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.contactRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { status } });
      if (claimed.count !== 1) throw new ConflictException('This request was already answered.');
      if (approve) {
        // the parent's own screen saves at most 50 contacts; throwing here also leaves the request waiting
        if ((await tx.trustedContact.count({ where: { childId: r.childId } })) >= 50) throw new ConflictException('The trusted list is full (50). Remove a contact first.');
        await tx.trustedContact.upsert({ where: { childId_phone: { childId: r.childId, phone: r.phone } }, create: { childId: r.childId, name: r.name, phone: r.phone }, update: { name: r.name } });
      }
    });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: `CONTACT_REQUEST_${status}`, entity: 'contact_requests', entityId: requestId });
    return { status };
  }

  private async quizDay(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.quizEnabled) throw new ConflictException('Your parent has not turned on questions for extra time.');
    const day = localDate(await this.access.familyTimezone(child.familyId));
    // lessons earn from the same daily allowance
    const won = (await this.prisma.quizAttempt.count({ where: { childId, day, passed: true } })) + (await this.prisma.learnSet.count({ where: { childId, day, rewarded: true } }));
    if (won >= QUIZ_REWARDS_PER_DAY) throw new ConflictException('You have earned all of today\'s extra time.');
    return { child, day };
  }

  /** The answers stay on the server; the phone only gets the questions. */
  async newQuiz(childId: string) {
    const { child, day } = await this.quizDay(childId);
    const age = child.birthYear ? new Date().getFullYear() - child.birthYear : 10;
    const questions = makeQuestions(age);
    const a = await this.prisma.quizAttempt.create({ data: { childId, day, answers: questions.map((q) => q.answer) } });
    return { id: a.id, minutes: QUIZ_MINUTES, questions: questions.map((q) => q.text) };
  }

  /** One try per set of questions; all five must be right. */
  async answer(childId: string, attemptId: string, answers: number[]) {
    const { day } = await this.quizDay(childId);
    const a = await this.prisma.quizAttempt.findFirst({ where: { id: attemptId, childId, day } });
    if (!a) throw new NotFoundException('Start a new set of questions.');
    const claimed = await this.prisma.quizAttempt.updateMany({ where: { id: a.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw new ConflictException('These questions were already answered.');
    const right = a.answers.filter((v, i) => answers[i] === v).length;
    if (right < QUIZ_QUESTIONS) return { passed: false, right, of: QUIZ_QUESTIONS, minutes: 0 };
    await this.prisma.$transaction([
      this.prisma.quizAttempt.update({ where: { id: a.id }, data: { passed: true } }),
      this.prisma.timeGrant.create({ data: { childId, minutes: QUIZ_MINUTES, validDate: day } }),
    ]);
    return { passed: true, right, of: QUIZ_QUESTIONS, minutes: QUIZ_MINUTES };
  }
}
