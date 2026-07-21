import { z } from 'zod';

export const ConfigureReconciliationSchema = z.object({
  fileIdA: z.string().uuid('fileIdA格式无效'),
  fileIdB: z.string().uuid('fileIdB格式无效'),
  primaryKey: z.string().min(1, '主键不能为空'),
  amountThreshold: z.number().min(0).max(1).default(0),
  timeToleranceDays: z.number().int().min(0).max(30).default(0),
  dedup: z.boolean().default(false),
});

export type ConfigureReconciliationDto = z.infer<typeof ConfigureReconciliationSchema>;
