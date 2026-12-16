import { PrismaClient } from '@prisma/client';
import { seedSampleCurriculum } from '../src/learning/sample-curriculum';

const prisma = new PrismaClient();
seedSampleCurriculum(prisma)
  .then((id) => console.log('sample curriculum ready, subject id', id))
  .finally(() => prisma.$disconnect());
