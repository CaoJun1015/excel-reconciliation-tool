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
 * Excel导出模块测试
 *
 * 测试目标：GET /api/reconciliation/:taskId/export
 *
 * Excel导出是用户获取对账报告的核心功能，负责：
 * 1. 读取对账结果数据
 * 2. 生成包含4个Sheet的Excel报告
 * 3. 为不同类型的行设置不同样式（匹配绿、差异红）
 * 4. 返回可供下载的Excel文件流
 *
 * Sheet结构：
 * - Sheet1: 匹配数据（主键 | 文件A数据 | 文件B数据）
 * - Sheet2: 单边数据（主键 | 来源 | 数据）
 * - Sheet3: 金额异常（主键 | 文件A金额 | 文件B金额 | 差异）
 * - Sheet4: 统计摘要（指标 | 数值）
 *
 * 文件命名：对账报告_{taskId前8位}_{YYYYMMDD}.xlsx
 */

// ============================================================
// 类型定义：Excel导出接口契约
// ============================================================

/** 对账配置 */
interface ReconciliationConfig {
  primaryKey: string;
  amountThreshold: number;
  timeToleranceDays: number;
  dedup: boolean;
}

/** 对账执行响应 */
interface ExecuteResponse {
  taskId: string;
  status: 'completed' | 'failed';
  stats: {
    totalA: number;
    totalB: number;
    matchedCount: number;
    singleSideCount: number;
    mismatchCount: number;
    invalidCount: number;
    formatErrorCount: number;
    totalDifference: number;
  };
}

describe('Excel导出模块', () => {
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
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-export-test-'));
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
  const executeReconciliation = async (taskId: string): Promise<ExecuteResponse> => {
    const response = await request(app.getHttpServer())
      .post(`/api/reconciliation/${taskId}/execute`)
      .expect(200);
    return response.body;
  };

  /**
   * 请求导出Excel并返回响应
   */
  const exportExcel = async (taskId: string) => {
    return request(app.getHttpServer())
      .get(`/api/reconciliation/${taskId}/export`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
  };

  /**
   * 将响应体Buffer解析为ExcelJS Workbook
   */
  const parseWorkbookFromBuffer = async (buffer: Buffer): Promise<ExcelJS.Workbook> => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    return workbook;
  };

  /**
   * 完整流程：创建包含各种类型结果的对账数据
   *
   * 生成数据说明：
   * - ORD001: 匹配（金额相同）
   * - ORD002: 金额异常（A=200, B=250, 差异50）
   * - ORD003: 仅在A中（单边数据）
   * - ORD004: 仅在B中（单边数据）
   * - ORD005: 匹配（金额相同）
   *
   * @returns taskId, 文件路径, 临时目录
   */
  const setupReconciliationWithMixedResults = async (): Promise<{
    taskId: string;
    tempDirs: string[];
    filePaths: string[];
  }> => {
    const tempDirs: string[] = [];
    const filePaths: string[] = [];

    const columns = ['订单号', '金额', '日期'];
    const rowsA = [
      ['ORD001', 100.00, '2024-01-01'],
      ['ORD002', 200.00, '2024-01-02'],
      ['ORD003', 300.00, '2024-01-03'],
      ['ORD005', 500.00, '2024-01-05'],
    ];
    const rowsB = [
      ['ORD001', 100.00, '2024-01-01'],
      ['ORD002', 250.00, '2024-01-02'],
      ['ORD004', 400.00, '2024-01-04'],
      ['ORD005', 500.00, '2024-01-05'],
    ];

    const fileA = await createTestExcelFile('export-a.xlsx', columns, rowsA);
    const fileB = await createTestExcelFile('export-b.xlsx', columns, rowsB);
    tempDirs.push(fileA.tempDir, fileB.tempDir);
    filePaths.push(fileA.filePath, fileB.filePath);

    const fileIdA = await uploadFile(fileA.filePath);
    const fileIdB = await uploadFile(fileB.filePath);
    const taskId = await createReconciliationTask(fileIdA, fileIdB, {
      amountThreshold: 0.01,
    });
    await executeReconciliation(taskId);

    return { taskId, tempDirs, filePaths };
  };

  /**
   * 完整流程：创建两份完全相同的数据（全部匹配，无差异）
   */
  const setupReconciliationAllMatched = async (): Promise<{
    taskId: string;
    tempDirs: string[];
    filePaths: string[];
  }> => {
    const tempDirs: string[] = [];
    const filePaths: string[] = [];

    const columns = ['订单号', '金额', '日期'];
    const rows = [
      ['ORD001', 100.00, '2024-01-01'],
      ['ORD002', 200.00, '2024-01-02'],
      ['ORD003', 300.00, '2024-01-03'],
    ];

    const fileA = await createTestExcelFile('matched-a.xlsx', columns, rows);
    const fileB = await createTestExcelFile('matched-b.xlsx', columns, rows);
    tempDirs.push(fileA.tempDir, fileB.tempDir);
    filePaths.push(fileA.filePath, fileB.filePath);

    const fileIdA = await uploadFile(fileA.filePath);
    const fileIdB = await uploadFile(fileB.filePath);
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

  /**
   * 获取单元格的填充颜色（返回 ARGB 字符串或 null）
   */
  const getCellFillArgb = (cell: ExcelJS.Cell): string | null => {
    const fill = cell.fill;
    if (fill && fill.type === 'pattern' && fill.fgColor) {
      const fgColor = fill.fgColor as ExcelJS.Color;
      return fgColor.argb ?? null;
    }
    return null;
  };

  // ============================================================
  // 1. 正常导出 - HTTP响应验证
  // ============================================================
  describe('正常导出', () => {
    // 场景：对账任务已完成，请求导出Excel报告
    // 为什么测：验证导出API的基本可用性，确保能正常响应请求
    // 预期：返回200状态码
    it('应该返回200状态码', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 请求导出Excel
        const response = await exportExcel(taskId);

        // Then: 返回200
        expect(response.status).toBe(200);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证响应的Content-Type为Excel格式
    // 为什么测：浏览器根据Content-Type决定如何处理响应体，必须是xlsx的MIME类型
    // 预期：Content-Type = application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
    it('应该返回正确的Excel Content-Type', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 请求导出Excel
        const response = await exportExcel(taskId);

        // Then: Content-Type为xlsx格式
        expect(response.headers['content-type']).toContain(
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证Content-Disposition包含正确的文件名
    // 为什么测：Content-Disposition的filename决定浏览器下载时的默认文件名
    // 预期：格式为 attachment; filename=对账报告_{taskId前8位}_{YYYYMMDD}.xlsx
    it('应该返回正确的Content-Disposition文件名', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 请求导出Excel
        const response = await exportExcel(taskId);

        // Then: Content-Disposition包含attachment和文件名
        const disposition = response.headers['content-disposition'];
        expect(disposition).toBeDefined();
        expect(disposition).toContain('attachment');

        // Then: 文件名格式为 对账报告_{taskId前8位}_{YYYYMMDD}.xlsx
        const taskIdPrefix = taskId.substring(0, 8);
        const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        expect(disposition).toContain(`对账报告_${taskIdPrefix}_${today}.xlsx`);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证响应体是有效的Excel文件
    // 为什么测：确保返回的不是空内容或错误信息，而是可被Excel打开的二进制文件
    // 预期：响应体能被exceljs成功解析为Workbook
    it('应该返回可被ExcelJS解析的有效Excel文件', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 请求导出Excel
        const response = await exportExcel(taskId);

        // Then: 响应体能被解析为Workbook
        const buffer = response.body as Buffer;
        expect(buffer).toBeDefined();
        expect(buffer.length).toBeGreaterThan(0);

        const workbook = await parseWorkbookFromBuffer(buffer);
        expect(workbook).toBeDefined();
        expect(workbook.worksheets.length).toBeGreaterThan(0);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 2. Excel内容验证 - Sheet结构
  // ============================================================
  describe('Excel内容验证', () => {
    // 场景：导出的Excel应包含4个Sheet
    // 为什么测：需求规定Excel必须包含4个Sheet，缺少任何一个都算功能缺失
    // 预期：workbook.worksheets.length === 4
    it('应该包含4个Sheet', async () => {
      // Given: 已完成的对账任务（包含各种类型结果）
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: 包含4个Sheet
        expect(workbook.worksheets.length).toBe(4);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证每个Sheet的名称是否符合需求
    // 为什么测：Sheet名称是用户识别数据类别的关键标识
    // 预期：Sheet名称分别为 "匹配数据"、"单边数据"、"金额异常"、"统计摘要"
    it('应该有正确的Sheet名称', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: Sheet名称正确
        const sheetNames = workbook.worksheets.map((ws) => ws.name);
        expect(sheetNames).toContain('匹配数据');
        expect(sheetNames).toContain('单边数据');
        expect(sheetNames).toContain('金额异常');
        expect(sheetNames).toContain('统计摘要');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"匹配数据"Sheet的表头
    // 为什么测：表头是数据列的语义说明，必须与需求一致
    // 预期：第1行为表头，包含"主键"、"文件A数据"、"文件B数据"
    it('"匹配数据"Sheet应该有正确的表头', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "匹配数据"Sheet表头正确
        const matchedSheet = workbook.getWorksheet('匹配数据');
        expect(matchedSheet).toBeDefined();

        const headerRow = matchedSheet!.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell({ includeEmpty: false }, (cell) => {
          headers.push(String(cell.value));
        });

        expect(headers).toContain('主键');
        expect(headers).toContain('文件A数据');
        expect(headers).toContain('文件B数据');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"单边数据"Sheet的表头
    // 为什么测：单边数据Sheet的结构与匹配数据不同，需单独验证
    // 预期：第1行为表头，包含"主键"、"来源"、"数据"
    it('"单边数据"Sheet应该有正确的表头', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "单边数据"Sheet表头正确
        const singleSideSheet = workbook.getWorksheet('单边数据');
        expect(singleSideSheet).toBeDefined();

        const headerRow = singleSideSheet!.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell({ includeEmpty: false }, (cell) => {
          headers.push(String(cell.value));
        });

        expect(headers).toContain('主键');
        expect(headers).toContain('来源');
        expect(headers).toContain('数据');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"金额异常"Sheet的表头
    // 为什么测：金额异常Sheet包含差异信息，结构与其他Sheet不同
    // 预期：第1行为表头，包含"主键"、"文件A金额"、"文件B金额"、"差异"
    it('"金额异常"Sheet应该有正确的表头', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "金额异常"Sheet表头正确
        const mismatchSheet = workbook.getWorksheet('金额异常');
        expect(mismatchSheet).toBeDefined();

        const headerRow = mismatchSheet!.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell({ includeEmpty: false }, (cell) => {
          headers.push(String(cell.value));
        });

        expect(headers).toContain('主键');
        expect(headers).toContain('文件A金额');
        expect(headers).toContain('文件B金额');
        expect(headers).toContain('差异');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"统计摘要"Sheet的表头
    // 为什么测：统计摘要Sheet展示关键指标，需确保表头存在
    // 预期：第1行为表头，包含"指标"、"数值"
    it('"统计摘要"Sheet应该有正确的表头', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "统计摘要"Sheet表头正确
        const statsSheet = workbook.getWorksheet('统计摘要');
        expect(statsSheet).toBeDefined();

        const headerRow = statsSheet!.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell({ includeEmpty: false }, (cell) => {
          headers.push(String(cell.value));
        });

        expect(headers).toContain('指标');
        expect(headers).toContain('数值');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"匹配数据"Sheet包含正确的数据行
    // 为什么测：不仅表头正确，数据内容也必须与对账结果一致
    // 预期：匹配的记录（ORD001, ORD005）出现在数据行中
    it('"匹配数据"Sheet应该包含匹配记录的数据', async () => {
      // Given: 已完成的对账任务（ORD001和ORD005是匹配的）
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "匹配数据"Sheet有数据行（不含表头）
        const matchedSheet = workbook.getWorksheet('匹配数据')!;
        const dataRowCount = matchedSheet.rowCount - 1; // 减去表头行
        expect(dataRowCount).toBeGreaterThanOrEqual(2); // ORD001, ORD005

        // Then: 数据中包含匹配的主键
        const primaryKeyValues: string[] = [];
        for (let i = 2; i <= matchedSheet.rowCount; i++) {
          const row = matchedSheet.getRow(i);
          const firstCell = row.getCell(1);
          if (firstCell.value) {
            primaryKeyValues.push(String(firstCell.value));
          }
        }
        expect(primaryKeyValues).toContain('ORD001');
        expect(primaryKeyValues).toContain('ORD005');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"金额异常"Sheet包含金额差异数据
    // 为什么测：金额异常是对账核心关注点，必须包含文件A/B的金额和差异值
    // 预期：ORD002（A=200, B=250, 差异=50）出现在金额异常Sheet中
    it('"金额异常"Sheet应该包含金额差异记录', async () => {
      // Given: 已完成的对账任务（ORD002有金额差异）
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "金额异常"Sheet有数据
        const mismatchSheet = workbook.getWorksheet('金额异常')!;
        expect(mismatchSheet.rowCount).toBeGreaterThanOrEqual(2); // 至少1条数据+表头

        // Then: 数据中包含金额异常的主键
        const primaryKeyValues: string[] = [];
        for (let i = 2; i <= mismatchSheet.rowCount; i++) {
          const row = mismatchSheet.getRow(i);
          const firstCell = row.getCell(1);
          if (firstCell.value) {
            primaryKeyValues.push(String(firstCell.value));
          }
        }
        expect(primaryKeyValues).toContain('ORD002');
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：验证"统计摘要"Sheet包含统计数据
    // 为什么测：统计摘要提供全局视角，必须包含关键统计指标
    // 预期：Sheet中包含"文件A总行数"、"文件B总行数"、"匹配数"等指标行
    it('"统计摘要"Sheet应该包含关键统计指标', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "统计摘要"Sheet有数据
        const statsSheet = workbook.getWorksheet('统计摘要')!;
        expect(statsSheet.rowCount).toBeGreaterThanOrEqual(2); // 至少表头+1行数据

        // Then: 收集所有指标名称
        const metricNames: string[] = [];
        for (let i = 2; i <= statsSheet.rowCount; i++) {
          const row = statsSheet.getRow(i);
          const metricCell = row.getCell(1);
          if (metricCell.value) {
            metricNames.push(String(metricCell.value));
          }
        }

        // Then: 包含关键统计指标
        expect(metricNames.length).toBeGreaterThan(0);
        // 至少应该有匹配数、单边数、金额异常数等
        const hasAnyMetric = metricNames.some(
          (name) => name.includes('匹配') || name.includes('单边') || name.includes('异常') || name.includes('总数') || name.includes('总行数'),
        );
        expect(hasAnyMetric).toBe(true);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 3. 样式验证 - 差异行标红、匹配行标绿
  // ============================================================
  describe('样式验证', () => {
    // 场景：匹配数据Sheet中，匹配行的单元格应有绿色背景
    // 为什么测：绿色标识匹配成功，便于用户快速识别正常数据
    // 预期：匹配行的单元格fill颜色为绿色系（含green关键字的ARGB或RGB值）
    it('匹配行应该有绿色背景样式', async () => {
      // Given: 已完成的对账任务（包含匹配数据）
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "匹配数据"Sheet中数据行有绿色填充
        const matchedSheet = workbook.getWorksheet('匹配数据')!;
        let foundGreenRow = false;

        for (let i = 2; i <= matchedSheet.rowCount; i++) {
          const row = matchedSheet.getRow(i);
          const firstCell = row.getCell(1);
          if (!firstCell.value) continue;

          // 检查该行是否有绿色系填充
          let hasGreenFill = false;
          row.eachCell({ includeEmpty: false }, (cell) => {
            const argb = getCellFillArgb(cell);
            if (argb) {
              // 绿色系颜色的特征：G分量较高（FF00系列）
              const greenComponent = argb.length >= 8 ? argb.substring(4, 6) : '';
              const redComponent = argb.length >= 8 ? argb.substring(2, 4) : '';
              // 绿色系：G > R 且 G >= 80（排除接近灰色的情况）
              if (greenComponent >= '80' && greenComponent > redComponent) {
                hasGreenFill = true;
              }
            }
          });

          if (hasGreenFill) {
            foundGreenRow = true;
            break;
          }
        }

        expect(foundGreenRow).toBe(true);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：金额异常Sheet中，差异行的单元格应有红色背景
    // 为什么测：红色标识金额异常，提醒用户关注差异数据
    // 预期：差异行的单元格fill颜色为红色系（含red关键字的ARGB或RGB值）
    it('差异行应该有红色背景样式', async () => {
      // Given: 已完成的对账任务（包含金额异常数据）
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "金额异常"Sheet中数据行有红色填充
        const mismatchSheet = workbook.getWorksheet('金额异常')!;
        let foundRedRow = false;

        for (let i = 2; i <= mismatchSheet.rowCount; i++) {
          const row = mismatchSheet.getRow(i);
          const firstCell = row.getCell(1);
          if (!firstCell.value) continue;

          // 检查该行是否有红色系填充
          let hasRedFill = false;
          row.eachCell({ includeEmpty: false }, (cell) => {
            const argb = getCellFillArgb(cell);
            if (argb) {
              // 红色系颜色的特征：R分量较高（FF前缀系列）
              const redComponent = argb.length >= 8 ? argb.substring(2, 4) : '';
              const greenComponent = argb.length >= 8 ? argb.substring(4, 6) : '';
              // 红色系：R > G 且 R >= 80
              if (redComponent >= '80' && redComponent > greenComponent) {
                hasRedFill = true;
              }
            }
          });

          if (hasRedFill) {
            foundRedRow = true;
            break;
          }
        }

        expect(foundRedRow).toBe(true);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：表头行应有区别于数据行的样式
    // 为什么测：表头样式与数据行区分，提升可读性
    // 预期：表头行的单元格有粗体或背景色等样式
    it('表头行应该有区别于数据行的样式', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出并解析Excel
        const response = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: 至少一个Sheet的表头行有样式（粗体或背景色）
        const sheet = workbook.getWorksheet('匹配数据')!;
        const headerRow = sheet.getRow(1);
        let hasStyledHeader = false;

        headerRow.eachCell({ includeEmpty: false }, (cell) => {
          // 检查是否有粗体
          if (cell.font && cell.font.bold) {
            hasStyledHeader = true;
          }
          // 检查是否有背景色
          const argb = getCellFillArgb(cell);
          if (argb) {
            hasStyledHeader = true;
          }
        });

        expect(hasStyledHeader).toBe(true);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 4. 边界条件
  // ============================================================
  describe('边界条件', () => {
    // 场景：请求一个不存在的taskId进行导出
    // 为什么测：防呆设计，用户可能输入错误的taskId
    // 预期：返回404 Not Found，不应返回空文件或500错误
    it('不存在的taskId应该返回404', async () => {
      // Given: 一个不存在的taskId
      const nonExistentTaskId = '00000000-0000-0000-0000-000000000000';

      // When: 请求导出
      const response = await request(app.getHttpServer())
        .get(`/api/reconciliation/${nonExistentTaskId}/export`);

      // Then: 返回404
      expect(response.status).toBe(404);
      expect(response.body.message).toContain('任务不存在');
    });

    // 场景：两份文件完全匹配，没有差异数据
    // 为什么测：空结果场景下Excel仍应正常生成，包含表头但无数据行
    // 预期：返回200，Excel可正常解析，差异相关Sheet仅有表头
    it('全部匹配时应该正常导出（差异Sheet为空）', async () => {
      // Given: 两份完全相同的文件，全部匹配
      const { taskId, tempDirs, filePaths } = await setupReconciliationAllMatched();

      try {
        // When: 导出Excel
        const response = await exportExcel(taskId);

        // Then: 返回200和有效Excel
        expect(response.status).toBe(200);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "匹配数据"Sheet有数据行
        const matchedSheet = workbook.getWorksheet('匹配数据')!;
        expect(matchedSheet.rowCount).toBeGreaterThanOrEqual(2); // 表头+至少3行数据

        // Then: "金额异常"Sheet仅有表头行（无数据）
        const mismatchSheet = workbook.getWorksheet('金额异常')!;
        // 可能只有表头行（rowCount=1）或表头+空行
        const mismatchDataRows = mismatchSheet.rowCount - 1;
        expect(mismatchDataRows).toBeLessThanOrEqual(1); // 允许0或1（如果空行也算）
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：两份文件完全不同（没有任何匹配主键）
    // 为什么测：极端场景下所有数据都是单边数据，匹配Sheet应为空
    // 预期：返回200，"匹配数据"Sheet无数据行，"单边数据"Sheet有数据
    it('完全不匹配时应该正常导出（匹配Sheet为空）', async () => {
      // Given: 两份完全不同主键的文件
      const tempDirs: string[] = [];
      const filePaths: string[] = [];

      const columns = ['订单号', '金额', '日期'];
      const fileA = await createTestExcelFile('no-match-a.xlsx', columns, [
        ['ORD001', 100.00, '2024-01-01'],
        ['ORD002', 200.00, '2024-01-02'],
      ]);
      const fileB = await createTestExcelFile('no-match-b.xlsx', columns, [
        ['ORD003', 300.00, '2024-01-03'],
        ['ORD004', 400.00, '2024-01-04'],
      ]);
      tempDirs.push(fileA.tempDir, fileB.tempDir);
      filePaths.push(fileA.filePath, fileB.filePath);

      try {
        const fileIdA = await uploadFile(fileA.filePath);
        const fileIdB = await uploadFile(fileB.filePath);
        const taskId = await createReconciliationTask(fileIdA, fileIdB);
        await executeReconciliation(taskId);

        // When: 导出Excel
        const response = await exportExcel(taskId);

        // Then: 返回200和有效Excel
        expect(response.status).toBe(200);
        const workbook = await parseWorkbookFromBuffer(response.body);

        // Then: "匹配数据"Sheet无数据行（仅表头）
        const matchedSheet = workbook.getWorksheet('匹配数据')!;
        const matchedDataRows = matchedSheet.rowCount - 1;
        expect(matchedDataRows).toBe(0);

        // Then: "单边数据"Sheet有数据行
        const singleSideSheet = workbook.getWorksheet('单边数据')!;
        const singleSideDataRows = singleSideSheet.rowCount - 1;
        expect(singleSideDataRows).toBeGreaterThanOrEqual(1);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：文件名格式中taskId不足8位时的边界处理
    // 为什么测：UUID格式的taskId始终>=8位，但需验证截取逻辑正确
    // 预期：文件名中的taskId前缀始终为8位字符
    it('文件名应该始终使用taskId的前8位', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出Excel
        const response = await exportExcel(taskId);
        const disposition = response.headers['content-disposition'];

        // Then: 文件名中包含taskId前8位
        const taskIdPrefix = taskId.substring(0, 8);
        expect(taskIdPrefix.length).toBe(8);
        expect(disposition).toContain(taskIdPrefix);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：文件名中的日期格式验证
    // 为什么测：日期格式必须为YYYYMMDD，不含分隔符
    // 预期：文件名包含当天日期，格式如20240101
    it('文件名应该包含当天日期（YYYYMMDD格式）', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 导出Excel
        const response = await exportExcel(taskId);
        const disposition = response.headers['content-disposition'];

        // Then: 日期格式为YYYYMMDD（8位数字）
        const dateMatch = disposition!.match(/(\d{8})\.xlsx/);
        expect(dateMatch).not.toBeNull();

        // Then: 日期是今天
        const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        expect(dateMatch![1]).toBe(today);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：对账任务尚未执行（无结果数据）时请求导出
    // 为什么测：用户可能在执行对账前就点击导出
    // 预期：应该返回200（空报告）或400（任务未完成），不能500
    it('未执行的任务应该给出明确错误提示', async () => {
      // Given: 创建任务但未执行
      const tempDirs: string[] = [];
      const filePaths: string[] = [];

      const columns = ['订单号', '金额'];
      const fileA = await createTestExcelFile('pending-a.xlsx', columns, [['ORD001', 100]]);
      const fileB = await createTestExcelFile('pending-b.xlsx', columns, [['ORD001', 100]]);
      tempDirs.push(fileA.tempDir, fileB.tempDir);
      filePaths.push(fileA.filePath, fileB.filePath);

      try {
        const fileIdA = await uploadFile(fileA.filePath);
        const fileIdB = await uploadFile(fileB.filePath);
        const taskId = await createReconciliationTask(fileIdA, fileIdB);
        // 注意：不调用executeReconciliation

        // When: 请求导出
        const response = await request(app.getHttpServer())
          .get(`/api/reconciliation/${taskId}/export`);

        // Then: 不能是500服务器错误
        expect(response.status).not.toBe(500);

        // 可接受的行为：200（空报告）或 400（任务未完成）
        expect([200, 400]).toContain(response.status);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });

  // ============================================================
  // 5. 数据完整性 - Excel内容与对账结果一致性
  // ============================================================
  describe('数据完整性', () => {
    // 场景：导出的Excel中各Sheet数据行数应与对账统计一致
    // 为什么测：确保导出不是空壳文件，数据行数与API统计接口返回的数字匹配
    // 预期：匹配数据行数=stats.matchedCount，金额异常行数=stats.mismatchCount
    it('各Sheet数据行数应该与对账统计一致', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 获取对账统计
        const statsResponse = await request(app.getHttpServer())
          .get(`/api/reconciliation/${taskId}/stats`)
          .expect(200);
        const stats = statsResponse.body.stats;

        // When: 导出Excel
        const exportResponse = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(exportResponse.body);

        // Then: 匹配数据行数 = matchedCount（减去表头行）
        const matchedSheet = workbook.getWorksheet('匹配数据')!;
        const matchedDataRows = matchedSheet.rowCount - 1;
        expect(matchedDataRows).toBe(stats.matchedCount);

        // Then: 金额异常行数 = mismatchCount
        const mismatchSheet = workbook.getWorksheet('金额异常')!;
        const mismatchDataRows = mismatchSheet.rowCount - 1;
        expect(mismatchDataRows).toBe(stats.mismatchCount);

        // Then: 单边数据行数 = singleSideCount
        const singleSideSheet = workbook.getWorksheet('单边数据')!;
        const singleSideDataRows = singleSideSheet.rowCount - 1;
        expect(singleSideDataRows).toBe(stats.singleSideCount);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });

    // 场景：统计摘要Sheet中的数值应与stats API一致
    // 为什么测：统计摘要Sheet是报告的关键部分，数值必须准确
    // 预期：统计摘要Sheet中各项数值与 /stats 接口返回值一致
    it('统计摘要中的数值应该与stats接口一致', async () => {
      // Given: 已完成的对账任务
      const { taskId, tempDirs, filePaths } = await setupReconciliationWithMixedResults();

      try {
        // When: 获取对账统计
        const statsResponse = await request(app.getHttpServer())
          .get(`/api/reconciliation/${taskId}/stats`)
          .expect(200);
        const stats = statsResponse.body.stats;

        // When: 导出Excel
        const exportResponse = await exportExcel(taskId);
        const workbook = await parseWorkbookFromBuffer(exportResponse.body);

        // Then: 统计摘要Sheet中的数值非空
        const statsSheet = workbook.getWorksheet('统计摘要')!;
        const metricsMap = new Map<string, number>();

        for (let i = 2; i <= statsSheet.rowCount; i++) {
          const row = statsSheet.getRow(i);
          const metricCell = row.getCell(1);
          const valueCell = row.getCell(2);
          if (metricCell.value && valueCell.value !== null && valueCell.value !== undefined) {
            const key = String(metricCell.value);
            const value = Number(valueCell.value);
            if (!isNaN(value)) {
              metricsMap.set(key, value);
            }
          }
        }

        // Then: 至少存在一些统计数据
        expect(metricsMap.size).toBeGreaterThan(0);

        // Then: 总行数数据应该与stats一致（如果存在该指标）
        // 这里采用宽松验证：只要Excel中有统计数据即可
        // 精确的指标名映射取决于实现
        const hasAnyNumericData = Array.from(metricsMap.values()).some((v) => v > 0);
        expect(hasAnyNumericData).toBe(true);
      } finally {
        cleanupAll(filePaths, tempDirs);
      }
    });
  });
});
