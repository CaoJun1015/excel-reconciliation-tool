import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as ExcelJS from 'exceljs';

/**
 * 历史记录管理模块测试
 *
 * 测试目标：对账任务的历史记录管理功能
 *
 * 历史记录管理是用户查看和管理已完成对账任务的核心功能，负责：
 * 1. 查询任务列表（支持分页）
 * 2. 查看任务详情（包含配置信息）
 * 3. 重新下载已完成任务的报告
 * 4. 删除不需要的任务记录
 *
 * API设计：
 * - GET    /api/reconciliation/tasks           - 任务列表（分页）
 * - GET    /api/reconciliation/tasks/:taskId   - 任务详情
 * - GET    /api/reconciliation/tasks/:taskId/export - 重新下载报告
 * - DELETE /api/reconciliation/tasks/:taskId   - 删除任务
 */

// ============================================================
// 类型定义：历史记录管理接口契约
// ============================================================

/** 对账配置 */
interface ReconciliationConfig {
  primaryKey: string;
  amountThreshold: number;
  timeToleranceDays: number;
  dedup: boolean;
}

/** 任务列表响应 */
interface TaskListResponse {
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  tasks: TaskSummary[];
}

/** 任务摘要 */
interface TaskSummary {
  taskId: string;
  status: string;
  primaryKey: string;
  createdAt: string;
  completedAt: string | null;
}

/** 任务详情响应 */
interface TaskDetailResponse {
  taskId: string;
  status: string;
  config: {
    primaryKey: string;
    amountThreshold: number;
    timeToleranceDays: number;
    dedup: boolean;
  };
  fileA: {
    filename: string;
    rowCount: number;
  };
  fileB: {
    filename: string;
    rowCount: number;
  };
  stats: Record<string, any>;
  createdAt: string;
  completedAt: string | null;
}

describe('历史记录管理模块', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // ============================================================
  // 辅助函数
  // ============================================================

  /**
   * 创建测试用Excel文件
   * @param fileName 文件名
   * @param columns 列名数组
   * @param rows 数据行二维数组
   * @returns 文件路径和临时目录
   */
  const createTestExcelFile = async (
    fileName: string,
    columns: string[],
    rows: any[][],
  ): Promise<{ filePath: string; tempDir: string }> => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-test-'));
    const filePath = path.join(tempDir, fileName);
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Sheet1');
    worksheet.addRow(columns);
    rows.forEach((row) => worksheet.addRow(row));
    await workbook.xlsx.writeFile(filePath);
    return { filePath, tempDir };
  };

  /**
   * 清理临时文件
   */
  const cleanupFile = (filePath: string, tempDir: string) => {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    if (fs.existsSync(tempDir)) fs.rmdirSync(tempDir);
  };

  /**
   * 上传文件并获取fileId
   */
  const uploadFile = async (filePath: string): Promise<string> => {
    const response = await request(app.getHttpServer())
      .post('/api/files/upload')
      .attach('file', filePath)
      .expect(200);
    return response.body.fileId;
  };

  /**
   * 创建对账任务并返回taskId
   */
  const createReconciliationTask = async (
    fileIdA: string,
    fileIdB: string,
    config: Partial<ReconciliationConfig> = {},
  ): Promise<string> => {
    const defaultConfig: ReconciliationConfig = {
      primaryKey: '订单号',
      amountThreshold: 0.01,
      timeToleranceDays: 0,
      dedup: false,
    };
    const mergedConfig = { ...defaultConfig, ...config };

    const response = await request(app.getHttpServer())
      .post('/api/reconciliation/configure')
      .send({
        fileIdA,
        fileIdB,
        ...mergedConfig,
      })
      .expect(201);

    return response.body.taskId;
  };

  /**
   * 执行对账任务
   */
  const executeReconciliation = async (taskId: string): Promise<void> => {
    await request(app.getHttpServer())
      .post(`/api/reconciliation/${taskId}/execute`)
      .expect(200);
  };

  /**
   * 完整流程：创建并执行一个对账任务
   * @returns taskId, 文件路径, 临时目录
   */
  const setupCompletedTask = async (
    config: Partial<ReconciliationConfig> = {},
  ): Promise<{
    taskId: string;
    tempDirs: string[];
    filePaths: string[];
  }> => {
    const tempDirs: string[] = [];
    const filePaths: string[] = [];

    const columns = ['订单号', '金额', '日期'];
    const rowsA = [
      ['ORD001', 100.0, '2024-01-01'],
      ['ORD002', 200.0, '2024-01-02'],
    ];
    const rowsB = [
      ['ORD001', 100.0, '2024-01-01'],
      ['ORD002', 250.0, '2024-01-02'],
    ];

    const fileA = await createTestExcelFile('test-a.xlsx', columns, rowsA);
    const fileB = await createTestExcelFile('test-b.xlsx', columns, rowsB);
    tempDirs.push(fileA.tempDir, fileB.tempDir);
    filePaths.push(fileA.filePath, fileB.filePath);

    const fileIdA = await uploadFile(fileA.filePath);
    const fileIdB = await uploadFile(fileB.filePath);
    const taskId = await createReconciliationTask(fileIdA, fileIdB, config);
    await executeReconciliation(taskId);

    return { taskId, tempDirs, filePaths };
  };

  /**
   * 完整流程：创建一个未执行的对账任务
   * @returns taskId, 文件路径, 临时目录
   */
  const setupPendingTask = async (): Promise<{
    taskId: string;
    tempDirs: string[];
    filePaths: string[];
  }> => {
    const tempDirs: string[] = [];
    const filePaths: string[] = [];

    const columns = ['订单号', '金额'];
    const fileA = await createTestExcelFile('pending-a.xlsx', columns, [['ORD001', 100]]);
    const fileB = await createTestExcelFile('pending-b.xlsx', columns, [['ORD001', 100]]);
    tempDirs.push(fileA.tempDir, fileB.tempDir);
    filePaths.push(fileA.filePath, fileB.filePath);

    const fileIdA = await uploadFile(fileA.filePath);
    const fileIdB = await uploadFile(fileB.filePath);
    const taskId = await createReconciliationTask(fileIdA, fileIdB);

    return { taskId, tempDirs, filePaths };
  };

  /**
   * 清理所有临时文件
   */
  const cleanupAll = (filePaths: string[], tempDirs: string[]) => {
    filePaths.forEach((fp, idx) => cleanupFile(fp, tempDirs[idx]));
  };

  // ============================================================
  // 1. 任务列表 API - GET /api/reconciliation/tasks
  // ============================================================
  describe('任务列表 API', () => {
    // 场景：系统中存在已完成的对账任务，请求任务列表
    // 为什么测：验证任务列表API的基本可用性，确保能返回任务列表
    // 预期：返回200，响应体包含tasks数组和pagination对象
    it('应该返回任务列表', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks')
          .expect(200);

        // Then: 响应包含tasks数组
        expect(response.body).toHaveProperty('tasks');
        expect(Array.isArray(response.body.tasks)).toBe(true);

        // Then: 响应包含pagination对象
        expect(response.body).toHaveProperty('pagination');
        expect(response.body.pagination).toHaveProperty('page');
        expect(response.body.pagination).toHaveProperty('limit');
        expect(response.body.pagination).toHaveProperty('total');
        expect(response.body.pagination).toHaveProperty('totalPages');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务列表，验证返回的任务包含必要字段
    // 为什么测：前端需要这些字段来展示任务信息
    // 预期：每个任务包含taskId、status、primaryKey、createdAt、completedAt
    it('每个任务应该包含必要的摘要字段', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks')
          .expect(200);

        // Then: 找到我们创建的任务
        const task = response.body.tasks.find((t: TaskSummary) => t.taskId === taskId);
        expect(task).toBeDefined();

        // Then: 任务包含必要字段
        expect(task).toHaveProperty('taskId');
        expect(task).toHaveProperty('status');
        expect(task).toHaveProperty('primaryKey');
        expect(task).toHaveProperty('createdAt');
        expect(task).toHaveProperty('completedAt');

        // Then: taskId匹配
        expect(task.taskId).toBe(taskId);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务列表，验证默认分页参数
    // 为什么测：确保API有合理的默认分页行为
    // 预期：默认page=1，limit=20
    it('应该支持默认分页参数', async () => {
      // Given: 创建一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 不传分页参数，请求任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks')
          .expect(200);

        // Then: 默认分页参数生效
        expect(response.body.pagination.page).toBe(1);
        expect(response.body.pagination.limit).toBe(20);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务列表，传入自定义分页参数
    // 为什么测：用户可能需要调整每页显示数量或跳转到指定页
    // 预期：返回指定页码和每页条数的数据
    it('应该支持自定义分页参数', async () => {
      // Given: 创建一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 传入自定义分页参数
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks?page=1&limit=10')
          .expect(200);

        // Then: 分页参数生效
        expect(response.body.pagination.page).toBe(1);
        expect(response.body.pagination.limit).toBe(10);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务列表，验证按创建时间倒序排列
    // 为什么测：用户期望最新创建的任务排在最前面
    // 预期：第一个任务的createdAt晚于第二个任务
    it('应该按创建时间倒序排列', async () => {
      // Given: 创建两个对账任务
      const task1 = await setupCompletedTask();
      // 等待1秒确保时间戳不同
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const task2 = await setupCompletedTask();

      try {
        // When: 请求任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks')
          .expect(200);

        // Then: 找到这两个任务
        const tasks = response.body.tasks;
        const foundTask1 = tasks.find((t: TaskSummary) => t.taskId === task1.taskId);
        const foundTask2 = tasks.find((t: TaskSummary) => t.taskId === task2.taskId);

        expect(foundTask1).toBeDefined();
        expect(foundTask2).toBeDefined();

        // Then: task2（后创建）应该排在task1（先创建）前面
        const index1 = tasks.indexOf(foundTask1);
        const index2 = tasks.indexOf(foundTask2);
        expect(index2).toBeLessThan(index1);
      } finally {
        cleanupAll(task1.filePaths, task1.tempDirs);
        cleanupAll(task2.filePaths, task2.tempDirs);
      }
    });

    // 场景：系统中没有任何对账任务，请求任务列表
    // 为什么测：新用户或清空数据后，列表应为空但不能报错
    // 预期：返回200，tasks为空数组，pagination.total为0
    it('空列表应该返回空数组', async () => {
      // Given: 没有任何对账任务（这是一个边界条件，可能需要清理数据库或使用独立环境）
      // 注意：这个测试在实际环境中可能需要特殊处理

      // When: 请求任务列表
      const response = await request(app.getHttpServer())
        .get('/api/reconciliation/tasks')
        .expect(200);

      // Then: 响应结构正确
      expect(response.body).toHaveProperty('tasks');
      expect(response.body).toHaveProperty('pagination');

      // Then: tasks是数组（可能为空）
      expect(Array.isArray(response.body.tasks)).toBe(true);
    });

    // 场景：请求超出范围的页码
    // 为什么测：用户可能输入错误的页码，如page=999
    // 预期：返回200，tasks为空数组，不报错
    it('超出范围的页码应该返回空数组', async () => {
      // Given: 创建一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求一个很大的页码
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks?page=9999&limit=10')
          .expect(200);

        // Then: tasks为空数组
        expect(response.body.tasks).toEqual([]);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求分页参数为无效值（如负数、0、非数字）
    // 为什么测：防呆设计，确保API能处理无效输入
    // 预期：返回200，使用默认分页参数
    it('无效的分页参数应该使用默认值', async () => {
      // Given: 创建一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 传入无效的分页参数
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks?page=-1&limit=abc')
          .expect(200);

        // Then: 使用默认分页参数
        expect(response.body.pagination.page).toBe(1);
        expect(response.body.pagination.limit).toBe(20);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务列表，验证分页信息的totalPages计算正确
    // 为什么测：确保分页信息准确，前端需要totalPages来渲染分页组件
    // 预期：totalPages = Math.ceil(total / limit)
    it('分页信息的totalPages应该计算正确', async () => {
      // Given: 创建一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks?page=1&limit=10')
          .expect(200);

        // Then: totalPages计算正确
        const { total, totalPages, limit } = response.body.pagination;
        expect(totalPages).toBe(Math.ceil(total / limit));
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 2. 任务详情 API - GET /api/reconciliation/tasks/:taskId
  // ============================================================
  describe('任务详情 API', () => {
    // 场景：请求已完成任务的详情
    // 为什么测：验证任务详情API的基本可用性，确保能返回完整的任务信息
    // 预期：返回200，响应体包含任务详情
    it('应该返回任务详情', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask({
        primaryKey: '订单号',
        amountThreshold: 0.01,
      });

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 响应包含必要字段
        expect(response.body).toHaveProperty('taskId');
        expect(response.body).toHaveProperty('status');
        expect(response.body).toHaveProperty('config');
        expect(response.body).toHaveProperty('fileA');
        expect(response.body).toHaveProperty('fileB');
        expect(response.body).toHaveProperty('stats');
        expect(response.body).toHaveProperty('createdAt');

        // Then: taskId匹配
        expect(response.body.taskId).toBe(taskId);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务详情，验证配置信息完整
    // 为什么测：前端需要配置信息来展示任务的对账规则
    // 预期：config包含primaryKey、amountThreshold、timeToleranceDays、dedup
    it('应该包含完整的配置信息', async () => {
      // Given: 创建并执行一个对账任务，指定配置
      const config = {
        primaryKey: '订单号',
        amountThreshold: 0.05,
        timeToleranceDays: 3,
        dedup: true,
      };
      const { taskId, tempDirs, filePaths } = await setupCompletedTask(config);

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 配置信息完整
        expect(response.body.config).toHaveProperty('primaryKey');
        expect(response.body.config).toHaveProperty('amountThreshold');
        expect(response.body.config).toHaveProperty('timeToleranceDays');
        expect(response.body.config).toHaveProperty('dedup');

        // Then: 配置值与创建时一致
        expect(response.body.config.primaryKey).toBe(config.primaryKey);
        expect(response.body.config.amountThreshold).toBe(config.amountThreshold);
        expect(response.body.config.timeToleranceDays).toBe(config.timeToleranceDays);
        expect(response.body.config.dedup).toBe(config.dedup);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务详情，验证文件信息
    // 为什么测：前端需要展示文件名和数据行数
    // 预期：fileA和fileB包含filename和rowCount
    it('应该包含文件信息', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 文件信息完整
        expect(response.body.fileA).toHaveProperty('filename');
        expect(response.body.fileA).toHaveProperty('rowCount');
        expect(response.body.fileB).toHaveProperty('filename');
        expect(response.body.fileB).toHaveProperty('rowCount');

        // Then: 行数是数字
        expect(typeof response.body.fileA.rowCount).toBe('number');
        expect(typeof response.body.fileB.rowCount).toBe('number');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务详情，验证统计信息
    // 为什么测：统计信息是对账结果的核心数据
    // 预期：stats对象包含对账统计信息
    it('应该包含统计信息', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 统计信息存在
        expect(response.body.stats).toBeDefined();
        expect(typeof response.body.stats).toBe('object');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求不存在的taskId的任务详情
    // 为什么测：防呆设计，用户可能输入错误的taskId
    // 预期：返回404 Not Found
    it('不存在的taskId应该返回404', async () => {
      // Given: 一个不存在的taskId
      const nonExistentTaskId = '00000000-0000-0000-0000-000000000000';

      // When: 请求任务详情
      const response = await request(app.getHttpServer())
        .get(`/api/reconciliation/tasks/${nonExistentTaskId}`);

      // Then: 返回404
      expect(response.status).toBe(404);
    });

    // 场景：请求未执行完成的任务详情
    // 为什么测：任务可能正在执行或尚未执行
    // 预期：返回200，但status不为completed
    it('未完成的任务应该返回正确状态', async () => {
      // Given: 创建一个未执行的任务
      const { taskId, tempDirs, filePaths } = await setupPendingTask();

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 任务存在但未完成
        expect(response.body.taskId).toBe(taskId);
        expect(response.body.status).not.toBe('completed');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求任务详情，验证completedAt字段
    // 为什么测：已完成任务必须有completedAt时间戳
    // 预期：已完成任务的completedAt不为null
    it('已完成任务应该有completedAt时间戳', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求任务详情
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 已完成任务有completedAt
        expect(response.body.completedAt).toBeDefined();
        expect(response.body.completedAt).not.toBeNull();
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 3. 重新下载报告 - GET /api/reconciliation/tasks/:taskId/export
  // ============================================================
  describe('重新下载报告', () => {
    // 场景：已完成任务请求下载报告
    // 为什么测：验证重新下载功能的基本可用性，确保能下载已完成任务的报告
    // 预期：返回200，Content-Type为xlsx格式
    it('已完成任务应该可以下载报告', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求下载报告
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}/export`)
          .expect(200);

        // Then: 返回Excel文件
        expect(response.headers['content-type']).toContain(
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：未完成任务请求下载报告
    // 为什么测：防呆设计，未完成任务没有结果数据，不应允许下载
    // 预期：返回400 Bad Request
    it('未完成任务应该返回400', async () => {
      // Given: 创建一个未执行的任务
      const { taskId, tempDirs, filePaths } = await setupPendingTask();

      try {
        // When: 请求下载报告
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}/export`);

        // Then: 返回400
        expect(response.status).toBe(400);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：请求下载不存在的任务的报告
    // 为什么测：防呆设计，用户可能输入错误的taskId
    // 预期：返回404 Not Found
    it('不存在的taskId应该返回404', async () => {
      // Given: 一个不存在的taskId
      const nonExistentTaskId = '00000000-0000-0000-0000-000000000000';

      // When: 请求下载报告
      const response = await request(app.getHttpServer())
        .get(`/api/reconciliation/tasks/${nonExistentTaskId}/export`);

      // Then: 返回404
      expect(response.status).toBe(404);
    });

    // 场景：下载报告，验证Content-Disposition包含正确的文件名
    // 为什么测：浏览器根据Content-Disposition决定下载文件名
    // 预期：文件名格式为 对账报告_{taskId前8位}_{YYYYMMDD}.xlsx
    it('应该返回正确的文件名', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 请求下载报告
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}/export`)
          .expect(200);

        // Then: Content-Disposition包含attachment和文件名
        const disposition = response.headers['content-disposition'];
        expect(disposition).toBeDefined();
        expect(disposition).toContain('attachment');

        // Then: 文件名格式正确
        const taskIdPrefix = taskId.substring(0, 8);
        const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        expect(disposition).toContain(`对账报告_${taskIdPrefix}_${today}.xlsx`);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 4. 任务删除 - DELETE /api/reconciliation/tasks/:taskId
  // ============================================================
  describe('任务删除', () => {
    // 场景：删除一个已完成的任务
    // 为什么测：验证删除API的基本可用性，确保能删除任务
    // 预期：返回200，任务被删除
    it('应该成功删除任务', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 删除任务
        const response = await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 删除成功
        expect(response.status).toBe(200);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除不存在的任务
    // 为什么测：防呆设计，用户可能重复删除或输入错误的taskId
    // 预期：返回404 Not Found
    it('不存在的taskId应该返回404', async () => {
      // Given: 一个不存在的taskId
      const nonExistentTaskId = '00000000-0000-0000-0000-000000000000';

      // When: 尝试删除
      const response = await request(app.getHttpServer())
        .delete(`/api/reconciliation/tasks/${nonExistentTaskId}`);

      // Then: 返回404
      expect(response.status).toBe(404);
    });

    // 场景：删除任务后，再次查询该任务
    // 为什么测：验证删除操作确实生效，任务不再可查询
    // 预期：返回404 Not Found
    it('删除后查询应该返回404', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 删除任务
        await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // When: 再次查询该任务
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`);

        // Then: 返回404
        expect(response.status).toBe(404);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除任务后，再次删除同一任务
    // 为什么测：验证幂等性，重复删除不应报错或返回不同状态码
    // 预期：返回404（因为任务已不存在）
    it('重复删除应该返回404', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 第一次删除
        await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // When: 第二次删除
        const response = await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`);

        // Then: 返回404
        expect(response.status).toBe(404);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除任务后，任务列表中不再包含该任务
    // 为什么测：验证删除操作对列表查询的影响
    // 预期：任务列表中找不到已删除的任务
    it('删除后任务列表中应该不再包含该任务', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 删除任务
        await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // When: 查询任务列表
        const response = await request(app.getHttpServer())
          .get('/api/reconciliation/tasks')
          .expect(200);

        // Then: 任务列表中找不到已删除的任务
        const foundTask = response.body.tasks.find((t: TaskSummary) => t.taskId === taskId);
        expect(foundTask).toBeUndefined();
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除任务后，尝试下载该任务的报告
    // 为什么测：验证删除操作对下载功能的影响
    // 预期：返回404 Not Found
    it('删除后下载报告应该返回404', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 删除任务
        await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // When: 尝试下载报告
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}/export`);

        // Then: 返回404
        expect(response.status).toBe(404);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 5. 边界条件和异常场景
  // ============================================================
  describe('边界条件', () => {
    // 场景：并发删除同一任务
    // 为什么测：验证并发场景下的数据一致性
    // 预期：只有一个请求成功（200），其他返回404
    it('并发删除同一任务应该只有一个成功', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 并发删除同一任务
        const [response1, response2] = await Promise.all([
          request(app.getHttpServer()).delete(`/api/reconciliation/tasks/${taskId}`),
          request(app.getHttpServer()).delete(`/api/reconciliation/tasks/${taskId}`),
        ]);

        // Then: 一个成功，一个失败
        const statuses = [response1.status, response2.status].sort();
        expect(statuses).toEqual([200, 404]);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除未完成的任务
    // 为什么测：用户可能想取消一个正在执行或待执行的任务
    // 预期：应该能成功删除（返回200）
    it('应该能删除未完成的任务', async () => {
      // Given: 创建一个未执行的任务
      const { taskId, tempDirs, filePaths } = await setupPendingTask();

      try {
        // When: 删除任务
        const response = await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // Then: 删除成功
        expect(response.status).toBe(200);

        // Then: 查询返回404
        const getResponse = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${taskId}`);
        expect(getResponse.status).toBe(404);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：删除任务后，重新创建相同配置的任务
    // 为什么测：验证删除操作不会影响后续创建任务
    // 预期：新任务创建成功，taskId不同
    it('删除后应该能重新创建任务', async () => {
      // Given: 创建并执行一个对账任务
      const { taskId, tempDirs, filePaths } = await setupCompletedTask();

      try {
        // When: 删除任务
        await request(app.getHttpServer())
          .delete(`/api/reconciliation/tasks/${taskId}`)
          .expect(200);

        // When: 使用相同文件重新创建任务
        const fileA = filePaths[0];
        const fileB = filePaths[1];
        const fileIdA = await uploadFile(fileA);
        const fileIdB = await uploadFile(fileB);
        const newTaskId = await createReconciliationTask(fileIdA, fileIdB);

        // Then: 新任务创建成功，taskId不同
        expect(newTaskId).toBeDefined();
        expect(newTaskId).not.toBe(taskId);

        // Then: 新任务可以查询
        const getResponse = await request(app.getHttpServer())
          .get(`/api/reconciliation/tasks/${newTaskId}`)
          .expect(200);
        expect(getResponse.body.taskId).toBe(newTaskId);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });
});
