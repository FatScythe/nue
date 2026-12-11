import { OnWorkerEvent, Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';

import { Job } from 'bullmq';
import { and, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import moment from 'moment';

import { DATABASE_CONNECTION, Liens, LienStatus } from '@libs/database';
import * as schema from '@libs/database/drizzle/schemas';
import { LIEN_EXPIRATION_SWEEP_HOURS } from '@libs/common';
import { GLienService } from '@libs/modules';
// libs...
import {
  BackgroundProcess,
  BULLMQ_DEFAULT_QUEUE_SETTING,
  BULLMQ_LIEN_QUEUE,
  LienWorkerEnum,
  ProcessLienExpirationDto,
} from '@libs/background-process';

import { BaseWorkerHost } from '../abstracts/base.abstract';

@Processor(BULLMQ_LIEN_QUEUE, {
  concurrency: 20,
  ...BULLMQ_DEFAULT_QUEUE_SETTING,
})
export class LienProcessor extends BaseWorkerHost {
  protected readonly logger = new Logger(LienProcessor.name);

  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly backgroundProcess: BackgroundProcess,
    private readonly gLienService: GLienService,
  ) {
    super();
  }

  async process(job: Job): Promise<void | string> {
    switch (job.name) {
      case LienWorkerEnum.HandleLienExpiration: {
        return this.handleLienExpiration(job);
      }

      case LienWorkerEnum.ProcessLienExpiration: {
        return this.processLienExpiration(job);
      }

      default: {
        this.logger.warn(`[LIEN_PROCESSOR]: Unknown job name: ${job.name}`);
        return '[LIEN_PROCESSOR]: Unknown job';
      }
    }
  }

  /**
   * Cron sweep job: finds active liens expiring within the lookahead window
   * and dispatches them to BullMQ in chunks with exact delay timing.
   */
  async handleLienExpiration(job: Job): Promise<string> {
    this.logger.log(
      `[LIEN_PROCESSOR]: Starting cron sweep for liens expiring within ${LIEN_EXPIRATION_SWEEP_HOURS} hours (Job ID: ${job.id})...`,
    );

    const now = new Date();
    const lookaheadTime = moment(now)
      .add(LIEN_EXPIRATION_SWEEP_HOURS, 'hours')
      .toDate();
    const CHUNK_SIZE = 100;

    const targetLiens = await this.db
      .select({
        id: Liens.id,
        accountId: Liens.accountId,
        tenantId: Liens.tenantId,
        expiresAt: Liens.expiresAt,
      })
      .from(Liens)
      .where(
        and(
          eq(Liens.status, LienStatus.Active),
          isNull(Liens.deletedAt),
          isNotNull(Liens.expiresAt),
          lte(Liens.expiresAt, lookaheadTime),
        ),
      );

    if (targetLiens.length === 0) {
      this.logger.log(
        '[LIEN_PROCESSOR]: Cron sweep completed — no active liens due within window.',
      );
      return '[LIEN_PROCESSOR]: No liens to queue';
    }

    this.logger.log(
      `[LIEN_PROCESSOR]: Found ${targetLiens.length} liens due for expiration. Queueing in chunks of ${CHUNK_SIZE}...`,
    );

    let queuedCount = 0;

    for (let i = 0; i < targetLiens.length; i += CHUNK_SIZE) {
      const chunk = targetLiens.slice(i, i + CHUNK_SIZE);

      await Promise.all(
        chunk.map((lien) => {
          const expiresAtMoment = moment(lien.expiresAt);
          const delayMs = Math.max(0, expiresAtMoment.diff(moment(now)));

          return this.backgroundProcess.dispatchLien(
            LienWorkerEnum.ProcessLienExpiration,
            {
              lienId: lien.id,
              tenantId: lien.tenantId,
              accountId: lien.accountId,
            },
            {
              jobId: `process-lien-expiration-${lien.id}`,
              delay: delayMs,
              removeOnComplete: true,
              removeOnFail: true,
            },
          );
        }),
      );

      queuedCount += chunk.length;
    }

    const resultMsg = `[LIEN_PROCESSOR]: Cron sweep completed. Queued ${queuedCount} jobs into Queue.`;
    this.logger.log(resultMsg);

    return resultMsg;
  }

  async processLienExpiration(job: Job<any>) {
    const { accountId, lienId, tenantId } =
      await this.validateJobData<ProcessLienExpirationDto>(
        ProcessLienExpirationDto,
        job.data,
      );

    await this.gLienService.releaseLien(
      {
        lienId,
        tenantId,
        userId: 'SYSTEM',
      },
      this.db,
    );

    return `[LIEN_PROCESSOR]: Lien: ${lienId} expired and available balance restored successfully for account: ${accountId}`;
  }

  @OnWorkerEvent('completed')
  async onCompleted(job: Job) {
    this.logger.log(`[LIEN_PROCESSOR]: Job ${job.id} has completed!`);
  }
}
