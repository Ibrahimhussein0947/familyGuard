import { deflateRawSync } from 'node:zlib';
import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { analyse } from '../src/learn/analysis';
import { parseAnswerKey, parsePaper, readAnswer, tableQuestions } from '../src/learn/exam-parser';
import { csvRows, docxText, sniff, xlsxSheets } from '../src/learn/files';
import { holds, inLanguage } from '../src/learn/quality.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

/** A zip as Word and Excel write them, enough for the reader. */
function zip(files: Record<string, string>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += head.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const PAPER = `[page 1]
Mathematics Examination
1. What is 2 + 3? (2 marks)
A. 4
B. 5
C. 6
2. Solve x + 4 = 10.
A. 6   B. 14   C. 4
3. Explain why a triangle has 180 degrees.
4. True or false: 7 is a prime number.
[page 2]
Answer key
1. B
2. A`;

describe('reading uploaded files', () => {
  it('finds questions, choices, marks and a printed answer key', () => {
    const q = parsePaper(PAPER);
    expect(q.map((x) => [x.number, x.type, x.options.length, x.answer])).toEqual([
      ['1', 'MULTIPLE_CHOICE', 3, 'B'], ['2', 'MULTIPLE_CHOICE', 3, 'A'], ['3', 'ESSAY', 0, null], ['4', 'TRUE_FALSE', 2, null],
    ]);
    expect(q[0]).toMatchObject({ text: 'What is 2 + 3?', marks: 2 });
    expect(q[1].options).toEqual(['6', '14', '4']);
  });

  it('reads answer keys and refuses an answer that is not one of the choices', () => {
    expect([...parseAnswerKey('1.C 2.A 3.D')]).toEqual([['1', 'C'], ['2', 'A'], ['3', 'D']]);
    expect([...parseAnswerKey('1) 42 cm\n2 - True')]).toEqual([['1', '42 cm'], ['2', 'True']]);
    expect(readAnswer({ type: 'MULTIPLE_CHOICE', options: ['a', 'b'] }, 'D')).toBeNull();
    expect(readAnswer({ type: 'TRUE_FALSE', options: ['True', 'False'] }, 'false')).toEqual({ answerIndex: 1, answerText: null });
  });

  it('reads Word, Excel and CSV files', () => {
    const doc = zip({ 'word/document.xml': '<w:document><w:p><w:r><w:t>Cells &amp; tissues</w:t></w:r></w:p><w:p><w:t>Second line</w:t></w:p></w:document>' });
    expect(sniff(doc, 'notes.docx').kind).toBe('DOCX');
    expect(docxText(doc)).toBe('Cells & tissues\nSecond line');
    const book = zip({
      'xl/sharedStrings.xml': '<sst><si><t>question</t></si><si><t>answer</t></si><si><t>Capital of Ethiopia?</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row><c r="A2" t="s"><v>2</v></c><c r="B2" t="inlineStr"><is><t>Addis Ababa</t></is></c></row></sheetData>',
    });
    expect(tableQuestions(xlsxSheets(book)[0])).toMatchObject([{ text: 'Capital of Ethiopia?', answer: 'Addis Ababa', type: 'SHORT_ANSWER' }]);
    expect(csvRows('question,a,b,answer\n"Which, one?",x,"say ""y""",B\n')).toEqual([['question', 'a', 'b', 'answer'], ['Which, one?', 'x', 'say "y"', 'B']]);
    expect(() => sniff(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0]), 'old.doc')).toThrow();
  });

  it('counts topics over the years without predicting anything', () => {
    const asked = (topic: string, examYear: number) => ({ topic, type: 'MULTIPLE_CHOICE', difficulty: 'MEDIUM', examYear, marks: 1, objective: null, answerStatus: 'OFFICIAL', paper: `p${examYear}` });
    const a = analyse([...[2021, 2022, 2023, 2023, 2023].map((y) => asked('Algebra', y)), asked('Statistics', 2023)], ['Geometry']);
    expect(a.topics.map((t) => [t.topic, t.questions, t.representation])).toEqual([['Algebra', 5, 'frequent'], ['Statistics', 1, 'limited'], ['Geometry', 0, 'not in these papers']]);
    expect(a.recurring).toEqual(['Algebra']);
    expect(a.disclaimer).toContain('does not show what a future examination will ask');
  });

  it('checks an answer for the expected words and the script', () => {
    expect(holds('The answer is 5.', '5')).toBe(true);
    expect(holds('The answer is 15.', '5')).toBe(false);
    expect(inLanguage('አዲስ አበባ', 'am')).toBe(true);
    expect(inLanguage('Addis Ababa', 'am')).toBe(false);
  });
});

describe('AI educational dataset manager', () => {
  let ctx: Ctx;
  let admin: { Authorization: string };
  const ai: TextWriter = {
    model: 'fake',
    write: async (system, user) => {
      if (system.startsWith('You check an answer')) return 'SUPPORTED';
      if (system.includes('staff quality check')) return user.includes('2 + 3') ? 'The answer is 5.' : 'UNKNOWN';
      return null; // reading a paper falls back to the built-in parser
    },
  };
  const two = process.env.ADMIN_TWO_STEP;
  const run = `${Date.now()}`;
  beforeAll(async () => {
    process.env.ADMIN_TWO_STEP = 'off';
    ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai));
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  });
  afterAll(async () => {
    const mine = await ctx.prisma.eduResource.findMany({ where: { title: { contains: run } }, select: { id: true } });
    const ids = mine.map((r) => r.id);
    await ctx.prisma.learningQuestion.deleteMany({ where: { resourceId: { in: ids } } });
    await ctx.prisma.learningPassage.deleteMany({ where: { resourceId: { in: ids } } });
    // only what this run made: the database may be a developer's own
    await ctx.prisma.eduTestCase.deleteMany({ where: { question: { contains: run } } });
    await ctx.prisma.eduTestRun.deleteMany({ where: { label: run } });
    await ctx.prisma.eduResource.deleteMany({ where: { id: { in: ids } } });
    process.env.ADMIN_TWO_STEP = two;
    await destroyCtx(ctx);
  });

  const info = (title: string, extra: Record<string, string> = {}) => ({
    title: `${title} ${run}`, country: 'Ethiopia', curriculum: 'Test curriculum', grade: '12', subject: 'Mathematics', language: 'en', rights: 'LICENSED',
    category: 'EXAM_UNIVERSITY_ENTRANCE', examYear: '2023', examType: 'University Entrance Examination', publisher: 'Test board', ...extra,
  });
  const upload = (url: string, fields: Record<string, string>, content: string, name: string) => {
    const req = ctx.http().post(url).set(admin);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    return req.attach('file', Buffer.from(content), name);
  };
  const paper = `${PAPER.replace('Mathematics Examination', `Mathematics Examination ${run}`)}`;
  const detail = async (id: string) => (await ctx.http().get(`/v1/admin/dataset/resources/${id}`).set(admin).expect(200)).body;
  const post = (path: string, body?: object) => ctx.http().post(`/v1/admin/dataset/${path}`).set(admin).send(body);

  it('takes a paper from upload to a child’s mock examination, and never marks an unverified answer', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().get('/v1/admin/dataset/resources').set(auth(f.parent.token)).expect(401); // a parent is not staff

    const made = (await upload('/v1/admin/dataset/resources', info('Entrance maths'), paper, 'maths-2023.txt').expect(201)).body;
    expect(made).toMatchObject({ status: 'UPLOADED', version: 1 });
    await upload('/v1/admin/dataset/resources', info('Same again'), paper, 'copy.txt').expect(409); // duplicate file
    const shelf = async (query: string) => (await ctx.http().get(`/v1/admin/dataset/resources?search=${run}&${query}`).set(admin).expect(200)).body;
    expect(await shelf('categories=EXAM_UNIVERSITY_ENTRANCE,EXAM_NATIONAL&grade=12')).toMatchObject({ total: 1, shelves: { categories: { EXAM_UNIVERSITY_ENTRANCE: 1 }, grades: { 12: 1 }, pdf: 0 } });
    expect((await shelf('format=pdf')).total).toBe(0);
    expect((await shelf('categories=VIDEO')).total).toBe(0);
    expect((await shelf('folderIds=00000000-0000-4000-8000-000000000000')).total).toBe(0);

    expect((await post(`resources/${made.id}/process`).expect(200)).body).toMatchObject({ status: 'NEEDS_REVIEW', questions: 4 });
    let d = await detail(made.id);
    // answers printed in the file are only suggestions
    expect(d.questions.map((q: { answerStatus: string; answerIndex: number | null }) => [q.answerStatus, q.answerIndex])).toEqual(
      [['UNVERIFIED', 1], ['UNVERIFIED', 0], ['UNVERIFIED', null], ['UNVERIFIED', null]]);
    await post(`resources/${made.id}/publish`).expect(409);
    await post(`resources/${made.id}/decision`, { decision: 'APPROVE' }).expect(409); // questions not reviewed yet

    const key = (await post(`resources/${made.id}/answer-key`, { text: '1. B\n2. A\n9. C', official: true }).expect(200)).body;
    expect(key).toMatchObject({ applied: 2, notInPaper: ['9'], stillUnanswered: ['3', '4'] });
    d = await detail(made.id);
    await post(`resources/${made.id}/questions-review`, { ids: d.questions.map((q: { id: string }) => q.id), status: 'APPROVED' }).expect(200);
    await post(`resources/${made.id}/decision`, { decision: 'APPROVE' }).expect(200);

    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 12 } });
    const papers = async () => (await ctx.http().get('/v1/device/learn/papers').set(f.deviceAuth).expect(200)).body.papers.filter((p: { title: string }) => p.title.includes(run));
    expect(await papers()).toEqual([]); // approved is not published
    expect((await post(`resources/${made.id}/publish`).expect(200)).body).toMatchObject({ passages: 0, questions: 4 });
    expect(await papers()).toMatchObject([{ questions: 4, examYear: 2023, attempts: [] }]);

    const exam = (await ctx.http().post(`/v1/device/learn/papers/${made.id}/start`).set(f.deviceAuth).send({ mode: 'MOCK' }).expect(201)).body;
    expect(exam.questions[0]).toMatchObject({ from: 'University Entrance Examination, 2023, question 1' });
    expect(JSON.stringify(exam.questions)).not.toContain('"answer"');
    const answers = [
      { choice: exam.questions[0].options.indexOf('4') }, { choice: exam.questions[1].options.indexOf('6') }, { text: 'because' }, { choice: 0 },
    ];
    const result = (await ctx.http().post(`/v1/device/learn/exams/${exam.id}/submit`).set(f.deviceAuth).send({ answers }).expect(200)).body;
    expect(result).toMatchObject({ score: 1, outOf: 2 }); // question 1 wrong, 2 right, the two without verified answers not marked
    expect(result.review[3]).toMatchObject({ verified: false, correct: null, answer: 'No verified answer is available for this question' });
    expect((await papers())[0].attempts).toMatchObject([{ mode: 'MOCK', score: 1, outOf: 2 }]);
    const dashboard = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body;
    expect(dashboard.exams[0].paper).toContain('Entrance maths');

    const analysis = (await ctx.http().get('/v1/admin/dataset/analysis?subject=mathematics&grade=12').set(admin).expect(200)).body;
    expect(analysis.total).toBeGreaterThanOrEqual(4);
    expect(analysis.disclaimer).toBeTruthy();

    // a replaced paper does not overwrite the approved one, and the earlier one can be brought back
    await ctx.http().put(`/v1/admin/dataset/resources/${made.id}`).set(admin).send(info('Changed')).expect(409);
    const second = (await upload(`/v1/admin/dataset/resources/${made.id}/versions`, info('Entrance maths'), `${paper}\n3. C`, 'v2.txt').expect(201)).body;
    expect(second.version).toBe(2);
    await post(`resources/${second.id}/process`).expect(200);
    const v2 = await detail(second.id);
    await post(`resources/${second.id}/questions-review`, { ids: v2.questions.map((q: { id: string }) => q.id), status: 'APPROVED' }).expect(200);
    await post(`resources/${second.id}/decision`, { decision: 'APPROVE' }).expect(200);
    await post(`resources/${second.id}/publish`).expect(200);
    expect((await detail(made.id)).status).toBe('ARCHIVED');
    expect((await papers()).map((p: { id: string }) => p.id)).toEqual([second.id]);
    await post(`resources/${made.id}/publish`).expect(200);
    expect((await papers()).map((p: { id: string }) => p.id)).toEqual([made.id]);
    await post(`resources/${made.id}/archive`).expect(200);
    expect(await papers()).toEqual([]);
    const history = (await detail(made.id)).events.map((e: { action: string }) => e.action);
    expect(history).toEqual(expect.arrayContaining(['UPLOADED', 'PROCESSED', 'ANSWER_KEY', 'APPROVED', 'PUBLISHED', 'ARCHIVED']));
  });

  it('puts published teaching material in front of the tutor only while its rights allow', async () => {
    const book = (rights: string) => info(`Cell handout ${rights}`, { category: 'HANDOUT', grade: '8', subject: 'science', topic: 'Cells', rights, examYear: '', examType: '' });
    const ready = async (rights: string) => {
      const r = (await upload('/v1/admin/dataset/resources', book(rights), `The ${rights} ${run} cell has a nucleus.`, `${rights}.txt`).expect(201)).body;
      await post(`resources/${r.id}/process`).expect(200);
      await post(`resources/${r.id}/decision`, { decision: 'APPROVE' }).expect(200);
      return r.id as string;
    };
    await post(`resources/${await ready('PERMISSION_PENDING')}/publish`).expect(409);
    const id = await ready('OWNED');
    expect((await post(`resources/${id}/publish`).expect(200)).body.passages).toBe(1);
    const tree = (await ctx.http().get('/v1/admin/dataset/knowledge').set(admin).expect(200)).body;
    expect(tree.some((n: { materials: string[] }) => n.materials.includes(`Cell handout OWNED ${run}`))).toBe(true);
    await post(`resources/${id}/archive`).expect(200);
    expect(await ctx.prisma.learningPassage.count({ where: { resourceId: id } })).toBe(0);
  });

  it('tests the tutor’s answers and lets a person overrule the check', async () => {
    const known = `What is 2 + 3? ${run}`;
    const unknown = `What is unknowable here? ${run}`;
    await post('tests', { grade: 12, subject: 'mathematics', language: 'en', question: known, expected: '5' }).expect(201);
    await post('tests', { grade: 12, subject: 'mathematics', language: 'en', question: unknown, expected: '9' }).expect(201);
    const started = (await post('test-runs', { label: run }).expect(201)).body;
    const full = (await ctx.http().get(`/v1/admin/dataset/test-runs/${started.id}`).set(admin).expect(200)).body;
    const at = (question: string) => full.results.findIndex((r: { question: string }) => r.question === question);
    expect(full.results[at(known)]).toMatchObject({ correct: true });
    expect(full.results[at(unknown)]).toMatchObject({ answer: null, correct: null });
    const after = (await post(`test-runs/${started.id}/verdict`, { index: at(known), verdict: 'INCORRECT', note: 'no working shown' }).expect(200)).body;
    expect(after.summary.flagged).toBe(1);
  });
});
