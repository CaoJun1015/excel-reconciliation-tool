import { z } from 'zod';

/**
 * 对账配置子对象Schema
 *
 * 嵌套在 CreateTaskDto.config 中，包含主键、金额阈值、日期容差等参数。
 */
const ReconciliationConfigSchema = z.object({
  primaryKey: z.string().min(1, '主键不能为空'),
  amountThreshold: z.number().min(0).max(1).default(0),
  timeToleranceDays: z.number().int().min(0).max(30).default(0),
  dedup: z.boolean().default(false),
});

/**
 * POST /api/reconciliation/tasks 请求体Schema
 *
 * 与 configure 端点功能相同，但 config 为嵌套对象而非平铺字段。
 */
export const CreateTaskSchema = z.object({
  fileIdA: z.string().uuid('fileIdA格式无效'),
  fileIdB: z.string().uuid('fileIdB格式无效'),
  config: ReconciliationConfigSchema,
});

export type CreateTaskDto = z.infer<typeof CreateTaskSchema>;
