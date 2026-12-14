import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import {
  DatabaseModule,
  MongoDatabaseModule,
  RedisModule,
} from '@libs/database';
import { CalculatorModule } from '@libs/common';
import { GAccountModule, GLedgerModule, GLienModule } from '@libs/modules';
import {
  BackgroundProcessModule,
  BULLMQ_DEFAULT_QUEUE,
  BULLMQ_EMAIL_QUEUE,
  BULLMQ_LIEN_QUEUE,
  BULLMQ_LOAN_QUEUE,
} from '@libs/background-process';
import { EmailModule } from '@libs/email';
import { IdempotencyModule } from '@libs/idempotency';

import { WConfigModule } from './config/config.module';
import {
  DefaultProcessor,
  EmailProcessor,
  LienProcessor,
  LoanProcessor,
} from './processors';
import { WorkerServiceController } from './worker-service.controller';
import { WorkerService } from './worker-service.service';

@Module({
  imports: [
    WConfigModule,
    DatabaseModule,
    MongoDatabaseModule,
    RedisModule,
    CalculatorModule,
    BackgroundProcessModule,
    IdempotencyModule,
    EmailModule,
    GLedgerModule,
    GAccountModule,
    GLienModule,
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const redisUrl = configService.getOrThrow<string>('REDIS_URL');
        const url = new URL(redisUrl);

        return {
          connection: {
            host: url.hostname,
            port: Number(url.port) || 6379,
            username: url.username || undefined,
            password: url.password || undefined,
          },
        };
      },
    }),
    BullModule.registerQueueAsync({ name: BULLMQ_DEFAULT_QUEUE }),

    BullModule.registerQueue(
      { name: BULLMQ_EMAIL_QUEUE },
      { name: BULLMQ_LIEN_QUEUE },
      { name: BULLMQ_LOAN_QUEUE },
    ),
  ],
  controllers: [WorkerServiceController],
  providers: [
    WorkerService,

    BackgroundProcessModule,
    // processors...
    DefaultProcessor,
    EmailProcessor,
    LienProcessor,
    LoanProcessor,
  ],
})
export class WorkerServiceModule {}
