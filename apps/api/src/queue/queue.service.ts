import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

/** 任务状态类型 */
export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed';

/** 任务状态接口 */
export interface TaskState {
  taskId: string;
  status: TaskStatus;
  progress: number;
  error: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

/** 最大并发任务数 */
const MAX_CONCURRENT_TASKS = 10;

/**
 * 队列服务
 *
 * 管理对账任务的提交和状态查询。
 * 使用内存 Map 存储任务状态（生产环境应使用 Redis 或数据库）。
 */
@Injectable()
export class QueueService {
  private readonly logger = new Logger(QueueService.name);

  /** 内存任务状态存储 */
  private readonly taskStates = new Map<string, TaskState>();

  /** 正在执行的任务数 */
  private runningTaskCount = 0;

  /** 排队等待的任务 */
  private readonly pendingQueue: string[] = [];

  constructor(
    @InjectQueue('reconciliation') private readonly reconciliationQueue: Queue,
  ) {}

  /**
   * 提交对账任务到队列
   *
   * @param taskId 任务ID
   * @returns 任务提交结果
   */
  async submitTask(taskId: string): Promise<{
    taskId: string;
    status: TaskStatus;
    message: string;
    createdAt: string;
  }> {
    // 检查任务状态
    const existingState = this.taskStates.get(taskId);

    if (existingState) {
      if (existingState.status === 'completed') {
        throw new Error('任务已完成');
      }
      if (existingState.status === 'processing') {
        throw new Error('任务正在处理中');
      }
    }

    // 初始化任务状态
    const taskState: TaskState = {
      taskId,
      status: 'pending',
      progress: 0,
      error: null,
      createdAt: new Date(),
      completedAt: null,
    };

    this.taskStates.set(taskId, taskState);

    // 检查并发控制
    if (this.runningTaskCount >= MAX_CONCURRENT_TASKS) {
      this.pendingQueue.push(taskId);
      this.logger.log(`任务排队等待: taskId=${taskId}, 队列长度=${this.pendingQueue.length}`);
    } else {
      // 提交到 BullMQ 队列
      await this.reconciliationQueue.add('execute', { taskId });
      this.runningTaskCount++;
      this.logger.log(`任务已提交: taskId=${taskId}, 当前并发=${this.runningTaskCount}`);
    }

    return {
      taskId,
      status: 'pending',
      message: '任务已提交，正在处理中',
      createdAt: taskState.createdAt.toISOString(),
    };
  }

  /**
   * 获取任务状态
   *
   * @param taskId 任务ID
   * @returns 任务状态信息
   */
  async getTaskStatus(taskId: string): Promise<{
    taskId: string;
    status: TaskStatus;
    progress: number;
    error: string | null;
    createdAt: string;
    completedAt: string | null;
  }> {
    const taskState = this.taskStates.get(taskId);

    if (!taskState) {
      throw new Error('任务不存在');
    }

    return {
      taskId: taskState.taskId,
      status: taskState.status,
      progress: taskState.progress,
      error: taskState.error,
      createdAt: taskState.createdAt.toISOString(),
      completedAt: taskState.completedAt?.toISOString() || null,
    };
  }

  /**
   * 更新任务状态
   *
   * @param taskId 任务ID
   * @param updates 状态更新
   */
  async updateTaskState(
    taskId: string,
    updates: Partial<Pick<TaskState, 'status' | 'progress' | 'error' | 'completedAt'>>,
  ): Promise<void> {
    const taskState = this.taskStates.get(taskId);

    if (!taskState) {
      this.logger.warn(`尝试更新不存在的任务状态: taskId=${taskId}`);
      return;
    }

    if (updates.status !== undefined) taskState.status = updates.status;
    if (updates.progress !== undefined) taskState.progress = updates.progress;
    if (updates.error !== undefined) taskState.error = updates.error;
    if (updates.completedAt !== undefined) taskState.completedAt = updates.completedAt;

    this.taskStates.set(taskId, taskState);

    // 任务完成或失败时，处理排队任务
    if (updates.status === 'completed' || updates.status === 'failed') {
      this.runningTaskCount = Math.max(0, this.runningTaskCount - 1);
      this.processNextPendingTask();
    }
  }

  /**
   * 处理下一个排队任务
   */
  private async processNextPendingTask(): Promise<void> {
    if (this.pendingQueue.length === 0 || this.runningTaskCount >= MAX_CONCURRENT_TASKS) {
      return;
    }

    const nextTaskId = this.pendingQueue.shift();
    if (!nextTaskId) {
      return;
    }

    try {
      await this.reconciliationQueue.add('execute', { taskId: nextTaskId });
      this.runningTaskCount++;
      this.logger.log(`排队任务已提交: taskId=${nextTaskId}, 当前并发=${this.runningTaskCount}`);
    } catch (error) {
      this.logger.error(`排队任务提交失败: taskId=${nextTaskId}`, error);
    }
  }

  /**
   * 获取并发任务数
   */
  getRunningTaskCount(): number {
    return this.runningTaskCount;
  }

  /**
   * 获取排队任务数
   */
  getPendingQueueLength(): number {
    return this.pendingQueue.length;
  }

  /**
   * 清理任务状态（用于测试）
   */
  clearTaskStates(): void {
    this.taskStates.clear();
    this.runningTaskCount = 0;
    this.pendingQueue.length = 0;
  }
}
