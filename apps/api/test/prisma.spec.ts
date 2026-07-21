/**
 * Prisma 数据库模块测试
 * 
 * 测试范围：
 * 1. Schema 验证 - 确保数据模型定义正确
 * 2. CRUD 操作 - 验证增删改查功能完整
 * 3. 边界条件 - 测试异常输入和边界情况
 * 4. 种子数据 - 验证测试数据插入和查询
 * 
 * 设计原则：
 * - 每个测试用例独立，不依赖执行顺序
 * - 测试前清理数据，确保环境干净
 * - 使用真实 SQLite 数据库，不 mock
 */

import { PrismaClient } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

// 使用测试数据库连接
const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'file:./test.db',
    },
  },
});

// 测试用的 UUID
const TEST_TASK_ID = uuidv4();
const TEST_FILE_ID = uuidv4();

// 测试用的配置对象
const TEST_CONFIG = {
  amountThreshold: 0.01,
  timeTolerance: 300,
  dedup: true,
};

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

// 每个测试前清理相关表
beforeEach(async () => {
  await prisma.taskResult.deleteMany();
  await prisma.reconciliationTask.deleteMany();
  await prisma.fileRecord.deleteMany();
});

describe('Prisma Schema 验证', () => {
  /**
   * 场景：验证 ReconciliationTask 表结构
   * 目的：确保所有字段定义正确，类型匹配
   */
  describe('ReconciliationTask 表结构', () => {
    // 场景：创建带所有必填字段的任务
    it('应该成功创建包含所有必填字段的任务', async () => {
      // Given: 准备完整的任务数据
      const taskData = {
        id: TEST_TASK_ID,
        fileAPath: '/uploads/file-a.xlsx',
        fileBPath: '/uploads/file-b.xlsx',
        primaryKey: 'transactionId',
        config: JSON.stringify(TEST_CONFIG),
      };

      // When: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: taskData,
      });

      // Then: 验证所有字段
      expect(task.id).toBe(TEST_TASK_ID);
      expect(task.status).toBe('pending'); // 默认状态
      expect(task.fileAPath).toBe(taskData.fileAPath);
      expect(task.fileBPath).toBe(taskData.fileBPath);
      expect(task.primaryKey).toBe(taskData.primaryKey);
      expect(task.config).toBe(taskData.config);
      expect(task.createdAt).toBeInstanceOf(Date);
      expect(task.updatedAt).toBeInstanceOf(Date);
    });

    // 场景：验证默认值
    it('应该为 status 字段设置默认值 pending', async () => {
      // Given: 不提供 status 字段
      const taskData = {
        fileAPath: '/uploads/file-a.xlsx',
        fileBPath: '/uploads/file-b.xlsx',
        primaryKey: 'id',
      };

      // When: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: taskData,
      });

      // Then: status 应该是 pending
      expect(task.status).toBe('pending');
    });

    // 场景：验证默认 config 值
    it('应该为 config 字段设置默认空 JSON', async () => {
      // Given: 不提供 config 字段
      const taskData = {
        fileAPath: '/uploads/file-a.xlsx',
        fileBPath: '/uploads/file-b.xlsx',
        primaryKey: 'id',
      };

      // When: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: taskData,
      });

      // Then: config 应该是空对象 JSON
      expect(task.config).toBe('{}');
    });

    // 场景：验证 createdAt 和 updatedAt 自动生成
    it('应该自动生成 createdAt 和 updatedAt 时间戳', async () => {
      // Given: 创建任务
      const beforeCreate = new Date();
      
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      const afterCreate = new Date();

      // Then: 时间应该在合理范围内
      expect(task.createdAt).toBeInstanceOf(Date);
      expect(task.updatedAt).toBeInstanceOf(Date);
      expect(task.createdAt.getTime()).toBeGreaterThanOrEqual(beforeCreate.getTime());
      expect(task.createdAt.getTime()).toBeLessThanOrEqual(afterCreate.getTime());
    });
  });

  /**
   * 场景：验证 TaskResult 表结构和外键关联
   * 目的：确保结果表正确关联任务表
   */
  describe('TaskResult 表结构', () => {
    // 场景：创建匹配成功的对账结果
    it('应该成功创建匹配类型的对账结果', async () => {
      // Given: 先创建一个任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      const resultData = {
        taskId: task.id,
        type: 'matched',
        dataA: JSON.stringify({ id: '001', amount: 100 }),
        dataB: JSON.stringify({ id: '001', amount: 100 }),
        difference: JSON.stringify({ amountDiff: 0 }),
      };

      // When: 创建结果
      const result = await prisma.taskResult.create({
        data: resultData,
      });

      // Then: 验证所有字段
      expect(result.id).toBeDefined();
      expect(result.taskId).toBe(task.id);
      expect(result.type).toBe('matched');
      expect(JSON.parse(result.dataA)).toEqual({ id: '001', amount: 100 });
      expect(JSON.parse(result.dataB!)).toEqual({ id: '001', amount: 100 });
      expect(JSON.parse(result.difference!)).toEqual({ amountDiff: 0 });
    });

    // 场景：创建单边对账结果（dataB 为 null）
    it('应该允许 dataB 为 null（单边记录）', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // When: 创建单边 A 的结果
      const result = await prisma.taskResult.create({
        data: {
          taskId: task.id,
          type: 'single_side_a',
          dataA: JSON.stringify({ id: '002', amount: 200 }),
          // dataB 和 difference 为 null
        },
      });

      // Then: dataB 和 difference 应该是 null
      expect(result.dataB).toBeNull();
      expect(result.difference).toBeNull();
    });

    // 场景：验证任务与结果的关联关系
    it('应该能通过任务 ID 查询关联的所有结果', async () => {
      // Given: 创建任务和多个结果
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      await prisma.taskResult.createMany({
        data: [
          { taskId: task.id, type: 'matched', dataA: '{"id":"1"}' },
          { taskId: task.id, type: 'matched', dataA: '{"id":"2"}' },
          { taskId: task.id, type: 'single_side_a', dataA: '{"id":"3"}' },
        ],
      });

      // When: 查询任务及其结果
      const taskWithResults = await prisma.reconciliationTask.findUnique({
        where: { id: task.id },
        include: { results: true },
      });

      // Then: 应该返回 3 条结果
      expect(taskWithResults).toBeDefined();
      expect(taskWithResults!.results).toHaveLength(3);
      expect(taskWithResults!.results.map(r => r.type)).toContain('matched');
      expect(taskWithResults!.results.map(r => r.type)).toContain('single_side_a');
    });

    // 场景：验证外键约束 - 无效的 taskId
    it('应该拒绝无效的 taskId 外键', async () => {
      // Given: 使用不存在的 taskId
      const invalidTaskId = uuidv4();

      // When & Then: 应该抛出外键约束错误
      await expect(
        prisma.taskResult.create({
          data: {
            taskId: invalidTaskId,
            type: 'matched',
            dataA: '{}',
          },
        })
      ).rejects.toThrow();
    });

    // 场景：验证级联删除
    it('删除任务时应该级联删除所有关联结果', async () => {
      // Given: 创建任务和结果
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      await prisma.taskResult.createMany({
        data: [
          { taskId: task.id, type: 'matched', dataA: '{}' },
          { taskId: task.id, type: 'matched', dataA: '{}' },
        ],
      });

      // When: 删除任务
      await prisma.reconciliationTask.delete({
        where: { id: task.id },
      });

      // Then: 结果应该也被删除
      const results = await prisma.taskResult.findMany({
        where: { taskId: task.id },
      });
      expect(results).toHaveLength(0);
    });
  });

  /**
   * 场景：验证 FileRecord 表结构
   * 目的：确保文件记录表定义正确
   */
  describe('FileRecord 表结构', () => {
    // 场景：创建文件记录
    it('应该成功创建文件记录', async () => {
      // Given: 准备文件记录数据
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24小时后

      const fileData = {
        id: TEST_FILE_ID,
        originalName: '对账数据2024.xlsx',
        storedPath: '/uploads/abc123.xlsx',
        size: 1024 * 100, // 100KB
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        expiresAt,
      };

      // When: 创建文件记录
      const fileRecord = await prisma.fileRecord.create({
        data: fileData,
      });

      // Then: 验证所有字段
      expect(fileRecord.id).toBe(TEST_FILE_ID);
      expect(fileRecord.originalName).toBe(fileData.originalName);
      expect(fileRecord.storedPath).toBe(fileData.storedPath);
      expect(fileRecord.size).toBe(fileData.size);
      expect(fileRecord.mimeType).toBe(fileData.mimeType);
      expect(fileRecord.createdAt).toBeInstanceOf(Date);
      expect(fileRecord.expiresAt).toBeInstanceOf(Date);
    });

    // 场景：查询过期文件
    it('应该能查询已过期的文件记录', async () => {
      // Given: 创建一个已过期的文件记录
      const pastDate = new Date(Date.now() - 1000); // 1秒前
      
      await prisma.fileRecord.create({
        data: {
          originalName: 'old-file.xlsx',
          storedPath: '/uploads/old.xlsx',
          size: 1024,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          expiresAt: pastDate,
        },
      });

      // When: 查询过期文件
      const expiredFiles = await prisma.fileRecord.findMany({
        where: {
          expiresAt: {
            lt: new Date(), // 小于当前时间
          },
        },
      });

      // Then: 应该找到过期文件
      expect(expiredFiles.length).toBeGreaterThan(0);
      expect(expiredFiles[0].expiresAt.getTime()).toBeLessThan(Date.now());
    });
  });
});

describe('CRUD 操作测试', () => {
  /**
   * 场景：任务表 CRUD 操作
   * 目的：验证增删改查功能完整性
   */
  describe('ReconciliationTask CRUD', () => {
    // 场景：按 ID 查询任务
    it('应该能按 ID 查询单个任务', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // When: 按 ID 查询
      const found = await prisma.reconciliationTask.findUnique({
        where: { id: task.id },
      });

      // Then: 应该找到任务
      expect(found).toBeDefined();
      expect(found!.id).toBe(task.id);
    });

    // 场景：按状态查询任务
    it('应该能按状态查询任务列表', async () => {
      // Given: 创建不同状态的任务
      await prisma.reconciliationTask.createMany({
        data: [
          { fileAPath: '/a1.xlsx', fileBPath: '/b1.xlsx', primaryKey: 'id', status: 'pending' },
          { fileAPath: '/a2.xlsx', fileBPath: '/b2.xlsx', primaryKey: 'id', status: 'processing' },
          { fileAPath: '/a3.xlsx', fileBPath: '/b3.xlsx', primaryKey: 'id', status: 'completed' },
          { fileAPath: '/a4.xlsx', fileBPath: '/b4.xlsx', primaryKey: 'id', status: 'pending' },
        ],
      });

      // When: 查询 pending 状态的任务
      const pendingTasks = await prisma.reconciliationTask.findMany({
        where: { status: 'pending' },
      });

      // Then: 应该找到 2 个 pending 任务
      expect(pendingTasks).toHaveLength(2);
      expect(pendingTasks.every(t => t.status === 'pending')).toBe(true);
    });

    // 场景：更新任务状态
    it('应该能更新任务状态', async () => {
      // Given: 创建 pending 状态的任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // When: 更新为 processing
      const updated = await prisma.reconciliationTask.update({
        where: { id: task.id },
        data: { status: 'processing' },
      });

      // Then: 状态应该更新
      expect(updated.status).toBe('processing');
      expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(task.updatedAt.getTime());
    });

    // 场景：删除任务
    it('应该能删除任务', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // When: 删除任务
      await prisma.reconciliationTask.delete({
        where: { id: task.id },
      });

      // Then: 任务应该不存在
      const found = await prisma.reconciliationTask.findUnique({
        where: { id: task.id },
      });
      expect(found).toBeNull();
    });

    // 场景：查询不存在的任务
    it('查询不存在的任务应该返回 null', async () => {
      // Given: 一个不存在的 ID
      const nonExistentId = uuidv4();

      // When: 查询
      const result = await prisma.reconciliationTask.findUnique({
        where: { id: nonExistentId },
      });

      // Then: 应该返回 null
      expect(result).toBeNull();
    });

    // 场景：更新 config JSON
    it('应该能更新任务的 config JSON', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
          config: '{}',
        },
      });

      const newConfig = {
        amountThreshold: 0.05,
        timeTolerance: 600,
        dedup: false,
      };

      // When: 更新 config
      const updated = await prisma.reconciliationTask.update({
        where: { id: task.id },
        data: { config: JSON.stringify(newConfig) },
      });

      // Then: config 应该更新
      expect(JSON.parse(updated.config)).toEqual(newConfig);
    });
  });

  /**
   * 场景：结果表查询操作
   * 目的：验证结果表的查询功能
   */
  describe('TaskResult 查询', () => {
    let taskId: string;

    beforeEach(async () => {
      // 创建测试任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });
      taskId = task.id;

      // 创建测试结果
      await prisma.taskResult.createMany({
        data: [
          { taskId, type: 'matched', dataA: '{"id":"1","amount":100}' },
          { taskId, type: 'matched', dataA: '{"id":"2","amount":200}' },
          { taskId, type: 'single_side_a', dataA: '{"id":"3","amount":300}' },
          { taskId, type: 'amount_mismatch', dataA: '{"id":"4","amount":400}', dataB: '{"id":"4","amount":500}' },
        ],
      });
    });

    // 场景：按类型查询结果
    it('应该能按类型查询结果', async () => {
      // When: 查询 matched 类型的结果
      const matchedResults = await prisma.taskResult.findMany({
        where: { type: 'matched' },
      });

      // Then: 应该找到 2 条
      expect(matchedResults).toHaveLength(2);
    });

    // 场景：统计各类型结果数量
    it('应该能统计各类型结果数量', async () => {
      // When: 使用 groupBy 统计
      const stats = await prisma.taskResult.groupBy({
        by: ['type'],
        where: { taskId },
        _count: true,
      });

      // Then: 验证统计结果
      const matchedCount = stats.find(s => s.type === 'matched');
      const singleSideCount = stats.find(s => s.type === 'single_side_a');
      const mismatchCount = stats.find(s => s.type === 'amount_mismatch');

      expect(matchedCount?._count).toBe(2);
      expect(singleSideCount?._count).toBe(1);
      expect(mismatchCount?._count).toBe(1);
    });
  });
});

describe('边界条件测试', () => {
  /**
   * 场景：空 JSON 和特殊值处理
   * 目的：验证系统对边界输入的处理
   */
  describe('config JSON 边界条件', () => {
    // 场景：空对象 JSON
    it('应该接受空对象 JSON 作为 config', async () => {
      // Given: 空对象 JSON
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
          config: '{}',
        },
      });

      // Then: 应该成功创建
      expect(task.config).toBe('{}');
    });

    // 场景：复杂嵌套 JSON
    it('应该接受复杂嵌套 JSON 作为 config', async () => {
      // Given: 复杂配置
      const complexConfig = {
        amountThreshold: 0.01,
        timeTolerance: 300,
        dedup: true,
        advanced: {
          matchStrategy: 'fuzzy',
          ignoreCase: true,
          customRules: ['rule1', 'rule2'],
        },
      };

      // When: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
          config: JSON.stringify(complexConfig),
        },
      });

      // Then: 应该正确存储和解析
      expect(JSON.parse(task.config)).toEqual(complexConfig);
    });

    // 场景：包含特殊字符的 JSON
    it('应该接受包含特殊字符的 JSON', async () => {
      // Given: 包含特殊字符
      const configWithSpecialChars = {
        note: '包含中文、emoji 🎉 和特殊字符 <>&"\'',
        path: 'C:\\Users\\test\\file.xlsx',
      };

      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
          config: JSON.stringify(configWithSpecialChars),
        },
      });

      // Then: 应该正确存储
      expect(JSON.parse(task.config)).toEqual(configWithSpecialChars);
    });
  });

  /**
   * 场景：字符串长度边界
   * 目的：验证字段长度限制
   */
  describe('字符串长度边界', () => {
    // 场景：超长文件路径
    it('应该接受较长的文件路径', async () => {
      // Given: 长路径（但不超过 SQLite 限制）
      const longPath = '/uploads/' + 'a'.repeat(500) + '.xlsx';

      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: longPath,
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // Then: 应该正确存储
      expect(task.fileAPath).toBe(longPath);
    });

    // 场景：超长原始文件名
    it('应该接受较长的原始文件名', async () => {
      // Given: 长文件名
      const longName = '对账数据报告2024年第一季度详细报表版本v2.1最终版.xlsx';

      const fileRecord = await prisma.fileRecord.create({
        data: {
          originalName: longName,
          storedPath: '/uploads/test.xlsx',
          size: 1024,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Then: 应该正确存储
      expect(fileRecord.originalName).toBe(longName);
    });
  });

  /**
   * 场景：null 值处理
   * 目的：验证可选字段的 null 值处理
   */
  describe('null 值处理', () => {
    // 场景：TaskResult 的 dataB 为 null
    it('应该允许 dataB 字段为 null', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      // When: 创建 dataB 为 null 的结果
      const result = await prisma.taskResult.create({
        data: {
          taskId: task.id,
          type: 'single_side_a',
          dataA: '{"id":"1"}',
          dataB: null,
          difference: null,
        },
      });

      // Then: 应该成功创建，字段为 null
      expect(result.dataB).toBeNull();
      expect(result.difference).toBeNull();
    });

    // 场景：查询 dataB 为 null 的记录
    it('应该能查询 dataB 为 null 的记录', async () => {
      // Given: 创建任务和结果
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      await prisma.taskResult.createMany({
        data: [
          { taskId: task.id, type: 'matched', dataA: '{}', dataB: '{}' },
          { taskId: task.id, type: 'single_side_a', dataA: '{}', dataB: null },
        ],
      });

      // When: 查询 dataB 为 null 的记录
      const singleSideResults = await prisma.taskResult.findMany({
        where: {
          taskId: task.id,
          dataB: null,
        },
      });

      // Then: 应该找到单边记录
      expect(singleSideResults).toHaveLength(1);
      expect(singleSideResults[0].type).toBe('single_side_a');
    });
  });

  /**
   * 场景：无效外键约束
   * 目的：验证数据库外键约束的完整性
   */
  describe('外键约束', () => {
    // 场景：使用不存在的 taskId 创建结果
    it('应该拒绝使用不存在的 taskId 创建结果', async () => {
      // Given: 不存在的 taskId
      const invalidTaskId = uuidv4();

      // When & Then: 应该抛出外键约束错误
      await expect(
        prisma.taskResult.create({
          data: {
            taskId: invalidTaskId,
            type: 'matched',
            dataA: '{}',
          },
        })
      ).rejects.toThrow(/Foreign key constraint/);
    });
  });
});

describe('种子数据测试', () => {
  /**
   * 场景：种子数据插入
   * 目的：验证测试数据能正确插入
   */
  describe('种子数据插入', () => {
    // 场景：批量插入测试数据
    it('应该能批量插入多个任务', async () => {
      // Given: 准备多个任务数据
      const tasks = [
        {
          fileAPath: '/uploads/file-a1.xlsx',
          fileBPath: '/uploads/file-b1.xlsx',
          primaryKey: 'transactionId',
          config: JSON.stringify({ amountThreshold: 0.01 }),
        },
        {
          fileAPath: '/uploads/file-a2.xlsx',
          fileBPath: '/uploads/file-b2.xlsx',
          primaryKey: 'orderId',
          config: JSON.stringify({ amountThreshold: 0.05 }),
        },
        {
          fileAPath: '/uploads/file-a3.xlsx',
          fileBPath: '/uploads/file-b3.xlsx',
          primaryKey: 'invoiceNo',
          status: 'completed',
          config: JSON.stringify({ dedup: true }),
        },
      ];

      // When: 批量插入
      const result = await prisma.reconciliationTask.createMany({
        data: tasks,
      });

      // Then: 应该插入 3 条记录
      expect(result.count).toBe(3);

      // 验证数据正确性
      const allTasks = await prisma.reconciliationTask.findMany();
      expect(allTasks).toHaveLength(3);
    });

    // 场景：插入完整的对账数据集
    it('应该能插入完整的任务及其结果数据集', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/uploads/reconciliation-a.xlsx',
          fileBPath: '/uploads/reconciliation-b.xlsx',
          primaryKey: 'transactionId',
          config: JSON.stringify({
            amountThreshold: 0.01,
            timeTolerance: 300,
            dedup: true,
          }),
        },
      });

      // 创建结果数据
      const results = [
        {
          taskId: task.id,
          type: 'matched',
          dataA: JSON.stringify({ transactionId: 'TXN001', amount: 100.50, date: '2024-01-15' }),
          dataB: JSON.stringify({ transactionId: 'TXN001', amount: 100.50, date: '2024-01-15' }),
          difference: JSON.stringify({ amountDiff: 0, timeDiff: 0 }),
        },
        {
          taskId: task.id,
          type: 'amount_mismatch',
          dataA: JSON.stringify({ transactionId: 'TXN002', amount: 200.00, date: '2024-01-16' }),
          dataB: JSON.stringify({ transactionId: 'TXN002', amount: 200.50, date: '2024-01-16' }),
          difference: JSON.stringify({ amountDiff: 0.50, timeDiff: 0 }),
        },
        {
          taskId: task.id,
          type: 'single_side_a',
          dataA: JSON.stringify({ transactionId: 'TXN003', amount: 300.00, date: '2024-01-17' }),
          dataB: null,
          difference: null,
        },
        {
          taskId: task.id,
          type: 'single_side_b',
          dataA: null,
          dataB: JSON.stringify({ transactionId: 'TXN004', amount: 400.00, date: '2024-01-18' }),
          difference: null,
        },
      ];

      // When: 批量插入结果
      await prisma.taskResult.createMany({
        data: results,
      });

      // Then: 验证数据完整性
      const taskWithResults = await prisma.reconciliationTask.findUnique({
        where: { id: task.id },
        include: { results: true },
      });

      expect(taskWithResults).toBeDefined();
      expect(taskWithResults!.results).toHaveLength(4);
      
      // 验证各类型结果数量
      const typeCounts = taskWithResults!.results.reduce((acc, r) => {
        acc[r.type] = (acc[r.type] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);

      expect(typeCounts['matched']).toBe(1);
      expect(typeCounts['amount_mismatch']).toBe(1);
      expect(typeCounts['single_side_a']).toBe(1);
      expect(typeCounts['single_side_b']).toBe(1);
    });

    // 场景：插入文件记录种子数据
    it('应该能插入文件记录种子数据', async () => {
      // Given: 准备文件记录数据
      const now = new Date();
      const fileRecords = [
        {
          originalName: '财务数据A.xlsx',
          storedPath: '/uploads/abc123.xlsx',
          size: 1024 * 50, // 50KB
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000), // 24小时后
        },
        {
          originalName: '财务数据B.xlsx',
          storedPath: '/uploads/def456.xlsx',
          size: 1024 * 100, // 100KB
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          expiresAt: new Date(now.getTime() + 12 * 60 * 60 * 1000), // 12小时后
        },
      ];

      // When: 批量插入
      await prisma.fileRecord.createMany({
        data: fileRecords,
      });

      // Then: 验证数据
      const allFiles = await prisma.fileRecord.findMany({
        orderBy: { size: 'asc' },
      });

      expect(allFiles).toHaveLength(2);
      expect(allFiles[0].size).toBe(1024 * 50);
      expect(allFiles[1].size).toBe(1024 * 100);
    });
  });

  /**
   * 场景：种子数据查询验证
   * 目的：验证插入的数据能正确查询
   */
  describe('种子数据查询验证', () => {
    beforeEach(async () => {
      // 插入测试数据集
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/uploads/test-a.xlsx',
          fileBPath: '/uploads/test-b.xlsx',
          primaryKey: 'id',
          status: 'completed',
          config: JSON.stringify({ amountThreshold: 0.01 }),
        },
      });

      await prisma.taskResult.createMany({
        data: [
          { taskId: task.id, type: 'matched', dataA: '{"id":"1"}' },
          { taskId: task.id, type: 'matched', dataA: '{"id":"2"}' },
          { taskId: task.id, type: 'single_side_a', dataA: '{"id":"3"}' },
        ],
      });
    });

    // 场景：查询特定状态的任务
    it('应该能查询 completed 状态的任务', async () => {
      // When: 查询 completed 任务
      const completedTasks = await prisma.reconciliationTask.findMany({
        where: { status: 'completed' },
      });

      // Then: 应该找到任务
      expect(completedTasks.length).toBeGreaterThan(0);
      expect(completedTasks[0].status).toBe('completed');
    });

    // 场景：使用 include 查询关联数据
    it('应该能使用 include 查询任务及其结果', async () => {
      // When: 查询包含结果的任务
      const tasksWithResults = await prisma.reconciliationTask.findMany({
        where: { status: 'completed' },
        include: { results: true },
      });

      // Then: 应该包含结果数据
      expect(tasksWithResults.length).toBeGreaterThan(0);
      expect(tasksWithResults[0].results).toBeDefined();
      expect(tasksWithResults[0].results.length).toBeGreaterThan(0);
    });

    // 场景：使用 select 查询特定字段
    it('应该能使用 select 查询特定字段', async () => {
      // When: 只查询 id 和 status 字段
      const tasks = await prisma.reconciliationTask.findMany({
        select: {
          id: true,
          status: true,
        },
      });

      // Then: 只返回选中的字段
      expect(tasks.length).toBeGreaterThan(0);
      expect(tasks[0]).toHaveProperty('id');
      expect(tasks[0]).toHaveProperty('status');
      expect(tasks[0]).not.toHaveProperty('fileAPath');
    });

    // 场景：使用聚合函数
    it('应该能使用 count 统计结果数量', async () => {
      // When: 统计 matched 类型的结果数量
      const matchedCount = await prisma.taskResult.count({
        where: { type: 'matched' },
      });

      // Then: 应该返回正确数量
      expect(matchedCount).toBe(2);
    });
  });
});

describe('数据一致性测试', () => {
  /**
   * 场景：时间戳自动更新
   * 目的：验证 updatedAt 字段在更新时自动更新
   */
  describe('时间戳一致性', () => {
    // 场景：更新任务时 updatedAt 应该更新
    it('更新任务时 updatedAt 应该自动更新', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      const originalUpdatedAt = task.updatedAt;

      // 等待一小段时间确保时间戳不同
      await new Promise(resolve => setTimeout(resolve, 10));

      // When: 更新任务
      const updated = await prisma.reconciliationTask.update({
        where: { id: task.id },
        data: { status: 'processing' },
      });

      // Then: updatedAt 应该更新
      expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(originalUpdatedAt.getTime());
    });

    // 场景：createdAt 不应该在更新时改变
    it('更新任务时 createdAt 不应该改变', async () => {
      // Given: 创建任务
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      const originalCreatedAt = task.createdAt;

      // When: 更新任务
      const updated = await prisma.reconciliationTask.update({
        where: { id: task.id },
        data: { status: 'completed' },
      });

      // Then: createdAt 应该保持不变
      expect(updated.createdAt).toEqual(originalCreatedAt);
    });
  });

  /**
   * 场景：外键级联删除一致性
   * 目的：验证删除任务时结果被正确级联删除
   */
  describe('级联删除一致性', () => {
    // 场景：删除任务后结果应该被删除
    it('删除任务应该级联删除所有结果', async () => {
      // Given: 创建任务和多个结果
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      await prisma.taskResult.createMany({
        data: [
          { taskId: task.id, type: 'matched', dataA: '{}' },
          { taskId: task.id, type: 'matched', dataA: '{}' },
          { taskId: task.id, type: 'single_side_a', dataA: '{}' },
        ],
      });

      // When: 删除任务
      await prisma.reconciliationTask.delete({
        where: { id: task.id },
      });

      // Then: 结果应该被删除
      const remainingResults = await prisma.taskResult.findMany({
        where: { taskId: task.id },
      });

      expect(remainingResults).toHaveLength(0);
    });

    // 场景：删除结果不影响任务
    it('删除结果不应该影响任务', async () => {
      // Given: 创建任务和结果
      const task = await prisma.reconciliationTask.create({
        data: {
          fileAPath: '/test-a.xlsx',
          fileBPath: '/test-b.xlsx',
          primaryKey: 'id',
        },
      });

      const result = await prisma.taskResult.create({
        data: {
          taskId: task.id,
          type: 'matched',
          dataA: '{}',
        },
      });

      // When: 只删除结果
      await prisma.taskResult.delete({
        where: { id: result.id },
      });

      // Then: 任务应该仍然存在
      const foundTask = await prisma.reconciliationTask.findUnique({
        where: { id: task.id },
      });

      expect(foundTask).toBeDefined();
      expect(foundTask!.id).toBe(task.id);
    });
  });
});
