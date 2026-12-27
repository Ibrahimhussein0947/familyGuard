import { Embedder } from '../src/ai/embedder';
import { likeness, MeaningSearch } from '../src/learn/meaning';
import { PrismaService } from '../src/common/prisma.service';
import { createCtx, Ctx, destroyCtx } from './helpers';

describe('finding a lesson by what it means', () => {
  let ctx: Ctx;
  const run = `Meaning ${Date.now()}`;
  // stands in for the model: one direction for plants, another for everything else
  let read = 0;
  const fake: Embedder = {
    model: 'fake',
    embed: async (texts, kind) => {
      if (kind === 'document') read += texts.length;
      return texts.map((t) => (/photosynthesis|food in leaves/i.test(t) ? [1, 0] : [0, 1]));
    },
  };
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await ctx.prisma.learningPassage.deleteMany({ where: { source: run } }); await destroyCtx(ctx); });

  const add = (topic: string, text: string, hash: string) => ctx.prisma.learningPassage.create({
    data: { country: 'Ethiopia', curriculum: 'c', grade: 11, subject: 'science', topic, source: run, text, textHash: `${run}${hash}`.slice(-64).padStart(64, '0'), status: 'APPROVED', createdBy: '00000000-0000-0000-0000-000000000000' },
  });

  it('finds other words for the same thing, reads each passage once and reads a changed one again', async () => {
    const plants = await add('Plants', 'Photosynthesis happens in chloroplasts.', 'a');
    await add('Rocks', 'Granite is an igneous rock.', 'b');
    const search = new MeaningSearch(ctx.app.get(PrismaService), fake);
    const found = async () => (await search.find(11, 'science', 'how is food in leaves made')).filter((p) => p.source === run).map((p) => p.topic);

    expect(await found()).toEqual(['Plants']);
    const after = read;
    expect(await found()).toEqual(['Plants']);
    expect(read).toBe(after);

    await ctx.prisma.learningPassage.update({ where: { id: plants.id }, data: { text: 'Volcanoes.', textHash: `${run}c`.slice(-64).padStart(64, '0') } });
    expect(await found()).toEqual([]);
    expect(read).toBe(after + 1);
  });

  it('is simply off without a model', async () => {
    expect(await new MeaningSearch(ctx.app.get(PrismaService), null).find(11, 'science', 'anything')).toEqual([]);
    expect(likeness([1, 0], [1, 0])).toBe(1);
  });
});
