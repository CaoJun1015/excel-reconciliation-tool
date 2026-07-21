import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ReconciliationProcessor } from './reconciliation.processor';
import { QueueService } from './queue.service';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';

/**
 * BullMQ 队列模块
 *
 * 配置 Redis 连接和对账任务队列。
 * 使用环境变量 REDIS_HOST / REDIS_PORT 控制连接参数，
 * 默认连接 localhost:6379。
 */
@Module({
  imports: [
    forwardRef(() => ReconciliationModule),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
      },
    }),
    BullModule.registerQueue({
      name: 'reconciliation',
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
      },
    }),
  ],
  providers: [ReconciliationProcessor, QueueService],
  exports: [QueueService],
})
export class QueueModule {}
