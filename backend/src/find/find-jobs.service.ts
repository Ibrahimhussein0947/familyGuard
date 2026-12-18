import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { FindPhoneService } from './find.service';

@Injectable()
export class FindJobsService {
  private readonly log = new Logger('FindJobs');
  constructor(private readonly find: FindPhoneService) {}

  @Interval(60_000)
  async expire() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.find.expireLostModes().catch((e) => this.log.error(`lost-mode expiry failed: ${e.message}`));
  }
}
