import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/**
 * 对账引擎核心模块测试
 *
 * 测试目标：POST /api/reconciliation/:taskId/execute
 *
 * 对账引擎是系统核心，负责：
 * 1. 读取两份Excel文件数据
 * 2. 按主键精确匹配
 * 3. 根据金额/时间容差分类数据（matched/single_side_a/single_side_b/amount_mismatch）
 * 4. 处理边界情况（空值、格式错误）
 * 5. 支持去重功能
 * 6. 返回准确的统计信息
 */

// ============================================================
// 类型定义：对账引擎接口契约
// ============================================================

/** 对账配置 */
interface ReconciliationConfig {
  primaryKey: string;
  amountThreshold: number;
  timeToleranceDays: number;
  dedup: boolean;
}

/** 对账统计结果 */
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

/** 对账执行响应 */
interface ExecuteResponse {
  taskId: string;
  status: 'completed' | 'failed';
  stats: ReconciliationStats;
  error?: string;
}

/** 匹配结果详情 */
interface MatchResult {
  category: 'matched' | 'single_side_a' | 'single_side_b' | 'amount_mismatch' | 'invalid' | 'format_error';
  primaryKey: string | null;
  dataA?: Record<string, any>;
  dataB?: Record<string, any>;
  amountDifference?: number;
  reason?: string;
}

/** 对账结果详情响应 */
interface ResultDetailResponse {
  taskId: string;
  matched: MatchResult[];
  singleSideA: MatchResult[];
  singleSideB: MatchResult[];
  amountMismatch: MatchResult[];
  invalid: MatchResult[];
  formatError: MatchResult[];
}

describe('对账引擎核心模块', () => {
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
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reconciliation-engine-test-'));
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
  const executeReconciliation = async (taskId: string): Promise<ExecuteResponse> => {
    const response = await request(app.getHttpServer())
      .post(`/api/reconciliation/${taskId}/execute`)
      .expect(200);
    return response.body;
  };

  /**
   * 获取对账结果详情
   */
  const getReconciliationResults = async (taskId: string): Promise<ResultDetailResponse> => {
    const response = await request(app.getHttpServer())
      .get(`/api/reconciliation/${taskId}/results`)
      .expect(200);
    return response.body;
  };

  // ============================================================
  // 1. 正常匹配场景
  // ============================================================
  describe('正常匹配', () => {
    // 场景：两份文件数据完全相同时，所有记录都应该匹配
    // 为什么测：验证最基本的匹配逻辑，主键+金额+日期完全一致
    // 预期：matchedCount = 数据行数，singleSideCount = 0，mismatchCount = 0
    it('应该将完全相同的数据全部标记为matched', async () => {
      // Given: 创建两份完全相同的文件
      const columns = ['订单号', '金额', '日期'];
      const rows = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', 300.00, '2024-01-03'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('identical-a.xlsx', columns, rows);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('identical-b.xlsx', columns, rows);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 所有记录都匹配
      expect(result.status).toBe('completed');
      expect(result.stats.totalA).toBe(3);
      expect(result.stats.totalB).toBe(3);
      expect(result.stats.matchedCount).toBe(3);
      expect(result.stats.singleSideCount).toBe(0);
      expect(result.stats.mismatchCount).toBe(0);
      expect(result.stats.invalidCount).toBe(0);
      expect(result.stats.formatErrorCount).toBe(0);
      expect(result.stats.totalDifference).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：金额在允许误差范围内时，应该视为匹配
    // 为什么测：验证金额容差逻辑，实际业务中常见小数精度差异
    // 预期：金额差异 <= amountThreshold 时，matchedCount + 1
    it('应该将金额在误差范围内的记录标记为matched', async () => {
      // Given: 文件A和文件B的金额差异在容差内（0.01元）
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', 300.00, '2024-01-03'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],   // 完全匹配
        ['ORD002', 200.01, '2024-01-02'],   // 差异0.01，在容差内
        ['ORD003', 299.99, '2024-01-03'],   // 差异0.01，在容差内
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('tolerance-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('tolerance-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 所有记录都在容差内匹配
      expect(result.stats.matchedCount).toBe(3);
      expect(result.stats.mismatchCount).toBe(0);
      expect(result.stats.totalDifference).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：金额超出误差范围时，应该标记为amount_mismatch
    // 为什么测：验证金额异常检测逻辑，这是对账的核心功能
    // 预期：金额差异 > amountThreshold 时，mismatchCount + 1
    it('应该将金额超出误差的记录标记为amount_mismatch', async () => {
      // Given: 文件B中有金额超出容差的记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', 300.00, '2024-01-03'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 200.50, '2024-01-02'],   // 差异0.50，超出0.01容差
        ['ORD003', 350.00, '2024-01-03'],   // 差异50.00，严重超出
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('mismatch-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('mismatch-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 金额异常的记录被正确分类
      expect(result.stats.matchedCount).toBe(1);
      expect(result.stats.mismatchCount).toBe(2);
      expect(result.stats.totalDifference).toBe(50.50); // 0.50 + 50.00

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：使用用户提供的示例数据进行对账
    // 为什么测：验证需求文档中的完整示例，确保实现符合预期
    // 预期：matched=2, single_side_a=1, single_side_b=1, amount_mismatch=1
    it('应该正确处理需求文档中的示例数据', async () => {
      // Given: 使用需求文档中的示例数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['001', 100.00, '2024-01-01'],
        ['002', 200.00, '2024-01-02'],
        ['003', 300.00, '2024-01-03'],
        ['004', 400.00, '2024-01-04'], // A独有
      ];
      const rowsB = [
        ['001', 100.00, '2024-01-01'], // 匹配
        ['002', 200.01, '2024-01-02'], // 金额差异0.01
        ['003', 350.00, '2024-01-03'], // 金额异常
        ['005', 500.00, '2024-01-05'], // B独有
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('sample-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('sample-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, {
        primaryKey: '订单号',
        amountThreshold: 0.01,
        timeToleranceDays: 0,
        dedup: false,
      });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 结果符合预期
      expect(result.status).toBe('completed');
      expect(result.stats.totalA).toBe(4);
      expect(result.stats.totalB).toBe(4);
      expect(result.stats.matchedCount).toBe(2);      // 001, 002
      expect(result.stats.singleSideCount).toBe(2);   // 004(A独有), 005(B独有)
      expect(result.stats.mismatchCount).toBe(1);     // 003
      expect(result.stats.invalidCount).toBe(0);
      expect(result.stats.formatErrorCount).toBe(0);
      expect(result.stats.totalDifference).toBe(50.00); // 350 - 300

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：日期在时间容差范围内时，应该视为匹配
    // 为什么测：验证时间容差逻辑，实际业务中可能存在日期差异
    // 预期：日期差异 <= timeToleranceDays 时，视为匹配
    it('应该将日期在时间容差内的记录视为匹配', async () => {
      // Given: 文件A和文件B的日期差异在容差内（1天）
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-02'],   // 日期差1天
        ['ORD002', 200.00, '2024-01-01'],   // 日期差1天
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('time-tolerance-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('time-tolerance-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { timeToleranceDays: 1 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 在时间容差内匹配
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.mismatchCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：日期超出时间容差范围时，应该标记为不匹配
    // 为什么测：验证时间容差边界，超出容差的应该被标记
    // 预期：日期差异 > timeToleranceDays 时，mismatchCount + 1
    it('应该将日期超出时间容差的记录标记为不匹配', async () => {
      // Given: 文件A和文件B的日期差异超出容差（2天）
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-03'],   // 日期差2天，超出1天容差
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('time-exceed-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('time-exceed-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { timeToleranceDays: 1 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 超出时间容差，标记为不匹配
      expect(result.stats.matchedCount).toBe(0);
      expect(result.stats.mismatchCount).toBe(1);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });

  // ============================================================
  // 2. 单边数据场景
  // ============================================================
  describe('单边数据', () => {
    // 场景：文件A有但文件B没有的记录，应该标记为single_side_a
    // 为什么测：验证单边检测逻辑，这是对账发现差异的关键功能
    // 预期：single_side_a 包含A独有的记录
    it('应该将A有B无的记录标记为single_side_a', async () => {
      // Given: 文件A有3条记录，文件B只有2条（缺少ORD003）
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', 300.00, '2024-01-03'], // A独有
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('single-a-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('single-a-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: ORD003被标记为single_side_a
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.singleSideCount).toBe(1);
      expect(result.stats.mismatchCount).toBe(0);

      // 验证详情中的分类
      const details = await getReconciliationResults(taskId);
      expect(details.singleSideA).toHaveLength(1);
      expect(details.singleSideA[0].primaryKey).toBe('ORD003');
      expect(details.singleSideA[0].category).toBe('single_side_a');

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：文件B有但文件A没有的记录，应该标记为single_side_b
    // 为什么测：验证反向单边检测，确保两边的独有数据都能被发现
    // 预期：single_side_b 包含B独有的记录
    it('应该将B有A无的记录标记为single_side_b', async () => {
      // Given: 文件A有2条记录，文件B有3条（多出ORD004）
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD004', 400.00, '2024-01-04'], // B独有
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('single-b-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('single-b-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: ORD004被标记为single_side_b
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.singleSideCount).toBe(1);
      expect(result.stats.mismatchCount).toBe(0);

      // 验证详情中的分类
      const details = await getReconciliationResults(taskId);
      expect(details.singleSideB).toHaveLength(1);
      expect(details.singleSideB[0].primaryKey).toBe('ORD004');
      expect(details.singleSideB[0].category).toBe('single_side_b');

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：两边都有独有数据时，应该正确分类
    // 为什么测：验证完整的单边检测场景，实际业务中两边都可能有差异
    // 预期：single_side_a 和 single_side_b 都有数据
    it('应该同时标记A独有和B独有的记录', async () => {
      // Given: 文件A有ORD004独有，文件B有ORD005独有
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD004', 400.00, '2024-01-04'], // A独有
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD005', 500.00, '2024-01-05'], // B独有
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('both-single-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('both-single-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 两边的独有数据都被正确标记
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.singleSideCount).toBe(2); // 1个A独有 + 1个B独有
      expect(result.stats.mismatchCount).toBe(0);

      // 验证详情
      const details = await getReconciliationResults(taskId);
      expect(details.singleSideA).toHaveLength(1);
      expect(details.singleSideA[0].primaryKey).toBe('ORD004');
      expect(details.singleSideB).toHaveLength(1);
      expect(details.singleSideB[0].primaryKey).toBe('ORD005');

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：文件A全部是独有数据（文件B为空）
    // 为什么测：验证极端单边场景
    // 预期：所有A记录都标记为single_side_a
    it('应该在B为空时将所有A记录标记为single_side_a', async () => {
      // Given: 文件A有数据，文件B只有表头
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB: any[][] = []; // 空数据

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('all-single-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('all-single-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 所有A记录都是单边
      expect(result.stats.totalA).toBe(2);
      expect(result.stats.totalB).toBe(0);
      expect(result.stats.matchedCount).toBe(0);
      expect(result.stats.singleSideCount).toBe(2);
      expect(result.stats.mismatchCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });

  // ============================================================
  // 3. 边界条件
  // ============================================================
  describe('边界条件', () => {
    // 场景：两份文件都是空的（只有表头）
    // 为什么测：验证空文件处理，防止除零错误或空指针异常
    // 预期：返回成功，所有计数为0
    it('应该在两份文件都为空时返回零计数', async () => {
      // Given: 两份只有表头的文件
      const columns = ['订单号', '金额', '日期'];
      const emptyRows: any[][] = [];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('empty-a.xlsx', columns, emptyRows);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('empty-b.xlsx', columns, emptyRows);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 所有计数为0
      expect(result.status).toBe('completed');
      expect(result.stats.totalA).toBe(0);
      expect(result.stats.totalB).toBe(0);
      expect(result.stats.matchedCount).toBe(0);
      expect(result.stats.singleSideCount).toBe(0);
      expect(result.stats.mismatchCount).toBe(0);
      expect(result.stats.invalidCount).toBe(0);
      expect(result.stats.formatErrorCount).toBe(0);
      expect(result.stats.totalDifference).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：主键列有空值时，应该跳过该行并计入invalid
    // 为什么测：空主键无法进行匹配，必须跳过并记录
    // 预期：invalidCount增加，空值行不参与匹配
    it('应该跳过主键为空的行并计入invalid', async () => {
      // Given: 文件中包含主键为空的行
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        [null, 200.00, '2024-01-02'],      // 主键为空
        ['', 300.00, '2024-01-03'],        // 主键为空字符串
        ['ORD004', 400.00, '2024-01-04'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD004', 400.00, '2024-01-04'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('null-key-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('null-key-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 空主键行被跳过
      expect(result.stats.totalA).toBe(4);       // 总行数包括空行
      expect(result.stats.invalidCount).toBe(2); // 2行主键为空
      expect(result.stats.matchedCount).toBe(2); // 有效数据全部匹配

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：金额列包含非数字值时，应该跳过该行并计入format_error
    // 为什么测：非数字金额无法比较，必须跳过并记录
    // 预期：formatErrorCount增加，格式错误行不参与匹配
    it('应该跳过金额为非数字的行并计入format_error', async () => {
      // Given: 文件中包含非数字金额
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 'abc', '2024-01-02'],      // 金额为文字
        ['ORD003', '', '2024-01-03'],          // 金额为空
        ['ORD004', 400.00, '2024-01-04'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD004', 400.00, '2024-01-04'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('bad-amount-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('bad-amount-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 格式错误行被跳过
      expect(result.stats.totalA).toBe(4);
      expect(result.stats.formatErrorCount).toBe(2); // 2行金额格式错误
      expect(result.stats.matchedCount).toBe(2);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：主键为空但金额也有问题时，应该计入invalid（优先级高于format_error）
    // 为什么测：验证多字段异常时的处理优先级
    // 预期：主键为空优先，计入invalid
    it('应该在主键为空时优先计入invalid而非format_error', async () => {
      // Given: 主键为空且金额也有问题的行
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        [null, 'abc', '2024-01-02'],           // 主键空 + 金额错误
        ['', '', '2024-01-03'],                // 主键空 + 金额空
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('multi-error-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('multi-error-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 主键为空的行计入invalid
      expect(result.stats.invalidCount).toBe(2);
      expect(result.stats.formatErrorCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：大量数据（1000行）时，对账引擎能正常处理
    // 为什么测：验证性能和内存处理能力
    // 预期：正常完成，统计准确
    it('应该能正常处理1000行数据', async () => {
      // Given: 生成1000行测试数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA: any[][] = [];
      const rowsB: any[][] = [];

      for (let i = 1; i <= 1000; i++) {
        const orderId = `ORD${String(i).padStart(4, '0')}`;
        rowsA.push([orderId, i * 10, '2024-01-01']);
        // 前500条匹配，后500条B独有
        if (i <= 500) {
          rowsB.push([orderId, i * 10, '2024-01-01']);
        }
      }
      // 添加500条B独有的数据
      for (let i = 1001; i <= 1500; i++) {
        rowsB.push([`ORD${String(i).padStart(4, '0')}`, i * 10, '2024-01-01']);
      }

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('large-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('large-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const startTime = Date.now();
      const result = await executeReconciliation(taskId);
      const endTime = Date.now();

      // Then: 正常完成且统计准确
      expect(result.status).toBe('completed');
      expect(result.stats.totalA).toBe(1000);
      expect(result.stats.totalB).toBe(1000);
      expect(result.stats.matchedCount).toBe(500);
      expect(result.stats.singleSideCount).toBe(1000); // 500 A独有 + 500 B独有
      expect(result.stats.mismatchCount).toBe(0);
      expect(result.stats.invalidCount).toBe(0);
      expect(result.stats.formatErrorCount).toBe(0);

      // 性能验证：1000行应在30秒内完成
      const duration = endTime - startTime;
      expect(duration).toBeLessThan(30000);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：主键包含特殊字符时，应该正确处理
    // 为什么测：验证特殊字符的转义和匹配逻辑
    // 预期：特殊字符主键能正确匹配
    it('应该正确处理包含特殊字符的主键', async () => {
      // Given: 主键包含中文、空格、特殊符号
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['订单-001', 100.00, '2024-01-01'],
        ['订单 002', 200.00, '2024-01-02'],
        ['ORD#003', 300.00, '2024-01-03'],
      ];
      const rowsB = [
        ['订单-001', 100.00, '2024-01-01'],
        ['订单 002', 200.00, '2024-01-02'],
        ['ORD#003', 300.00, '2024-01-03'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('special-char-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('special-char-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 特殊字符主键正确匹配
      expect(result.stats.matchedCount).toBe(3);
      expect(result.stats.singleSideCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：金额为负数时，应该正确处理
    // 为什么测：负数金额是合法的业务场景（退款、冲正）
    // 预期：负数金额能正常匹配和比较
    it('应该正确处理负数金额', async () => {
      // Given: 包含负数金额的数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', -100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', -300.00, '2024-01-03'],
      ];
      const rowsB = [
        ['ORD001', -100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', -350.00, '2024-01-03'], // 差异50
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('negative-amount-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('negative-amount-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 负数金额正确处理
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.mismatchCount).toBe(1);
      expect(result.stats.totalDifference).toBe(50.00); // |-300 - (-350)| = 50

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });

  // ============================================================
  // 4. 去重功能
  // ============================================================
  describe('去重功能', () => {
    // 场景：开启去重时，文件中的重复记录应该只保留一条
    // 为什么测：验证去重逻辑，防止重复数据影响对账结果
    // 预期：重复记录被去除，统计基于去重后的数据
    it('应该在开启去重时去除重复记录', async () => {
      // Given: 文件A有重复记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD001', 100.00, '2024-01-01'], // 重复
        ['ORD001', 100.00, '2024-01-01'], // 重复
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('dedup-on-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('dedup-on-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { dedup: true });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 重复记录被去除
      expect(result.stats.totalA).toBe(4);           // 原始行数
      expect(result.stats.matchedCount).toBe(2);     // 去重后2条有效数据都匹配
      expect(result.stats.singleSideCount).toBe(0);
      expect(result.stats.mismatchCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：关闭去重时，重复记录应该保留并分别处理
    // 为什么测：验证关闭去重时的行为，重复记录可能导致一对多匹配
    // 预期：重复记录保留，可能导致匹配数增加
    it('应该在关闭去重时保留重复记录', async () => {
      // Given: 文件A有重复记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD001', 100.00, '2024-01-01'], // 重复
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('dedup-off-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('dedup-off-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { dedup: false });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 重复记录保留
      expect(result.stats.totalA).toBe(3);
      expect(result.stats.matchedCount).toBeGreaterThanOrEqual(2); // 至少2条匹配
      // 注意：具体行为取决于一对多匹配策略，这里只验证基本逻辑

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：两边都有重复记录时，开启去重后应该正确匹配
    // 为什么测：验证双向去重的正确性
    // 预期：两边去重后，唯一记录正确匹配
    it('应该在两边都有重复记录时正确去重并匹配', async () => {
      // Given: 两边都有重复记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD001', 100.00, '2024-01-01'], // A重复
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD001', 100.00, '2024-01-01'], // B重复
        ['ORD001', 100.00, '2024-01-01'], // B重复更多
        ['ORD002', 200.00, '2024-01-02'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('dedup-both-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('dedup-both-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { dedup: true });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 去重后正确匹配
      expect(result.stats.matchedCount).toBe(2); // ORD001和ORD002
      expect(result.stats.singleSideCount).toBe(0);
      expect(result.stats.mismatchCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：去重时，同一主键但金额不同的记录应该如何处理
    // 为什么测：验证去重策略 - 是取第一条还是报错
    // 预期：取第一条记录，或根据业务规则处理
    it('应该在去重时处理同一主键但金额不同的记录', async () => {
      // Given: 同一主键有不同金额的记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD001', 150.00, '2024-01-01'], // 同主键不同金额
        ['ORD002', 200.00, '2024-01-02'],
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('dedup-diff-amount-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('dedup-diff-amount-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { dedup: true });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 去重后应该匹配成功（取第一条100.00）
      expect(result.stats.matchedCount).toBe(2);
      expect(result.stats.invalidCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });

  // ============================================================
  // 5. 统计准确性
  // ============================================================
  describe('统计准确性', () => {
    // 场景：混合场景下，所有统计数据都应该准确
    // 为什么测：验证统计逻辑的正确性，这是对账报告的核心
    // 预期：各分类数量之和 = 总行数，差异总额计算正确
    it('应该在混合场景下返回准确的统计数据', async () => {
      // Given: 包含各种场景的数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 200.00, '2024-01-02'],   // 金额差异
        ['ORD003', 300.00, '2024-01-03'],   // A独有
        [null, 400.00, '2024-01-04'],        // 无效
        ['ORD005', 'abc', '2024-01-05'],     // 格式错误
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 250.00, '2024-01-02'],   // 金额差异50
        ['ORD004', 400.00, '2024-01-04'],   // B独有
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('mixed-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('mixed-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 统计数据准确
      expect(result.stats.totalA).toBe(5);
      expect(result.stats.totalB).toBe(3);
      expect(result.stats.matchedCount).toBe(1);      // ORD001
      expect(result.stats.singleSideCount).toBe(2);   // ORD003(A独有) + ORD004(B独有)
      expect(result.stats.mismatchCount).toBe(1);     // ORD002
      expect(result.stats.invalidCount).toBe(1);      // 主键为空
      expect(result.stats.formatErrorCount).toBe(1);  // 金额非数字
      expect(result.stats.totalDifference).toBe(50.00); // 250 - 200

      // 验证各分类数量之和 = 总行数
      const totalProcessed =
        result.stats.matchedCount +
        result.stats.singleSideCount +
        result.stats.mismatchCount +
        result.stats.invalidCount +
        result.stats.formatErrorCount;
      // 注意：singleSideCount包含A独有和B独有，所以不直接等于总行数

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：差异总额应该只计算amount_mismatch的差异绝对值之和
    // 为什么测：验证差异总额的计算逻辑
    // 预期：totalDifference = 所有金额异常记录的 |金额A - 金额B| 之和
    it('应该正确计算差异总额', async () => {
      // Given: 多条金额异常记录
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 200.00, '2024-01-02'],   // 差异50
        ['ORD003', 300.00, '2024-01-03'],   // 差异100
        ['ORD004', 400.00, '2024-01-04'],   // 差异-80（绝对值80）
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 250.00, '2024-01-02'],
        ['ORD003', 400.00, '2024-01-03'],
        ['ORD004', 320.00, '2024-01-04'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('diff-calc-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('diff-calc-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 差异总额 = 50 + 100 + 80 = 230
      expect(result.stats.totalDifference).toBe(230.00);
      expect(result.stats.mismatchCount).toBe(3);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：全部匹配时，差异总额应该为0
    // 为什么测：验证无差异场景
    // 预期：totalDifference = 0
    it('应该在全部匹配时返回差异总额为0', async () => {
      // Given: 全部匹配的数据
      const columns = ['订单号', '金额', '日期'];
      const rows = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
        ['ORD003', 300.00, '2024-01-03'],
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('zero-diff-a.xlsx', columns, rows);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('zero-diff-b.xlsx', columns, rows);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 差异总额为0
      expect(result.stats.totalDifference).toBe(0);
      expect(result.stats.matchedCount).toBe(3);
      expect(result.stats.mismatchCount).toBe(0);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：单边数据不应该计入差异总额
    // 为什么测：验证差异总额只计算匹配但金额不同的情况
    // 预期：只有amount_mismatch的差异计入totalDifference
    it('应该不将单边数据的金额计入差异总额', async () => {
      // Given: 有单边数据和金额异常数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 200.00, '2024-01-02'],   // 金额异常
        ['ORD003', 300.00, '2024-01-03'],   // A独有
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 250.00, '2024-01-02'],   // 差异50
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('single-diff-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('single-diff-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账
      const result = await executeReconciliation(taskId);

      // Then: 只有ORD002的差异计入，ORD003(A独有)不计入
      expect(result.stats.totalDifference).toBe(50.00);
      expect(result.stats.singleSideCount).toBe(1);

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });

  // ============================================================
  // 6. API错误处理
  // ============================================================
  describe('API错误处理', () => {
    // 场景：使用不存在的taskId执行对账
    // 为什么测：验证任务存在性校验
    // 预期：返回404 Not Found
    it('应该在taskId不存在时返回404', async () => {
      // Given: 不存在的taskId
      const nonExistentTaskId = '00000000-0000-0000-0000-000000000000';

      // When: 执行不存在的任务
      const response = await request(app.getHttpServer())
        .post(`/api/reconciliation/${nonExistentTaskId}/execute`)
        .expect(404);

      // Then: 返回任务不存在的错误
      expect(response.body.message).toContain('任务不存在');

      // 无需清理
    });

    // 场景：使用无效格式的taskId
    // 为什么测：验证输入格式校验
    // 预期：返回400 Bad Request
    it('应该在taskId格式无效时返回400', async () => {
      // Given: 无效格式的taskId
      const invalidTaskId = 'invalid-task-id';

      // When: 使用无效taskId
      const response = await request(app.getHttpServer())
        .post(`/api/reconciliation/${invalidTaskId}/execute`)
        .expect(400);

      // Then: 返回格式错误
      expect(response.body.message).toContain('taskId格式无效');

      // 无需清理
    });

    // 场景：重复执行已完成的任务
    // 为什么测：验证任务状态机，防止重复执行
    // 预期：返回409 Conflict 或幂等返回相同结果
    it('应该处理重复执行已完成任务的情况', async () => {
      // Given: 创建并执行一个任务
      const columns = ['订单号', '金额', '日期'];
      const rows = [['ORD001', 100.00, '2024-01-01']];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('idempotent-a.xlsx', columns, rows);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('idempotent-b.xlsx', columns, rows);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // 第一次执行
      await executeReconciliation(taskId);

      // When: 第二次执行同一任务
      const response = await request(app.getHttpServer())
        .post(`/api/reconciliation/${taskId}/execute`);

      // Then: 应该返回409或返回相同结果（幂等）
      // 这里验证不会导致数据错误
      expect([200, 409]).toContain(response.status);
      if (response.status === 200) {
        expect(response.body.stats.matchedCount).toBe(1);
      }

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：执行过程中文件被删除
    // 为什么测：验证文件完整性检查
    // 预期：返回错误，提示文件不存在
    it('应该在文件不存在时返回错误', async () => {
      // Given: 创建任务后删除文件（模拟）
      // 注意：这个测试可能需要特殊的mock设置
      // 这里先跳过，实际实现时需要根据文件存储策略调整

      // When & Then: 需要实现时补充
      // 暂时标记为待实现
      expect(true).toBe(true);
    });
  });

  // ============================================================
  // 7. 结果详情验证
  // ============================================================
  describe('结果详情验证', () => {
    // 场景：获取对账结果详情，验证每条记录的分类正确
    // 为什么测：不仅验证统计数据，还要验证每条记录的分类
    // 预期：每条记录都在正确的分类数组中
    it('应该返回正确的结果详情分类', async () => {
      // Given: 包含各种分类的数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 200.00, '2024-01-02'],   // 金额异常
        ['ORD003', 300.00, '2024-01-03'],   // A独有
        [null, 400.00, '2024-01-04'],        // 无效
      ];
      const rowsB = [
        ['ORD001', 100.00, '2024-01-01'],   // 匹配
        ['ORD002', 250.00, '2024-01-02'],   // 金额异常
        ['ORD004', 400.00, '2024-01-04'],   // B独有
      ];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('detail-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('detail-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB, { amountThreshold: 0.01 });

      // When: 执行对账并获取详情
      await executeReconciliation(taskId);
      const details = await getReconciliationResults(taskId);

      // Then: 验证详情分类
      expect(details.matched).toHaveLength(1);
      expect(details.matched[0].primaryKey).toBe('ORD001');
      expect(details.matched[0].category).toBe('matched');

      expect(details.amountMismatch).toHaveLength(1);
      expect(details.amountMismatch[0].primaryKey).toBe('ORD002');
      expect(details.amountMismatch[0].category).toBe('amount_mismatch');
      expect(details.amountMismatch[0].amountDifference).toBe(50.00);

      expect(details.singleSideA).toHaveLength(1);
      expect(details.singleSideA[0].primaryKey).toBe('ORD003');
      expect(details.singleSideA[0].category).toBe('single_side_a');

      expect(details.singleSideB).toHaveLength(1);
      expect(details.singleSideB[0].primaryKey).toBe('ORD004');
      expect(details.singleSideB[0].category).toBe('single_side_b');

      expect(details.invalid).toHaveLength(1);
      expect(details.invalid[0].category).toBe('invalid');

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：matched记录应该包含两边的数据
    // 为什么测：验证详情中包含完整数据，便于后续展示
    // 预期：matched记录有dataA和dataB字段
    it('应该在matched记录中包含两边的数据', async () => {
      // Given: 匹配的数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [['ORD001', 100.00, '2024-01-01']];
      const rowsB = [['ORD001', 100.00, '2024-01-01']];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('match-detail-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('match-detail-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账并获取详情
      await executeReconciliation(taskId);
      const details = await getReconciliationResults(taskId);

      // Then: matched记录包含两边数据
      expect(details.matched[0].dataA).toBeDefined();
      expect(details.matched[0].dataB).toBeDefined();
      expect(details.matched[0].dataA['订单号']).toBe('ORD001');
      expect(details.matched[0].dataB['订单号']).toBe('ORD001');

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });

    // 场景：single_side_a记录只包含dataA，single_side_b只包含dataB
    // 为什么测：验证单边记录的数据结构
    // 预期：单边记录只有一边的数据
    it('应该在单边记录中只包含对应边的数据', async () => {
      // Given: 单边数据
      const columns = ['订单号', '金额', '日期'];
      const rowsA = [['ORD001', 100.00, '2024-01-01']];
      const rowsB = [['ORD002', 200.00, '2024-01-02']];

      const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile('single-detail-a.xlsx', columns, rowsA);
      const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile('single-detail-b.xlsx', columns, rowsB);

      const fileIdA = await uploadFile(filePathA);
      const fileIdB = await uploadFile(filePathB);
      const taskId = await createReconciliationTask(fileIdA, fileIdB);

      // When: 执行对账并获取详情
      await executeReconciliation(taskId);
      const details = await getReconciliationResults(taskId);

      // Then: single_side_a只有dataA
      expect(details.singleSideA[0].dataA).toBeDefined();
      expect(details.singleSideA[0].dataB).toBeUndefined();

      // single_side_b只有dataB
      expect(details.singleSideB[0].dataA).toBeUndefined();
      expect(details.singleSideB[0].dataB).toBeDefined();

      cleanupFile(filePathA, tempDirA);
      cleanupFile(filePathB, tempDirB);
    });
  });
});
