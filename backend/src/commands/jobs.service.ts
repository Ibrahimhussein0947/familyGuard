import { Injectable, Logger } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import { RetentionService } from '../retention/retention.service';
import { SafetyService } from '../safety/safety.service';
import { CommandsService } from './commands.service';

/**
 * In-process scheduler (single instance). When the backend runs on several instances this moves to
 * BullMQ on Redis so each job runs once; the service methods it calls do not change.
 */
@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');
  constructor(private readonly commands: CommandsService, private readonly retention: RetentionService, private readonly safety: SafetyService) {}

  private disabled() { return process.env.FG_DISABLE_JOBS === '1'; }

  @Interval(30_000)
  async sweep() {
    if (this.disabled()) return;
    await this.commands.sweep().catch((e) => this.log.error(`sweep failed: ${e.message}`));
    await this.safety.sweep().catch((e) => this.log.error(`safety sweep failed: ${e.message}`));
  }

  @Cron('0 3 * * *')
  async retentionRun() {
    if (this.disabled()) return;
    await this.retention.run().catch((e) => this.log.error(`retention failed: ${e.message}`));
  }
}
