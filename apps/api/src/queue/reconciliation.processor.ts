import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ReconciliationService } from '../reconciliation/reconciliation.service';

/** 对账任务数据接口 */
interface ReconciliationJobData {
  taskId: string;
}

/** 对账任务结果接口 */
interface ReconciliationJobResult {
  taskId: string;
  status: 'completed' | 'failed';
  stats?: Record<string, unknown>;
  error?: string;
}

/**
 * 对账任务处理器
 *
 * 作为 BullMQ Worker 监听 'reconciliation' 队列。
 * 最大并发数由 Redis 队列的 concurrency 配置控制。
 */
@Processor('reconciliation')
export class ReconciliationProcessor extends WorkerHost {
  private readonly logger = new Logger(ReconciliationProcessor.name);

  constructor(private readonly reconciliationService: ReconciliationService) {
    super();
  }

  /**
   * 处理对账任务
   *
   * @param job BullMQ 任务实例
   * @returns 处理结果
   */
  async process(job: Job<ReconciliationJobData>): Promise<ReconciliationJobResult> {
    const { taskId } = job.data;

    this.logger.log(`开始处理对账任务: taskId=${taskId}`);

    try {
      // 更新进度：开始处理
      await job.updateProgress(10);

      // 调用真实的对账执行逻辑
      const result = await this.reconciliationService.executeReconciliation(taskId);

      // 更新进度：处理完成
      await job.updateProgress(100);

      this.logger.log(`对账任务完成: taskId=${taskId}`);

      return {
        taskId,
        status: 'completed',
        stats: result.stats,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '未知错误';
      this.logger.error(`对账任务失败: taskId=${taskId}, error=${errorMessage}`);

      return {
        taskId,
        status: 'failed',
        error: errorMessage,
      };
    }
  }
}
