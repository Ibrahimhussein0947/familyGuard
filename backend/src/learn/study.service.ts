import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { isoDate } from '../common/time';
import { AcademicService } from './academic.service';
import { LearnService } from './learn.service';
import { bankQuestions, shuffle, Subject, SUBJECT_NAMES, SUBJECTS, TOPICS } from './lessons';
import { ExamQuestion, fromBankRow, Given, mark, paper, rightAnswer, topicReport } from './marking';
import { checkPick, nextSkill, understanding } from './diagnosis';
import { improved, MIXED, topicLevels } from './mastery';
import { bestMethod } from './study-method';
import { PRACTICE_QUESTIONS } from './lessons';
import { earnedBadges, learningPath, MINUTES_PER_TASK, TopicState, weekPlan } from './planner';
import { LessonQueryDto, PathQueryDto, StudiedDto, PlanDto, StartCheckDto, StartExamDto, StartPaperDto, CardsQueryDto } from './study.dto';
import { likePaper } from './mock';
import { SHAREABLE } from './dataset.dto';
import { markSkills, skillProgress } from './skill-progress';
import { analyse, DISCLAIMER, UNCLASSIFIED } from './analysis';

const DAY = 86_400_000;
export const EXAMS_PER_DAY = 5;
export const MIN_QUESTIONS = 5;
const SECONDS_PER_QUESTION = 90;
const ESSAY_SECONDS = 300;
const GRACE_MS = 60_000;
const PRACTICE_SECONDS = 12 * 3600; // untimed practice may be left and finished later the same day
const named = (subject: string) => SUBJECT_NAMES[subject as Subject] ?? subject.charAt(0).toUpperCase() + subject.slice(1);

/** Exams, the study plan and achievements. */
@Injectable()
export class StudyService {
  constructor(private readonly prisma: PrismaService, private readonly learn: LearnService, private readonly academic: AcademicService) {}

  private async history(childId: string) {
    const rows = await this.prisma.learnExam.findMany({ where: { childId, submittedAt: { not: null } }, orderBy: { submittedAt: 'desc' }, take: 20, select: { subject: true, topic: true, score: true, outOf: true, late: true, day: true, mode: true } });
    return rows.map((e) => ({ ...e, name: named(e.subject), day: isoDate(e.day) }));
  }

  async exams(childId: string) {
    const { grade } = await this.learn.studying(childId);
    const checks = await this.prisma.learningQuestion.groupBy({ by: ['subject'], where: { ...this.bank(grade), skill: { grade, status: 'APPROVED' } } });
    return { topics: (await this.learn.catalogue()).get(grade) ?? null, checkSubjects: checks.map((c) => c.subject), history: await this.history(childId) };
  }

  /** A subject's topics in the order to learn them, worked out from the past papers staff have published. */
  async path(childId: string, q: PathQueryDto) {
    const { grade, day } = await this.learn.studying(childId);
    const [catalogue, past, lessons, questions, history] = await Promise.all([
      this.learn.catalogue(),
      this.prisma.learningQuestion.findMany({ where: { grade, subject: q.subject, origin: 'ORIGINAL', live: true, status: 'APPROVED' }, take: 20_000 }),
      this.prisma.learningPassage.groupBy({ by: ['topic'], where: { grade, subject: q.subject, status: 'APPROVED' }, _count: true }),
      this.prisma.learningQuestion.groupBy({ by: ['topic'], where: { ...this.bank(grade), subject: q.subject, language: q.language }, _count: true }),
      this.academic.history(childId, new Date(day.getTime() - 89 * DAY)),
    ]);
    const examined = analyse(past.map((r) => ({ ...r, paper: r.resourceId ?? '' })), catalogue.get(grade)?.[q.subject] ?? []);
    const levels = topicLevels(history).filter((t) => t.subject === q.subject);
    const names = [...new Set([...examined.topics.map((t) => t.topic), ...lessons.map((l) => l.topic)])].filter((t) => t !== UNCLASSIFIED);
    // curriculum topics first in their own order, so equally examined ones stay in that order
    const inOrder = [...new Set([...(catalogue.get(grade)?.[q.subject] ?? []), ...names])];
    return {
      papers: examined.papers, years: examined.years, note: DISCLAIMER,
      topics: learningPath(inOrder.map((topic) => {
        const asked = examined.topics.find((t) => t.topic === topic);
        return {
          topic, asked: asked?.questions ?? 0, years: asked?.years.length ?? 0,
          lessons: lessons.find((l) => l.topic === topic)?._count ?? 0, questions: questions.find((x) => x.topic === topic)?._count ?? 0,
          level: levels.find((t) => t.topic === topic)?.level ?? null,
        };
      }), MIN_QUESTIONS),
    };
  }

  private async method(childId: string, day: Date) {
    const rows = await this.prisma.learnSet.findMany({
      where: { childId, day: { gte: new Date(day.getTime() - 89 * DAY) }, kind: { in: ['STUDY', 'PRACTICE'] } },
      select: { kind: true, subject: true, topic: true, correct: true, notes: true, day: true, createdAt: true, usedAt: true },
    });
    // a practice set counts from when it was answered
    return bestMethod(rows.map((r) => ({ ...r, of: PRACTICE_QUESTIONS, day: r.day.getTime(), at: (r.usedAt ?? r.createdAt).getTime(), method: r.notes[0] })));
  }

  /** Notes how a topic was studied. Kept with the other learning records and deleted with them. */
  async studied(childId: string, dto: StudiedDto) {
    const { day } = await this.learn.studying(childId);
    await this.prisma.learnSet.create({ data: { childId, day, kind: 'STUDY', subject: dto.subject, topic: dto.topic, answers: [], notes: [dto.method] } });
    return { saved: true };
  }

  /** The book text staff approved for one topic, with where it comes from. Needs no AI. */
  async lesson(childId: string, q: LessonQueryDto) {
    const { grade } = await this.learn.studying(childId);
    const passages = await this.prisma.learningPassage.findMany({
      where: { grade, subject: q.subject, topic: q.topic, status: 'APPROVED' }, orderBy: [{ source: 'asc' }, { createdAt: 'asc' }], take: 10,
      select: { text: true, source: true, chapter: true, page: true },
    });
    // a picture lesson is shown only while the passage it was made from is still approved
    const pictures = await this.prisma.pictureLesson.findMany({
      where: { status: 'APPROVED', passage: { grade, subject: q.subject, topic: q.topic, status: 'APPROVED' } }, orderBy: { createdAt: 'asc' }, take: 5,
      select: { title: true, slides: true, origin: true },
    });
    const { day } = await this.learn.studying(childId);
    return { topic: q.topic, passages, pictures, best: (await this.method(childId, day)).best };
  }

  /** Questions of this class that a computer can mark. */
  private bank(grade: number) {
    return { grade, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, type: { in: ['MULTIPLE_CHOICE', 'TRUE_FALSE'] } };
  }

  /** The first check of a subject: a few questions on each skill, so there is something to go on. No time limit. */
  async check(childId: string, dto: StartCheckDto) {
    const { grade, day } = await this.learn.studying(childId);
    if ((await this.prisma.learnExam.count({ where: { childId, day } })) >= EXAMS_PER_DAY) throw new ConflictException('That is enough exams for today. Come back tomorrow.');
    const skills = await this.prisma.skill.findMany({ where: { grade, subject: dto.subject, status: 'APPROVED' }, select: { id: true, position: true } });
    const [rows, done] = await Promise.all([
      this.prisma.learningQuestion.findMany({ where: { ...this.bank(grade), subject: dto.subject, language: dto.language, skillId: { in: skills.map((s) => s.id) } } }),
      this.prisma.skillResult.groupBy({ by: ['skillId'], where: { childId }, _count: true }),
    ]);
    const picked = checkPick(skills, new Map(done.map((d) => [d.skillId, d._count])), shuffle(rows, Math.random));
    if (picked.length < 3) throw new ServiceUnavailableException('There is no skill check for that subject yet.');
    const questions = picked.map((q) => fromBankRow(q));
    const exam = await this.prisma.learnExam.create({
      data: { childId, day, subject: dto.subject, mode: 'CHECK', questions: questions as unknown as Prisma.InputJsonValue, endsAt: new Date(Date.now() + PRACTICE_SECONDS * 1000) },
    });
    return { id: exam.id, seconds: null, questions: paper(questions) };
  }

  /** What a finished paper shows: how each topic went, where the skills in it now stand, and what to do next. */
  private async report(childId: string, grade: number, subject: string, today: number, questions: ExamQuestion[], results: { topic: string; correct: boolean }[], hints: string[]) {
    const skills = await this.prisma.skill.findMany({ where: { grade, subject, status: 'APPROVED' }, include: { needs: true, _count: { select: { questions: { where: this.bank(grade) } } } } });
    const progress = await skillProgress(this.prisma, childId, subject);
    const language = questions.find((q) => q.label)?.label!.language ?? 'en';
    const named = (name: unknown) => (name as Record<string, string>)[language] ?? (name as Record<string, string>).en;
    const tested = new Set(questions.flatMap((q) => q.label?.skillId ?? []));
    const next = nextSkill(skills.map((s) => ({ id: s.id, position: s.position, needs: s.needs.map((n) => n.needsId) })), progress,
      new Set(skills.filter((s) => s._count.questions).map((s) => s.id)), today);
    const target = skills.find((s) => s.id === next);
    return {
      topics: topicReport(results.filter((r) => r.topic !== MIXED)),
      skills: skills.filter((s) => tested.has(s.id)).sort((a, b) => a.position - b.position)
        .map((s) => ({ name: named(s.name), level: understanding(progress.get(s.id)?.state ?? 'NOT_ENOUGH') })),
      mistakes: [...new Set(hints.filter(Boolean))],
      next: target ? { skill: named(target.name), topic: target.topic } : null,
    };
  }

  /** Only a skill a reviewer has approved is allowed to say anything about a child. */
  private async approvedLabels(questions: ExamQuestion[]) {
    const skills = await this.prisma.skill.findMany({ where: { id: { in: questions.flatMap((q) => q.label?.skillId ?? []) }, status: 'APPROVED' }, select: { id: true } });
    const approved = new Set(skills.map((s) => s.id));
    return questions.map(({ label, ...q }): ExamQuestion => (label && approved.has(label.skillId) ? { ...q, label } : q));
  }

  /** Reviewed questions first. A whole-subject exam may be filled up from the built-in English bank; a topic or difficulty may not. */
  async start(childId: string, dto: StartExamDto) {
    const { grade, day } = await this.learn.studying(childId);
    if ((await this.prisma.learnExam.count({ where: { childId, day } })) >= EXAMS_PER_DAY) throw new ConflictException('That is enough exams for today. Come back tomorrow.');
    const rows = await this.prisma.learningQuestion.findMany({
      where: { grade, subject: dto.subject, language: dto.language, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, ...(dto.topic ? { topic: dto.topic } : {}), ...(dto.difficulty ? { difficulty: dto.difficulty } : {}) },
    });
    const questions = await this.approvedLabels(shuffle(rows, Math.random).slice(0, dto.length).map((q) => fromBankRow(q)));
    if (!dto.topic && !dto.difficulty && dto.language === 'en' && TOPICS[grade]) {
      const seen = new Set(questions.map((q) => q.text));
      for (let tries = 0; tries < 20 && questions.length < dto.length; tries++) {
        for (const q of bankQuestions(grade, dto.subject)) {
          if (questions.length >= dto.length || seen.has(q.text)) continue;
          seen.add(q.text);
          questions.push({ type: 'MULTIPLE_CHOICE', topic: MIXED, text: q.text, why: q.why, options: q.options, answer: q.answer });
        }
      }
    }
    if (questions.length < MIN_QUESTIONS) throw new ServiceUnavailableException('There are not enough questions for that exam yet. Try the whole subject.');
    const seconds = questions.reduce((n, q) => n + (q.type === 'ESSAY' ? ESSAY_SECONDS : SECONDS_PER_QUESTION), 0);
    const exam = await this.prisma.learnExam.create({
      data: { childId, day, subject: dto.subject, topic: dto.topic ?? null, difficulty: dto.difficulty ?? null, questions: questions as unknown as Prisma.InputJsonValue, endsAt: new Date(Date.now() + seconds * 1000) },
    });
    return { id: exam.id, seconds, questions: paper(questions) };
  }

  /** A new exam following the pattern of the latest published past paper, from questions that paper did not ask. */
  async likePast(childId: string, dto: CardsQueryDto) {
    const { grade, day } = await this.learn.studying(childId);
    if ((await this.prisma.learnExam.count({ where: { childId, day } })) >= EXAMS_PER_DAY) throw new ConflictException('That is enough exams for today. Come back tomorrow.');
    const past = await this.prisma.eduResource.findFirst({
      where: { grade, subject: dto.subject, language: dto.language, status: 'PUBLISHED', category: { startsWith: 'EXAM_' }, rights: { in: [...SHAREABLE] } },
      orderBy: [{ examYear: { sort: 'desc', nulls: 'last' } }, { publishedAt: 'desc' }], omit: { pages: true },
    });
    if (!past) throw new ServiceUnavailableException('There is no past paper for that subject yet.');
    const pattern = await this.prisma.learningQuestion.findMany({ where: { resourceId: past.id, live: true, status: 'APPROVED' }, take: 200 });
    const versions = await this.prisma.eduResource.findMany({ where: { groupId: past.groupId }, select: { id: true } });
    const pool = await this.prisma.learningQuestion.findMany({
      where: { grade, subject: dto.subject, language: dto.language, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, OR: [{ resourceId: null }, { resourceId: { notIn: versions.map((v) => v.id) } }] },
    });
    const picked = likePaper(pattern, shuffle(pool, Math.random));
    if (picked.length < MIN_QUESTIONS) throw new ServiceUnavailableException('There are not enough new questions yet to make an exam like that paper.');
    const questions = await this.approvedLabels(picked.map((q) => fromBankRow(q)));
    const each = past.durationMinutes && pattern.length ? (past.durationMinutes * 60) / pattern.length : null;
    const seconds = Math.round(questions.reduce((n, q) => n + (each ?? (q.type === 'ESSAY' ? ESSAY_SECONDS : SECONDS_PER_QUESTION)), 0));
    const exam = await this.prisma.learnExam.create({
      data: { childId, day, subject: dto.subject, mode: 'MOCK', questions: questions as unknown as Prisma.InputJsonValue, endsAt: new Date(Date.now() + seconds * 1000) },
    });
    return { id: exam.id, title: `Like ${past.title}`, mode: 'MOCK', seconds, wanted: pattern.length, questions: paper(questions) };
  }

  /** Published examination papers for this class, with this child's earlier attempts. */
  async papers(childId: string) {
    const { grade } = await this.learn.studying(childId);
    const papers = await this.prisma.eduResource.findMany({
      where: { grade, status: 'PUBLISHED', category: { startsWith: 'EXAM_' }, rights: { in: [...SHAREABLE] } },
      orderBy: [{ examYear: 'desc' }, { title: 'asc' }], take: 200, omit: { pages: true },
    });
    const ids = papers.map((p) => p.id);
    const [counts, attempts] = await Promise.all([
      this.prisma.learningQuestion.groupBy({ by: ['resourceId'], where: { resourceId: { in: ids }, live: true, status: 'APPROVED', hasFigure: false }, _count: true }),
      this.prisma.learnExam.findMany({ where: { childId, resourceId: { not: null }, submittedAt: { not: null } }, orderBy: { submittedAt: 'asc' }, select: { resourceId: true, mode: true, score: true, outOf: true, late: true, day: true } }),
    ]);
    // earlier versions of a paper count as the same paper when comparing attempts
    const versions = await this.prisma.eduResource.findMany({ where: { groupId: { in: papers.map((p) => p.groupId) } }, select: { id: true, groupId: true } });
    return {
      papers: papers.map((p) => ({
        id: p.id, title: p.title, examType: p.examType, examYear: p.examYear, subject: p.subject, name: named(p.subject),
        questions: counts.find((c) => c.resourceId === p.id)?._count ?? 0, minutes: p.durationMinutes,
        attempts: attempts.filter((a) => versions.some((v) => v.groupId === p.groupId && v.id === a.resourceId))
          .map((a) => ({ mode: a.mode, score: a.score, outOf: a.outOf, late: a.late, day: isoDate(a.day) })),
      })).filter((p) => p.questions),
    };
  }

  async startPaper(childId: string, resourceId: string, dto: StartPaperDto) {
    const { grade, day } = await this.learn.studying(childId);
    const resource = await this.prisma.eduResource.findFirst({ where: { id: resourceId, grade, status: 'PUBLISHED', category: { startsWith: 'EXAM_' }, rights: { in: [...SHAREABLE] } }, omit: { pages: true } });
    if (!resource) throw new NotFoundException('That paper is not available.');
    if ((await this.prisma.learnExam.count({ where: { childId, day } })) >= EXAMS_PER_DAY) throw new ConflictException('That is enough exams for today. Come back tomorrow.');
    const rows = await this.prisma.learningQuestion.findMany({ where: { resourceId, live: true, status: 'APPROVED', hasFigure: false }, take: 200 });
    if (!rows.length) throw new ServiceUnavailableException('That paper has no questions yet.');
    rows.sort((a, b) => (Number(a.number) || 9999) - (Number(b.number) || 9999)); // the order of the paper
    const questions = await this.approvedLabels(rows.map((q) => fromBankRow(q)));
    const timed = resource.durationMinutes ? resource.durationMinutes * 60 : questions.reduce((n, q) => n + (q.type === 'ESSAY' ? ESSAY_SECONDS : SECONDS_PER_QUESTION), 0);
    const seconds = dto.mode === 'MOCK' ? timed : PRACTICE_SECONDS;
    const exam = await this.prisma.learnExam.create({
      data: { childId, day, subject: resource.subject, resourceId, mode: dto.mode, questions: questions as unknown as Prisma.InputJsonValue, endsAt: new Date(Date.now() + seconds * 1000) },
    });
    return { id: exam.id, title: resource.title, mode: dto.mode, seconds: dto.mode === 'MOCK' ? seconds : null, questions: paper(questions) };
  }

  /** For each topic that went wrong: the steps to take, saying which of them there is material for. */
  private async recommend(grade: number, subject: string, topics: string[]) {
    return Promise.all(topics.filter((t) => t !== UNCLASSIFIED).slice(0, 5).map(async (topic) => {
      const [lessons, questions, papers] = await Promise.all([
        this.prisma.learningPassage.count({ where: { grade, subject, topic, status: 'APPROVED' } }),
        this.prisma.learningQuestion.count({ where: { grade, subject, topic, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' } } }),
        this.prisma.learningQuestion.findMany({ where: { grade, subject, topic, live: true, origin: 'ORIGINAL', resourceId: { not: null } }, distinct: ['resourceId'], select: { resourceId: true } }),
      ]);
      const tutored = (SUBJECTS as readonly string[]).includes(subject);
      return {
        topic,
        steps: [
          { step: 'LESSON', text: `Study a lesson on ${topic}`, ready: tutored && lessons > 0 },
          { step: 'GUIDED', text: `Work through ${topic} with the tutor`, ready: tutored },
          { step: 'PRACTICE', text: `Practise more ${topic} questions`, ready: tutored && questions >= MIN_QUESTIONS },
          { step: 'ASSESSMENT', text: `Take a test on ${topic}`, ready: tutored && questions >= MIN_QUESTIONS },
          { step: 'EXAM', text: 'Try another examination paper with this topic', ready: papers.length > 1 },
        ],
      };
    }));
  }

  async submit(childId: string, examId: string, answers: Given[]) {
    const { day, grade } = await this.learn.studying(childId);
    const exam = await this.prisma.learnExam.findFirst({ where: { id: examId, childId } });
    if (!exam) throw new NotFoundException('Start a new exam.');
    const questions = exam.questions as unknown as ExamQuestion[];
    if (answers.length > questions.length) throw new BadRequestException('Too many answers.');
    const marks = questions.map((q, i) => mark(q, answers[i]));
    const results = questions.flatMap((q, i) => (marks[i] === null ? [] : [{ topic: q.topic, correct: marks[i]! }]));
    const score = results.filter((r) => r.correct).length;
    const late = exam.mode !== 'PRACTICE' && exam.mode !== 'CHECK' && Date.now() > exam.endsAt.getTime() + GRACE_MS;
    const claimed = await this.prisma.learnExam.updateMany({ where: { id: exam.id, submittedAt: null }, data: { submittedAt: new Date(), results, score, outOf: results.length, late } });
    if (claimed.count !== 1) throw new ConflictException('This exam was already handed in.');
    // a question left unanswered says nothing about a mistake, so it is not counted
    const { results: skillResults, hints } = await markSkills(this.prisma, childId, day,
      questions.map((q, i) => (answers[i]?.choice === undefined ? null : q.label ?? null)), questions.map((q) => q.answer), answers.map((a) => a?.choice));
    await this.prisma.skillResult.createMany({ data: skillResults });
    // counts as a day studied, like a practice set
    await this.prisma.learnSet.create({ data: { childId, day, kind: 'EXAM', subject: exam.subject, topic: 'Exam', answers: [], notes: [] } });
    const badges = await this.award(childId, day);
    const missed = [...new Set(results.filter((r) => !r.correct && r.topic !== MIXED).map((r) => r.topic))];
    return {
      score, outOf: results.length, late, newBadges: badges, revise: missed,
      recommendations: await this.recommend(grade, exam.subject, missed),
      report: await this.report(childId, grade, exam.subject, day.getTime(), questions, results, hints),
      review: questions.map((q, i) => ({ text: q.text, type: q.type, from: q.from, verified: !q.unverified, correct: marks[i], answer: rightAnswer(q), why: hints[i] ? `${hints[i]} ${q.why}` : q.why })),
    };
  }

  /** Records any achievement newly reached and returns just those. */
  async award(childId: string, day: Date): Promise<string[]> {
    const since = new Date(day.getTime() - 89 * DAY);
    const rows = await this.prisma.learnSet.findMany({ where: { childId, day: { gte: since }, kind: { not: 'WISH' } }, select: { kind: true, day: true } });
    const days = new Set(rows.map((r) => r.day.getTime()));
    let streak = 0;
    for (let t = day.getTime(); days.has(t); t -= DAY) streak++;
    const recent = new Date(day.getTime() - 13 * DAY);
    const [all, now, past, exams, goals] = await Promise.all([
      this.academic.history(childId, since), this.academic.history(childId, new Date(day.getTime() - 6 * DAY), day),
      this.academic.history(childId, recent, new Date(day.getTime() - 7 * DAY)),
      this.prisma.learnExam.findMany({ where: { childId, submittedAt: { not: null }, OR: [{ mode: null }, { mode: { not: 'CHECK' } }] }, select: { score: true, outOf: true } }),
      this.academic.goals(childId, day),
    ]);
    const codes = earnedBadges({
      sets: rows.filter((r) => r.kind === 'PRACTICE').length, streak, strong: topicLevels(all).filter((t) => t.level === 'STRONG').length,
      improved: improved(now, past).length, exams: exams.length,
      bestExam: Math.max(0, ...exams.map((e) => (e.outOf && e.outOf >= MIN_QUESTIONS ? (100 * e.score!) / e.outOf : 0))),
      goalsMet: goals.filter((g) => g.done >= g.target).length,
    });
    const have = new Set((await this.prisma.learnBadge.findMany({ where: { childId }, select: { code: true } })).map((b) => b.code));
    const fresh = codes.filter((c) => !have.has(c));
    if (fresh.length) await this.prisma.learnBadge.createMany({ data: fresh.map((code) => ({ childId, code })), skipDuplicates: true });
    return fresh;
  }

  async badges(childId: string) {
    await this.learn.studying(childId);
    return { badges: (await this.prisma.learnBadge.findMany({ where: { childId }, orderBy: { earnedAt: 'asc' }, select: { code: true } })).map((b) => b.code) };
  }

  async plan(childId: string) {
    const { grade, day } = await this.learn.studying(childId);
    const saved = await this.prisma.studyPlan.findUnique({ where: { childId } });
    const minutes = saved?.minutesPerDay ?? 30;
    const exams = ((saved?.exams ?? []) as { subject: string; date: string }[]).filter((e) => e.date >= isoDate(day));
    const topics = (await this.learn.catalogue()).get(grade) ?? ({} as Partial<Record<Subject, string[]>>);
    const since = new Date(day.getTime() - 89 * DAY);
    // worked out from what was done before today, so today's tasks stay on the list and can be ticked
    const before = await this.academic.history(childId, since, new Date(day.getTime() - DAY));
    const states: TopicState[] = topicLevels(before).filter((t) => topics[t.subject as Subject]?.includes(t.topic)).map((t) => ({
      ...t, last: Math.floor(Math.max(...before.filter((r) => r.subject === t.subject && r.topic === t.topic).map((r) => r.at)) / DAY) * DAY,
    }));
    const week = weekPlan(day.getTime(), minutes, exams, topics, states);
    const today = await this.prisma.learnSet.findMany({ where: { childId, day, kind: 'PRACTICE', correct: { not: null } }, select: { subject: true, topic: true } });
    // a mixed set (no questions for that one topic yet) ticks one task of its subject
    const spare = SUBJECTS.map((s) => [s, today.filter((t) => t.subject === s && t.topic === MIXED).length] as const);
    const left = new Map<string, number>(spare);
    const tasks = week[0].tasks.map((t) => {
      let done = today.some((d) => d.subject === t.subject && d.topic === t.topic);
      if (!done && left.get(t.subject)! > 0) { left.set(t.subject, left.get(t.subject)! - 1); done = true; }
      return { ...t, done };
    });
    return { minutesPerDay: minutes, exams, minutesPerTask: MINUTES_PER_TASK, days: [{ ...week[0], tasks }, ...week.slice(1)] };
  }

  async savePlan(childId: string, dto: PlanDto) {
    const { day } = await this.learn.studying(childId);
    if (dto.exams.some((e) => e.date < isoDate(day))) throw new BadRequestException('An exam date is in the past.');
    if (new Set(dto.exams.map((e) => e.subject)).size !== dto.exams.length) throw new BadRequestException('One exam date for each subject.');
    const data = { minutesPerDay: dto.minutesPerDay, exams: dto.exams.map((e) => ({ subject: e.subject, date: e.date })) };
    await this.prisma.studyPlan.upsert({ where: { childId }, create: { childId, ...data }, update: data });
    return this.plan(childId);
  }
}
