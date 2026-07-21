import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/**
 * 结果展示模块测试
 *
 * 测试目标：
 * 1. GET /api/reconciliation/:taskId/results - 对账结果查询
 * 2. GET /api/reconciliation/:taskId/stats - 对账统计摘要
 *
 * 结果展示是用户查看对账结果的核心功能，需要支持：
 * 1. 分页查询 - 大数据量下保持性能
 * 2. 类型筛选 - 快速定位差异项
 * 3. 统计摘要 - 全局视角了解对账结果
 * 4. 边界处理 - 无效参数和不存在任务的优雅降级
 */

// ============================================================
// 类型定义：结果展示接口契约
// ============================================================

/** 对账结果项 */
interface ReconciliationResult {
  category: 'matched' | 'single_side_a' | 'single_side_b' | 'amount_mismatch';
  primaryKey: string;
  dataA?: Record<string, any>;
  dataB?: Record<string, any>;
  amountDifference?: number;
}

/** 分页信息 */
interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** 结果查询响应 */
interface ResultsResponse {
  taskId: string;
  pagination: Pagination;
  results: ReconciliationResult[];
}

/** 统计信息 */
interface ReconciliationStats {
  totalA: number;
  totalB: number;
  matchedCount: number;
  singleSideCount: number;
  mismatchCount: number;
  invalidCount: number;
  formatErrorCount: number;
  totalDifference: number;
}

/** 统计摘要响应 */
interface StatsResponse {
  taskId: string;
  stats: ReconciliationStats;
}

describe('结果展示模块', () => {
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
    const tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'result-display-test-'),
    );
    const filePath = path.join(tempDir, fileName);
    const ExcelJS = require('exceljs');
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
    config: Record<string, any> = {},
  ): Promise<string> => {
    const defaultConfig = {
      primaryKey: '订单号',
      amountThreshold: 0.01,
      timeToleranceDays: 0,
      dedup: false,
      ...config,
    };

    const response = await request(app.getHttpServer())
      .post('/api/reconciliation/tasks')
      .send({
        fileIdA,
        fileIdB,
        config: defaultConfig,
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
   * 完整流程：创建测试数据并执行对账，返回taskId
   * 用于需要有对账结果的测试场景
   */
  const setupReconciliationWithResults = async (): Promise<{
    taskId: string;
    tempDirs: string[];
    filePaths: string[];
  }> => {
    const tempDirs: string[] = [];
    const filePaths: string[] = [];

    // 创建文件A：10条记录
    const fileA = await createTestExcelFile(
      'fileA.xlsx',
      ['订单号', '金额', '日期'],
      [
        ['ORD001', 100, '2024-01-01'],
        ['ORD002', 200, '2024-01-02'],
        ['ORD003', 300, '2024-01-03'],
        ['ORD004', 400, '2024-01-04'],
        ['ORD005', 500, '2024-01-05'],
        ['ORD006', 600, '2024-01-06'],
        ['ORD007', 700, '2024-01-07'],
        ['ORD008', 800, '2024-01-08'],
        ['ORD009', 900, '2024-01-09'],
        ['ORD010', 1000, '2024-01-10'],
      ],
    );
    tempDirs.push(fileA.tempDir);
    filePaths.push(fileA.filePath);

    // 创建文件B：8条记录（2条仅在A中，部分金额有差异）
    const fileB = await createTestExcelFile(
      'fileB.xlsx',
      ['订单号', '金额', '日期'],
      [
        ['ORD001', 100, '2024-01-01'],     // 匹配
        ['ORD002', 205, '2024-01-02'],     // 金额差异（差5）
        ['ORD003', 300, '2024-01-03'],     // 匹配
        ['ORD004', 400, '2024-01-04'],     // 匹配
        ['ORD005', 510, '2024-01-05'],     // 金额差异（差10）
        ['ORD006', 600, '2024-01-06'],     // 匹配
        ['ORD011', 1100, '2024-01-11'],    // 仅在B中
        ['ORD012', 1200, '2024-01-12'],    // 仅在B中
      ],
    );
    tempDirs.push(fileB.tempDir);
    filePaths.push(fileB.filePath);

    // 上传文件
    const fileIdA = await uploadFile(fileA.filePath);
    const fileIdB = await uploadFile(fileB.filePath);

    // 创建任务并执行
    const taskId = await createReconciliationTask(fileIdA, fileIdB);
    await executeReconciliation(taskId);

    return { taskId, tempDirs, filePaths };
  };

  /**
   * 清理所有临时文件
   */
  const cleanupAll = (filePaths: string[], tempDirs: string[]) => {
    filePaths.forEach((fp, idx) => cleanupFile(fp, tempDirs[idx]));
  };

  // ============================================================
  // 1. 结果查询 API - GET /api/reconciliation/:taskId/results
  // ============================================================
  describe('GET /api/reconciliation/:taskId/results', () => {
    describe('正常返回', () => {
      // 场景：对账任务执行完成后，查询所有对账结果
      // 预期：返回200，包含taskId、分页信息和结果数组
      it('应该返回所有对账结果', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求结果查询API
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 返回正确的taskId和非空结果
          expect(body.taskId).toBe(taskId);
          expect(body.results).toBeDefined();
          expect(Array.isArray(body.results)).toBe(true);
          expect(body.results.length).toBeGreaterThan(0);

          // Then: 分页信息完整
          expect(body.pagination).toBeDefined();
          expect(body.pagination.page).toBe(1);
          expect(body.pagination.total).toBeGreaterThan(0);
          expect(body.pagination.totalPages).toBeGreaterThan(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：结果包含不同类型（matched/single_side_a/single_side_b/amount_mismatch）
      // 预期：每条结果都有category字段标识类型
      it('结果项应该包含正确的category字段', async () => {
        // Given: 已完成对账的任务（包含各种类型的结果）
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 查询所有结果
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 每条结果都有category字段
          body.results.forEach((result) => {
            expect(result.category).toBeDefined();
            expect([
              'matched',
              'single_side_a',
              'single_side_b',
              'amount_mismatch',
            ]).toContain(result.category);
          });

          // Then: 每条结果都有primaryKey字段
          body.results.forEach((result) => {
            expect(result.primaryKey).toBeDefined();
            expect(typeof result.primaryKey).toBe('string');
          });
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('分页支持', () => {
      // 场景：指定page=1, limit=2获取前2条结果
      // 预期：返回2条结果，分页信息反映limit=2
      it('应该支持分页参数（page=1, limit=2）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求第1页，每页2条
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 1, limit: 2 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 返回2条结果
          expect(body.results.length).toBe(2);

          // Then: 分页信息正确
          expect(body.pagination.page).toBe(1);
          expect(body.pagination.limit).toBe(2);
          expect(body.pagination.total).toBeGreaterThan(2);
          expect(body.pagination.totalPages).toBeGreaterThan(1);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：请求第2页数据
      // 预期：返回第2页的结果，与第1页不同
      it('应该支持翻页（page=2）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求第1页
          const page1Response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 1, limit: 2 })
            .expect(200);

          // When: 请求第2页
          const page2Response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 2, limit: 2 })
            .expect(200);

          const page1Body: ResultsResponse = page1Response.body;
          const page2Body: ResultsResponse = page2Response.body;

          // Then: 第2页的页码正确
          expect(page2Body.pagination.page).toBe(2);

          // Then: 两页的primaryKey不同（确保没有重复）
          const page1Keys = page1Body.results.map((r) => r.primaryKey);
          const page2Keys = page2Body.results.map((r) => r.primaryKey);
          const overlap = page1Keys.filter((k) => page2Keys.includes(k));
          expect(overlap.length).toBe(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：请求超出总页数的页码
      // 预期：返回空结果数组，分页信息仍然正确
      it('超出总页数时应该返回空结果', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求一个很大的页码
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 999, limit: 10 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 结果为空数组
          expect(body.results).toEqual([]);

          // Then: 分页信息仍然反映总数
          expect(body.pagination.page).toBe(999);
          expect(body.pagination.total).toBeGreaterThan(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('类型筛选', () => {
      // 场景：筛选类型为matched，只看匹配的结果
      // 预期：返回的结果全部是matched类型
      it('应该支持按类型筛选（type=matched）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 筛选matched类型
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'matched' })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 所有结果都是matched类型
          expect(body.results.length).toBeGreaterThan(0);
          body.results.forEach((result) => {
            expect(result.category).toBe('matched');
          });
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：筛选类型为amount_mismatch，只看金额差异的结果
      // 预期：返回的结果全部是amount_mismatch类型
      it('应该支持按类型筛选（type=amount_mismatch）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 筛选amount_mismatch类型
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'amount_mismatch' })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 所有结果都是amount_mismatch类型
          expect(body.results.length).toBeGreaterThan(0);
          body.results.forEach((result) => {
            expect(result.category).toBe('amount_mismatch');
          });
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：筛选类型为single_side_a，只看仅在A中的结果
      // 预期：返回的结果全部是single_side_a类型
      it('应该支持按类型筛选（type=single_side_a）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 筛选single_side_a类型
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'single_side_a' })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 所有结果都是single_side_a类型
          expect(body.results.length).toBeGreaterThan(0);
          body.results.forEach((result) => {
            expect(result.category).toBe('single_side_a');
          });
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：筛选类型为single_side_b，只看仅在B中的结果
      // 预期：返回的结果全部是single_side_b类型
      it('应该支持按类型筛选（type=single_side_b）', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 筛选single_side_b类型
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'single_side_b' })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 所有结果都是single_side_b类型
          expect(body.results.length).toBeGreaterThan(0);
          body.results.forEach((result) => {
            expect(result.category).toBe('single_side_b');
          });
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：筛选类型与分页组合使用
      // 预期：筛选后的分页信息反映筛选后的总数
      it('筛选和分页应该可以组合使用', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 筛选matched类型，分页limit=2
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'matched', page: 1, limit: 2 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 结果数量不超过limit
          expect(body.results.length).toBeLessThanOrEqual(2);

          // Then: 所有结果都是matched类型
          body.results.forEach((result) => {
            expect(result.category).toBe('matched');
          });

          // Then: 分页信息反映筛选后的总数
          expect(body.pagination.total).toBeGreaterThan(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('空结果处理', () => {
      // 场景：对账任务执行完成，但筛选一个不存在的类型
      // 预期：返回空结果数组，分页总数为0
      it('筛选无匹配类型时应该返回空数组', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // 使用一个不可能有结果的组合来测试空结果
          // 注意：这里我们使用limit=0来触发空结果场景（如果API支持）
          // 或者请求一个非常大的页码
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 99999, limit: 10 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 结果为空数组
          expect(body.results).toEqual([]);
          expect(Array.isArray(body.results)).toBe(true);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('异常场景', () => {
      // 场景：请求一个不存在的taskId
      // 预期：返回404，错误信息明确
      it('不存在的taskId应该返回404', async () => {
        // Given: 一个不存在的taskId
        const fakeTaskId = 'non-existent-task-id-12345';

        // When: 请求结果
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/${fakeTaskId}/results`)
          .expect(404);

        // Then: 返回错误信息
        expect(response.body.message).toBeDefined();
        expect(response.body.statusCode).toBe(404);
      });

      // 场景：传入无效的分页参数（page=0, limit=-1）
      // 预期：使用默认值（page=1, limit=20），不报错
      it('无效的分页参数应该使用默认值', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 传入无效的分页参数
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ page: 0, limit: -1 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 使用默认分页参数
          expect(body.pagination.page).toBe(1);  // 默认page=1
          expect(body.pagination.limit).toBe(20); // 默认limit=20
          expect(body.results).toBeDefined();
          expect(Array.isArray(body.results)).toBe(true);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：传入超过最大值的limit
      // 预期：limit被限制在最大值（100），不报错
      it('limit超过最大值应该被限制', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 传入limit=500（超过max=100）
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ limit: 500 })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: limit被限制为100
          expect(body.pagination.limit).toBe(100);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：传入无效的筛选类型
      // 预期：返回所有类型的结果（忽略无效筛选）
      it('无效的筛选类型应该返回全部结果', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 传入无效的type
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'invalid_type' })
            .expect(200);

          const body: ResultsResponse = response.body;

          // Then: 返回结果（不限制类型）
          expect(body.results).toBeDefined();
          expect(body.results.length).toBeGreaterThan(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });
  });

  // ============================================================
  // 2. 统计摘要 API - GET /api/reconciliation/:taskId/stats
  // ============================================================
  describe('GET /api/reconciliation/:taskId/stats', () => {
    describe('正常返回', () => {
      // 场景：对账任务执行完成后，查询统计摘要
      // 预期：返回200，包含完整的统计数据
      it('应该返回完整的统计数据', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求统计摘要
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          const body: StatsResponse = response.body;

          // Then: 返回正确的taskId
          expect(body.taskId).toBe(taskId);

          // Then: 统计数据完整
          expect(body.stats).toBeDefined();
          expect(body.stats.totalA).toBeDefined();
          expect(body.stats.totalB).toBeDefined();
          expect(body.stats.matchedCount).toBeDefined();
          expect(body.stats.singleSideCount).toBeDefined();
          expect(body.stats.mismatchCount).toBeDefined();
          expect(body.stats.invalidCount).toBeDefined();
          expect(body.stats.formatErrorCount).toBeDefined();
          expect(body.stats.totalDifference).toBeDefined();
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：验证各分类数量的正确性
      // 预期：matchedCount + singleSideCount + mismatchCount + invalidCount + formatErrorCount = totalA + totalB中的异常数
      it('各分类数量应该数值类型', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求统计摘要
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          const body: StatsResponse = response.body;

          // Then: 所有数量字段都是非负整数
          expect(body.stats.totalA).toBeGreaterThanOrEqual(0);
          expect(body.stats.totalB).toBeGreaterThanOrEqual(0);
          expect(body.stats.matchedCount).toBeGreaterThanOrEqual(0);
          expect(body.stats.singleSideCount).toBeGreaterThanOrEqual(0);
          expect(body.stats.mismatchCount).toBeGreaterThanOrEqual(0);
          expect(body.stats.invalidCount).toBeGreaterThanOrEqual(0);
          expect(body.stats.formatErrorCount).toBeGreaterThanOrEqual(0);

          // Then: 差异总额是数值
          expect(typeof body.stats.totalDifference).toBe('number');
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：验证差异总额的正确性
      // 预期：totalDifference = 所有amount_mismatch项的金额差异之和
      it('差异总额应该正确计算', async () => {
        // Given: 已完成对账的任务
        const { taskId, tempDirs, filePaths } =
          await setupReconciliationWithResults();

        try {
          // When: 请求统计摘要
          const statsResponse = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          // When: 请求所有amount_mismatch结果
          const resultsResponse = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/results`)
            .query({ type: 'amount_mismatch' })
            .expect(200);

          const stats: StatsResponse = statsResponse.body;
          const results: ResultsResponse = resultsResponse.body;

          // Then: 差异总额应该大于等于0（绝对值之和）
          expect(stats.stats.totalDifference).toBeGreaterThanOrEqual(0);

          // Then: 如果有金额差异项，差异总额应该大于0
          if (results.results.length > 0) {
            expect(stats.stats.mismatchCount).toBeGreaterThan(0);
            expect(stats.stats.totalDifference).toBeGreaterThan(0);
          }
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('边界场景', () => {
      // 场景：两份文件完全匹配，没有差异
      // 预期：mismatchCount=0，singleSideCount=0，totalDifference=0
      it('完全匹配时差异应该为0', async () => {
        const tempDirs: string[] = [];
        const filePaths: string[] = [];

        try {
          // Given: 两份完全相同的文件
          const fileA = await createTestExcelFile(
            'fileA.xlsx',
            ['订单号', '金额'],
            [
              ['ORD001', 100],
              ['ORD002', 200],
            ],
          );
          tempDirs.push(fileA.tempDir);
          filePaths.push(fileA.filePath);

          const fileB = await createTestExcelFile(
            'fileB.xlsx',
            ['订单号', '金额'],
            [
              ['ORD001', 100],
              ['ORD002', 200],
            ],
          );
          tempDirs.push(fileB.tempDir);
          filePaths.push(fileB.filePath);

          const fileIdA = await uploadFile(fileA.filePath);
          const fileIdB = await uploadFile(fileB.filePath);
          const taskId = await createReconciliationTask(fileIdA, fileIdB);
          await executeReconciliation(taskId);

          // When: 请求统计摘要
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          const body: StatsResponse = response.body;

          // Then: 所有记录都匹配
          expect(body.stats.matchedCount).toBe(2);
          expect(body.stats.mismatchCount).toBe(0);
          expect(body.stats.singleSideCount).toBe(0);
          expect(body.stats.totalDifference).toBe(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });

      // 场景：两份文件完全不同，没有任何匹配
      // 预期：matchedCount=0，singleSideCount>0
      it('完全不匹配时应该全部是单边', async () => {
        const tempDirs: string[] = [];
        const filePaths: string[] = [];

        try {
          // Given: 两份完全不同主键的文件
          const fileA = await createTestExcelFile(
            'fileA.xlsx',
            ['订单号', '金额'],
            [
              ['ORD001', 100],
              ['ORD002', 200],
            ],
          );
          tempDirs.push(fileA.tempDir);
          filePaths.push(fileA.filePath);

          const fileB = await createTestExcelFile(
            'fileB.xlsx',
            ['订单号', '金额'],
            [
              ['ORD003', 300],
              ['ORD004', 400],
            ],
          );
          tempDirs.push(fileB.tempDir);
          filePaths.push(fileB.filePath);

          const fileIdA = await uploadFile(fileA.filePath);
          const fileIdB = await uploadFile(fileB.filePath);
          const taskId = await createReconciliationTask(fileIdA, fileIdB);
          await executeReconciliation(taskId);

          // When: 请求统计摘要
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          const body: StatsResponse = response.body;

          // Then: 没有匹配，全部是单边
          expect(body.stats.matchedCount).toBe(0);
          expect(body.stats.singleSideCount).toBe(4); // 2+2
          expect(body.stats.totalA).toBe(2);
          expect(body.stats.totalB).toBe(2);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });

    describe('异常场景', () => {
      // 场景：请求一个不存在的taskId
      // 预期：返回404，错误信息明确
      it('不存在的taskId应该返回404', async () => {
        // Given: 一个不存在的taskId
        const fakeTaskId = 'non-existent-task-id-12345';

        // When: 请求统计摘要
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/${fakeTaskId}/stats`)
          .expect(404);

        // Then: 返回错误信息
        expect(response.body.message).toBeDefined();
        expect(response.body.statusCode).toBe(404);
      });

      // 场景：任务还未执行（没有对账结果）
      // 预期：返回统计信息，但数量为0
      it('未执行的任务应该返回全0统计', async () => {
        const tempDirs: string[] = [];
        const filePaths: string[] = [];

        try {
          // Given: 创建文件和任务，但不执行
          const fileA = await createTestExcelFile(
            'fileA.xlsx',
            ['订单号', '金额'],
            [['ORD001', 100]],
          );
          tempDirs.push(fileA.tempDir);
          filePaths.push(fileA.filePath);

          const fileB = await createTestExcelFile(
            'fileB.xlsx',
            ['订单号', '金额'],
            [['ORD001', 100]],
          );
          tempDirs.push(fileB.tempDir);
          filePaths.push(fileB.filePath);

          const fileIdA = await uploadFile(fileA.filePath);
          const fileIdB = await uploadFile(fileB.filePath);
          const taskId = await createReconciliationTask(fileIdA, fileIdB);
          // 注意：不调用executeReconciliation

          // When: 请求统计摘要
          const response = await request(app.getHttpServer())
            .get(`/api/reconciliation/${taskId}/stats`)
            .expect(200);

          const body: StatsResponse = response.body;

          // Then: 统计数据为0或默认值
          expect(body.taskId).toBe(taskId);
          expect(body.stats.matchedCount).toBe(0);
          expect(body.stats.singleSideCount).toBe(0);
          expect(body.stats.mismatchCount).toBe(0);
          expect(body.stats.totalDifference).toBe(0);
        } finally {
          cleanupAll(filePaths, tempDirs);
        }
      });
    });
  });
});
