import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { localDate } from '../common/time';
import { AI_CLIENT, TextWriter } from '../ai/claude.client';
import { QUIZ_MINUTES, QUIZ_REWARDS_PER_DAY } from '../extras/quiz';
import { AcademicService } from './academic.service';
import { diagnose, nextSkill, Progress, SkillAnswer } from './diagnosis';
import { AskDto, PracticeDto, ReportDto } from './learn.dto';
import { ALL_GRADES, bankQuestions, PRACTICE_QUESTIONS, Question, shuffle, Subject, SUBJECT_NAMES, SUBJECTS, TOPICS } from './lessons';
import { MIXED } from './mastery';
import { bestPassages, mentioning, reference } from './passages';
import { askMessage, askSystem, parseQuestions, practiceSystem, mustBeEnglish } from './tutor';

export const ASKS_PER_DAY = 20;
export const SETS_PER_DAY = 20;
export const PASS_MARK = 4;

/** Kept with a practice set until it is answered. */
interface Label { questionId: string; skillId: string; language: string; mistakes: string[] }

@Injectable()
export class LearnService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly academic: AcademicService,
    @Optional() @Inject(AI_CLIENT) private readonly ai: TextWriter | null,
  ) {}

  private async pupil(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.learnEnabled) throw new ConflictException('Your parent has not turned on the Learn button.');
    const day = localDate(await this.access.familyTimezone(child.familyId));
    return { child, day };
  }

  async studying(childId: string) {
    const p = await this.pupil(childId);
    if (!p.child.grade) throw new ConflictException('Choose your class first.');
    return { ...p, grade: p.child.grade };
  }

  /**
   * What each grade can study: the built-in topics, plus topics staff have approved work for. Lesson text only helps when there is
   * an AI to teach from it; without one a new topic needs enough approved questions of its own.
   */
  async catalogue(): Promise<Map<number, Record<Subject, string[]>>> {
    const [passages, questions] = await Promise.all([
      this.ai && !this.ai.local ? this.prisma.learningPassage.groupBy({ by: ['grade', 'subject', 'topic'], where: { status: 'APPROVED' } }) : [],
      this.prisma.learningQuestion.groupBy({ by: ['grade', 'subject', 'topic', 'language'], where: { status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, type: { in: ['MULTIPLE_CHOICE', 'TRUE_FALSE'] } }, _count: true }),
    ]);
    const extra = [...passages, ...questions.filter((q) => q._count >= PRACTICE_QUESTIONS)];
    const out = new Map<number, Record<Subject, string[]>>();
    for (const grade of ALL_GRADES) {
      const topics = Object.fromEntries(SUBJECTS.map((s) => [s, [...new Set([...(TOPICS[grade]?.[s] ?? []), ...extra.filter((x) => x.grade === grade && x.subject === s).map((x) => x.topic)])]])) as Record<Subject, string[]>;
      if (SUBJECTS.some((s) => topics[s].length)) out.set(grade, topics);
    }
    return out;
  }

  /** Classes a child can choose: those with topics to study, and those with only published material. */
  private async grades(topics: Map<number, unknown>) {
    const papers = await this.prisma.eduResource.findMany({ where: { status: 'PUBLISHED', category: { notIn: ['ANSWER_KEY', 'MARKING_GUIDE'] } }, distinct: ['grade'], select: { grade: true } });
    return [...new Set([...topics.keys(), ...papers.map((p) => p.grade)])].sort((a, b) => a - b);
  }

  /** Only what staff approved for this class and subject. */
  private approved(grade: number, subject: string, only: Prisma.LearningPassageWhereInput, take: number) {
    // newest first, so a newly published book is preferred to the one it updates
    return this.prisma.learningPassage.findMany({ where: { grade, subject, status: 'APPROVED', ...only }, orderBy: { createdAt: 'desc' }, take, select: { topic: true, source: true, chapter: true, page: true, text: true } });
  }

  private async matching(grade: number, subject: string, question: string) {
    return bestPassages(question, await this.approved(grade, subject, mentioning(question), 5000));
  }

  /** Five questions from the reviewed bank for this topic and language, or null when it does not have five yet. */
  /** Where the child stands on each approved skill of a subject that they have answered questions on. */
  private async skillProgress(childId: string, subject: string) {
    const rows = await this.prisma.skillResult.findMany({ where: { childId, skill: { subject, status: 'APPROVED' } }, orderBy: { createdAt: 'asc' } });
    const bySkill = new Map<string, SkillAnswer[]>();
    for (const r of rows) bySkill.set(r.skillId, [...(bySkill.get(r.skillId) ?? []), { correct: r.correct, mistakeId: r.mistakeId, questionId: r.questionId, day: r.day.getTime() }]);
    return new Map<string, Progress>([...bySkill].map(([id, answers]) => [id, { ...diagnose(answers), last: answers[answers.length - 1].day }]));
  }

  private async fromBank(childId: string, day: Date, grade: number, dto: PracticeDto): Promise<(Question & { label: Label | null })[] | null> {
    const rows = await this.prisma.learningQuestion.findMany({
      where: { grade, subject: dto.subject, topic: dto.topic, language: dto.language, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, type: { in: ['MULTIPLE_CHOICE', 'TRUE_FALSE'] } },
    });
    if (rows.length < PRACTICE_QUESTIONS) return null;
    // only a skill a reviewer has approved is allowed to say anything about a child
    const skills = await this.prisma.skill.findMany({ where: { subject: dto.subject, status: 'APPROVED' }, select: { id: true, position: true, needs: { select: { needsId: true } } } });
    const approved = new Set(skills.map((s) => s.id));
    // questions on the skill the child needs now go first; the rest of the set is the topic as usual
    const target = nextSkill(skills.map((s) => ({ id: s.id, position: s.position, needs: s.needs.map((n) => n.needsId) })),
      await this.skillProgress(childId, dto.subject), new Set(rows.flatMap((q) => q.skillId ?? [])), day.getTime());
    const mixed = shuffle(rows, Math.random);
    const picked = [...mixed.filter((q) => target && q.skillId === target), ...mixed.filter((q) => !target || q.skillId !== target)].slice(0, PRACTICE_QUESTIONS);
    return picked.map((q) => {
      // the mistake labels go by position, so they are moved together with the options
      const places = q.options.map((_, i) => i);
      const order = q.type === 'TRUE_FALSE' ? places : shuffle(places, Math.random);
      const label: Label | null = q.skillId && approved.has(q.skillId) ? { questionId: q.id, skillId: q.skillId, language: dto.language, mistakes: order.map((i) => q.optionMistakes[i] ?? '') } : null;
      return { text: q.text, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answerIndex!), why: q.explanation, label };
    });
  }

  /** Extra time earned today, by the sums quiz and by lessons together. */
  private async rewardsToday(childId: string, day: Date) {
    const [quiz, lessons] = await Promise.all([
      this.prisma.quizAttempt.count({ where: { childId, day, passed: true } }),
      this.prisma.learnSet.count({ where: { childId, day, rewarded: true } }),
    ]);
    return quiz + lessons;
  }

  private async report(childId: string, day: Date) {
    const since = new Date(day.getTime() - 29 * 24 * 3600_000);
    const rows = await this.prisma.learnSet.findMany({ where: { childId, day: { gte: since }, kind: { not: 'WISH' } }, select: { kind: true, subject: true, topic: true, correct: true, day: true } });
    const done = rows.filter((r) => r.kind === 'PRACTICE' && r.correct !== null);
    const sum = (list: typeof done) => ({ sets: list.length, right: list.reduce((n, r) => n + (r.correct ?? 0), 0), of: list.length * PRACTICE_QUESTIONS });
    const topics = [...new Set(done.filter((r) => r.topic !== MIXED).map((r) => `${r.subject}|${r.topic}`))].map((key) => {
      const [subject, topic] = key.split('|');
      return { subject, topic, ...sum(done.filter((r) => r.subject === subject && r.topic === topic)) };
    });
    // the topic with the lowest score, if any is below the pass mark: what to practise next
    const weakest = topics.filter((t) => t.right / t.of < PASS_MARK / PRACTICE_QUESTIONS).sort((a, b) => a.right / a.of - b.right / b.of)[0] ?? null;
    const days = new Set(rows.map((r) => r.day.getTime()));
    let streak = 0;
    // a day not studied yet does not break the run until it is over
    for (let t = days.has(day.getTime()) ? day.getTime() : day.getTime() - 24 * 3600_000; days.has(t); t -= 24 * 3600_000) streak++;
    return {
      subjects: SUBJECTS.map((s) => ({ subject: s, name: SUBJECT_NAMES[s], ...sum(done.filter((r) => r.subject === s)) })),
      weakest, streak, questionsAsked: rows.filter((r) => r.kind === 'ASK').length,
    };
  }

  async home(childId: string) {
    const { child, day } = await this.pupil(childId);
    return {
      grade: child.grade, aiReady: !!this.ai, minutes: QUIZ_MINUTES, passMark: PASS_MARK,
      rewardsLeft: Math.max(0, QUIZ_REWARDS_PER_DAY - (await this.rewardsToday(childId, day))),
      ...(await this.catalogue().then(async (c) => ({ grades: await this.grades(c), topics: child.grade ? c.get(child.grade) ?? null : null }))),
      ...(await this.report(childId, day)),
      uploads: child.uploadsEnabled,
      levels: await this.academic.levels(childId, day),
      goals: await this.academic.goals(childId, day),
      cheer: child.learnCheer,
    };
  }

  async agree(childId: string, subject: string) {
    await this.pupil(childId);
    await this.academic.agree(childId, subject);
    return this.home(childId);
  }

  async setGrade(childId: string, grade: number) {
    await this.pupil(childId);
    if (!(await this.grades(await this.catalogue())).includes(grade)) throw new BadRequestException('There are no lessons for that grade yet.');
    await this.prisma.childProfile.update({ where: { id: childId }, data: { grade } });
    return this.home(childId);
  }

  async practice(childId: string, dto: PracticeDto) {
    const { grade, day } = await this.studying(childId);
    if (!(await this.catalogue()).get(grade)?.[dto.subject].includes(dto.topic)) throw new BadRequestException('That topic is not in your class.');
    if ((await this.prisma.learnSet.count({ where: { childId, day, kind: 'PRACTICE' } })) >= SETS_PER_DAY) throw new ConflictException('That is enough practice for today. Come back tomorrow.');
    const lesson = await this.approved(grade, dto.subject, { topic: dto.topic }, 3);
    const reviewed = await this.fromBank(childId, day, grade, dto); // reviewed questions come before anything the AI writes
    // unreviewed questions from a small local model have wrong answer keys, so they never mark a child
    const written = !reviewed && this.ai && !this.ai.local
      ? parseQuestions(await this.ai.write(practiceSystem(grade, dto.subject, dto.language) + reference(lesson), `Make questions on this topic: ${dto.topic}`, 4000))
      : null;
    // the built-in bank is English and covers the subject as a whole, not one topic
    if (!reviewed && !written && !TOPICS[grade]) throw new ServiceUnavailableException('There are no questions for this topic in this language yet.');
    const questions = reviewed ?? written ?? bankQuestions(grade, dto.subject as Subject);
    const topic = reviewed || written ? dto.topic : MIXED;
    const set = await this.prisma.learnSet.create({
      data: {
        childId, day, kind: 'PRACTICE', subject: dto.subject, topic, answers: questions.map((q) => q.answer), notes: questions.map((q) => q.why),
        ...(reviewed?.some((q) => q.label) && { labels: reviewed.map((q) => q.label) as unknown as Prisma.InputJsonValue }),
      },
    });
    return { id: set.id, fromAi: !!written, reviewed: !!reviewed, topic, questions: questions.map((q) => ({ text: q.text, options: q.options })) };
  }

  /**
   * What the labelled questions of a set say about each skill, and the hint for each mistake made.
   * A skill or mistake removed since is left out, and a skill waiting for review again gives no hint.
   */
  private async marked(childId: string, day: Date, labels: (Label | null)[] | null, right: number[], given: number[]) {
    const skills = labels ? await this.prisma.skill.findMany({ where: { id: { in: labels.flatMap((l) => l?.skillId ?? []) } }, include: { mistakes: true } }) : [];
    const now = Date.now();
    const hints: string[] = [];
    const results = (labels ?? []).flatMap((label, i) => {
      const skill = skills.find((s) => s.id === label?.skillId);
      if (!label || !skill) return [];
      const correct = given[i] === right[i];
      const mistake = correct ? undefined : skill.mistakes.find((m) => m.id === label.mistakes[given[i]]);
      const hint = skill.status === 'APPROVED' ? (mistake?.pupilHint as Record<string, string> | undefined)?.[label.language] : undefined;
      if (hint) hints[i] = hint;
      // a millisecond apart, so the answers of one set keep their order
      return [{ childId, day, skillId: skill.id, questionId: label.questionId, correct, mistakeId: mistake?.id ?? null, createdAt: new Date(now + i) }];
    });
    return { results, hints };
  }

  /** One try per set. Enough right answers earn extra time, within the same daily cap as the sums quiz. */
  async answer(childId: string, setId: string, answers: number[]) {
    const { day } = await this.studying(childId);
    const set = await this.prisma.learnSet.findFirst({ where: { id: setId, childId, day, kind: 'PRACTICE' } });
    if (!set) throw new NotFoundException('Start a new set of questions.');
    const claimed = await this.prisma.learnSet.updateMany({ where: { id: set.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw new ConflictException('These questions were already answered.');
    const right = set.answers.filter((v, i) => answers[i] === v).length;
    const rewarded = right >= PASS_MARK && (await this.rewardsToday(childId, day)) < QUIZ_REWARDS_PER_DAY;
    const { results, hints } = await this.marked(childId, day, set.labels as unknown as (Label | null)[] | null, set.answers, answers);
    await this.prisma.$transaction([
      this.prisma.learnSet.update({ where: { id: set.id }, data: { correct: right, rewarded } }),
      this.prisma.skillResult.createMany({ data: results }),
      ...(rewarded ? [this.prisma.timeGrant.create({ data: { childId, minutes: QUIZ_MINUTES, validDate: day } })] : []),
    ]);
    await this.academic.goalReached(childId, set.subject, day);
    return { right, of: set.answers.length, minutes: rewarded ? QUIZ_MINUTES : 0, review: set.answers.map((a, i) => ({ answer: a, correct: answers[i] === a, why: hints[i] ? `${hints[i]} ${set.notes[i]}` : set.notes[i] })) };
  }

  /** The mistakes the child keeps making, in words for the tutor. */
  private async repeated(childId: string, subject: string) {
    const ids = [...(await this.skillProgress(childId, subject)).values()].flatMap((p) => p.mistakeId ?? []);
    const mistakes = ids.length ? await this.prisma.mistake.findMany({ where: { id: { in: ids } }, take: 3 }) : [];
    return mistakes.map((m) => (m.description as { en: string }).en);
  }

  async ask(childId: string, dto: AskDto) {
    const { grade, day } = await this.studying(childId);
    if (!this.ai) throw new ServiceUnavailableException('The tutor is not set up yet. Practice questions still work.');
    const used = await this.prisma.learnSet.count({ where: { childId, day, kind: 'ASK' } });
    if (used >= ASKS_PER_DAY) throw new ConflictException('You have used all of today\'s questions.');
    mustBeEnglish(this.ai, dto.language);
    const history = dto.history ?? [];
    // a short reply such as "yes" says nothing about the subject, so the earlier questions help choose the material
    const found = await this.matching(grade, dto.subject, [...history.map((t) => t.question), dto.question].join(' '));
    const { weakest } = await this.report(childId, day);
    const system = askSystem(grade, dto.subject, dto.language, dto.level, dto.style, weakest?.subject === dto.subject ? [weakest.topic] : [], await this.repeated(childId, dto.subject));
    const answer = await this.ai.write(system + reference(found), askMessage(dto.question, history), 2000);
    if (!answer) throw new ServiceUnavailableException('The tutor could not answer just now. Try again.');
    // only that a question was asked is kept, never its words
    await this.prisma.learnSet.create({ data: { childId, day, kind: 'ASK', subject: dto.subject, topic: 'Question', answers: [], notes: [] } });
    // what the tutor was given to teach from; empty means the library had nothing on this
    const sources = [...new Set(found.map((p) => [p.source, p.chapter && `chapter ${p.chapter}`, p.page && `page ${p.page}`].filter(Boolean).join(', ')))];
    return { answer, sources, asksLeft: ASKS_PER_DAY - used - 1 };
  }

  /** The one place the child's words are kept: they chose to send them to staff. */
  async reportAnswer(childId: string, dto: ReportDto) {
    const { grade, day } = await this.studying(childId);
    if ((await this.prisma.learningReport.count({ where: { childId, createdAt: { gte: day } } })) >= 10) throw new ConflictException('Thank you. That is enough reports for today.');
    await this.prisma.learningReport.create({ data: { childId, grade, subject: dto.subject, question: dto.question, answer: dto.answer } });
    return { sent: true };
  }

  async progress(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const day = localDate(await this.access.familyTimezone(child.familyId));
    return { enabled: child.learnEnabled, grade: child.grade, aiReady: !!this.ai, ...(await this.report(childId, day)) };
  }
}
