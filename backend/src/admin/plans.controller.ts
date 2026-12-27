import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

@Controller()
export class PlansController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('health') health() { return { status: 'ok' }; }

  @Get('plans')
  plans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { active: true, code: { not: 'LEARN' } }, orderBy: { priceCents: 'asc' },
      select: { code: true, name: true, priceCents: true, currency: true, maxChildren: true, features: true },
    });
  }
}
