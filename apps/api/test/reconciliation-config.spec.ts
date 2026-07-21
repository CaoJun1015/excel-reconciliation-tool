import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('对账规则配置模块', () => {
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
  // 辅助函数：创建测试用Excel文件
  // ============================================================
  const createTestExcelFile = async (
    fileName: string,
    columns: string[],
    rows: any[][],
  ): Promise<{ filePath: string; tempDir: string }> => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reconciliation-config-test-'));
    const filePath = path.join(tempDir, fileName);
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Sheet1');
    worksheet.addRow(columns);
    rows.forEach((row) => worksheet.addRow(row));
    await workbook.xlsx.writeFile(filePath);
    return { filePath, tempDir };
  };

  const cleanupFile = (filePath: string, tempDir: string) => {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    if (fs.existsSync(tempDir)) fs.rmdirSync(tempDir);
  };

  // 辅助函数：上传文件并获取fileId
  const uploadFile = async (filePath: string): Promise<string> => {
    const response = await request(app.getHttpServer())
      .post('/api/files/upload')
      .attach('file', filePath)
      .expect(200);
    return response.body.fileId;
  };

  // ============================================================
  // 1. 正常配置 - POST /api/reconciliation/configure
  // ============================================================
  describe('POST /api/reconciliation/configure', () => {
    describe('正常配置', () => {
      // 场景：使用有效的参数创建对账任务
      // 预期：返回201，taskId为UUID格式，status为pending，config包含所有配置参数
      it('应该使用有效参数成功创建对账任务', async () => {
        // Given: 上传两份有共有列的Excel文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'valid-config-a.xlsx',
          ['订单号', '金额', '日期'],
          [['ORD001', 100, '2024-01-01']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'valid-config-b.xlsx',
          ['订单号', '金额', '备注'],
          [['ORD001', 100, '已发货']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 提交对账规则配置
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
            amountThreshold: 0.01,
            timeToleranceDays: 1,
            dedup: false,
          })
          .expect(201);

        // Then: 返回任务ID和状态
        expect(response.body.taskId).toBeDefined();
        expect(response.body.taskId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
        expect(response.body.status).toBe('pending');
        expect(response.body.config).toEqual({
          primaryKey: '订单号',
          amountThreshold: 0.01,
          timeToleranceDays: 1,
          dedup: false,
        });

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：使用最小有效参数创建对账任务（只传必填字段）
      // 预期：返回201，可选参数使用默认值
      it('应该在只传必填参数时使用默认值创建任务', async () => {
        // Given: 上传两份文件，只传必填参数
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'minimal-config-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'minimal-config-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 只传必填参数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
          })
          .expect(201);

        // Then: 可选参数使用默认值
        expect(response.body.status).toBe('pending');
        expect(response.body.config.amountThreshold).toBe(0);
        expect(response.body.config.timeToleranceDays).toBe(0);
        expect(response.body.config.dedup).toBe(false);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：使用边界值参数创建对账任务（amountThreshold=0, timeToleranceDays=0）
      // 预期：返回201，边界值参数被正确接受
      it('应该接受边界值参数', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'boundary-config-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'boundary-config-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用边界值参数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
            amountThreshold: 0,
            timeToleranceDays: 0,
            dedup: false,
          })
          .expect(201);

        // Then: 边界值被正确接受
        expect(response.body.config.amountThreshold).toBe(0);
        expect(response.body.config.timeToleranceDays).toBe(0);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：使用最大有效参数创建对账任务（amountThreshold=1, timeToleranceDays=30）
      // 预期：返回201，最大边界值参数被正确接受
      it('应该接受最大边界值参数', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'max-config-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'max-config-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用最大边界值参数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
            amountThreshold: 1,
            timeToleranceDays: 30,
            dedup: true,
          })
          .expect(201);

        // Then: 最大边界值被正确接受
        expect(response.body.config.amountThreshold).toBe(1);
        expect(response.body.config.timeToleranceDays).toBe(30);
        expect(response.body.config.dedup).toBe(true);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });
    });

    // ============================================================
    // 2. 参数校验 - 异常场景
    // ============================================================
    describe('参数校验', () => {
      // 场景：fileIdA不存在
      // 预期：返回404状态码，错误信息提示文件不存在
      // 为什么测：必须验证文件存在才能进行对账，防止引用无效数据
      it('应该在fileIdA不存在时返回404', async () => {
        // Given: 上传文件B，fileIdA使用不存在的ID
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'nonexistent-a-b.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdB = await uploadFile(filePathB);

        // When: 使用不存在的fileIdA
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA: '00000000-0000-0000-0000-000000000000',
            fileIdB,
            primaryKey: 'id',
          })
          .expect(404);

        // Then: 返回文件不存在的错误
        expect(response.body.message).toContain('文件不存在');

        cleanupFile(filePathB, tempDirB);
      });

      // 场景：fileIdB不存在
      // 预期：返回404状态码
      // 为什么测：两个文件都必须存在才能进行对账
      it('应该在fileIdB不存在时返回404', async () => {
        // Given: 上传文件A，fileIdB使用不存在的ID
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'nonexistent-b-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdA = await uploadFile(filePathA);

        // When: 使用不存在的fileIdB
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB: '00000000-0000-0000-0000-000000000000',
            primaryKey: 'id',
          })
          .expect(404);

        // Then: 返回文件不存在的错误
        expect(response.body.message).toContain('文件不存在');

        cleanupFile(filePathA, tempDirA);
      });

      // 场景：fileIdA和fileIdB都不存在
      // 预期：返回404状态码
      it('应该在两个fileId都不存在时返回404', async () => {
        // Given: 两个不存在的fileId
        const nonExistentIdA = '00000000-0000-0000-0000-000000000001';
        const nonExistentIdB = '00000000-0000-0000-0000-000000000002';

        // When: 使用两个不存在的fileId
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA: nonExistentIdA,
            fileIdB: nonExistentIdB,
            primaryKey: 'id',
          })
          .expect(404);

        // Then: 返回文件不存在的错误
        expect(response.body.message).toContain('文件不存在');
      });

      // 场景：primaryKey为空字符串
      // 预期：返回400状态码，错误信息提示主键不能为空
      // 为什么测：主键是对账的核心匹配依据，必须强制要求
      it('应该在primaryKey为空字符串时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'empty-key-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'empty-key-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: primaryKey为空字符串
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '',
          })
          .expect(400);

        // Then: 返回主键不能为空的错误
        expect(response.body.message).toContain('主键不能为空');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：primaryKey为null
      // 预期：返回400状态码
      it('应该在primaryKey为null时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'null-key-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'null-key-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: primaryKey为null
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: null,
          })
          .expect(400);

        // Then: 返回错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：primaryKey不在共有列中
      // 预期：返回400状态码，错误信息提示主键列不存在
      // 为什么测：主键必须是两份文件的共有列，否则无法匹配数据
      it('应该在primaryKey不在共有列中时返回400', async () => {
        // Given: 上传两份文件，共有列是"id"和"value"
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'non-common-key-a.xlsx',
          ['id', 'value', 'extra_a'],
          [[1, 'a', 'x']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'non-common-key-b.xlsx',
          ['id', 'value', 'extra_b'],
          [[1, 'b', 'y']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用不在共有列中的列名作为主键
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '不存在的列',
          })
          .expect(400);

        // Then: 返回主键列不存在的错误
        expect(response.body.message).toContain('主键列不存在');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：amountThreshold超出范围（小于0）
      // 预期：返回400状态码
      // 为什么测：金额误差阈值必须在0-1范围内，负数没有业务意义
      it('应该在amountThreshold小于0时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'negative-threshold-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'negative-threshold-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: amountThreshold为负数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            amountThreshold: -0.01,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：amountThreshold超出范围（大于1）
      // 预期：返回400状态码
      // 为什么测：金额误差阈值上限为1元，超过此范围不符合业务规则
      it('应该在amountThreshold大于1时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'over-threshold-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'over-threshold-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: amountThreshold超过1
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            amountThreshold: 1.01,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：timeToleranceDays超出范围（小于0）
      // 预期：返回400状态码
      // 为什么测：时间容差不能为负数，负数没有业务意义
      it('应该在timeToleranceDays小于0时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'negative-days-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'negative-days-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: timeToleranceDays为负数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            timeToleranceDays: -1,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：timeToleranceDays超出范围（大于30）
      // 预期：返回400状态码
      // 为什么测：时间容差上限为30天，超过此范围不符合业务规则
      it('应该在timeToleranceDays大于30时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'over-days-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'over-days-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: timeToleranceDays超过30
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            timeToleranceDays: 31,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：timeToleranceDays为小数
      // 预期：返回400状态码
      // 为什么测：时间容差必须是整数天，小数没有业务意义
      it('应该在timeToleranceDays为小数时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'decimal-days-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'decimal-days-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: timeToleranceDays为小数
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            timeToleranceDays: 1.5,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：fileIdA不是有效的UUID格式
      // 预期：返回400状态码
      // 为什么测：fileId必须是有效的UUID格式，防止无效输入
      it('应该在fileIdA不是有效UUID时返回400', async () => {
        // Given: 上传文件B
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'invalid-uuid-b.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdB = await uploadFile(filePathB);

        // When: fileIdA不是有效UUID
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA: 'not-a-valid-uuid',
            fileIdB,
            primaryKey: 'id',
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathB, tempDirB);
      });

      // 场景：fileIdB不是有效的UUID格式
      // 预期：返回400状态码
      it('应该在fileIdB不是有效UUID时返回400', async () => {
        // Given: 上传文件A
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'invalid-uuid-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdA = await uploadFile(filePathA);

        // When: fileIdB不是有效UUID
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB: 'not-a-valid-uuid',
            primaryKey: 'id',
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
      });

      // 场景：缺少必填参数fileIdA
      // 预期：返回400状态码
      it('应该在缺少fileIdA时返回400', async () => {
        // Given: 上传文件B
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'missing-field-b.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdB = await uploadFile(filePathB);

        // When: 不传fileIdA
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdB,
            primaryKey: 'id',
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathB, tempDirB);
      });

      // 场景：缺少必填参数fileIdB
      // 预期：返回400状态码
      it('应该在缺少fileIdB时返回400', async () => {
        // Given: 上传文件A
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'missing-field-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdA = await uploadFile(filePathA);

        // When: 不传fileIdB
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            primaryKey: 'id',
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
      });

      // 场景：缺少必填参数primaryKey
      // 预期：返回400状态码
      it('应该在缺少primaryKey时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'missing-pk-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'missing-pk-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 不传primaryKey
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
          })
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });
    });

    // ============================================================
    // 3. 任务状态验证
    // ============================================================
    describe('任务状态', () => {
      // 场景：新创建的任务状态必须为pending
      // 预期：status字段值为"pending"
      // 为什么测：任务初始状态必须是pending，表示等待执行
      it('应该将新任务状态设置为pending', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'status-pending-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'status-pending-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 创建对账任务
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
          })
          .expect(201);

        // Then: 状态为pending
        expect(response.body.status).toBe('pending');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：创建任务后记录创建时间
      // 预期：响应中包含createdAt字段，格式为ISO 8601
      // 为什么测：需要记录任务创建时间用于后续查询和超时处理
      it('应该记录任务创建时间', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'created-time-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'created-time-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 创建对账任务
        const beforeCreate = new Date();
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
          })
          .expect(201);
        const afterCreate = new Date();

        // Then: 包含创建时间，且在合理范围内
        expect(response.body.createdAt).toBeDefined();
        const createdAt = new Date(response.body.createdAt);
        expect(createdAt.getTime()).toBeGreaterThanOrEqual(beforeCreate.getTime());
        expect(createdAt.getTime()).toBeLessThanOrEqual(afterCreate.getTime());

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：验证返回的config参数与请求参数一致
      // 预期：config对象包含所有传入的配置参数
      it('应该在返回的config中包含所有配置参数', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'config-match-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'config-match-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 创建对账任务，传入所有参数
        const configInput = {
          fileIdA,
          fileIdB,
          primaryKey: '订单号',
          amountThreshold: 0.5,
          timeToleranceDays: 7,
          dedup: true,
        };
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send(configInput)
          .expect(201);

        // Then: config与输入一致
        expect(response.body.config).toEqual({
          primaryKey: '订单号',
          amountThreshold: 0.5,
          timeToleranceDays: 7,
          dedup: true,
        });

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });
    });

    // ============================================================
    // 4. 边界条件和特殊场景
    // ============================================================
    describe('边界条件', () => {
      // 场景：连续创建多个任务
      // 预期：每个任务都有唯一的taskId
      // 为什么测：确保任务ID生成的唯一性，防止冲突
      it('应该为每个任务生成唯一的taskId', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'unique-id-a.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'unique-id-b.xlsx',
          ['订单号', '金额'],
          [['ORD001', 100]],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 创建3个任务
        const response1 = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({ fileIdA, fileIdB, primaryKey: '订单号' })
          .expect(201);

        const response2 = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({ fileIdA, fileIdB, primaryKey: '订单号' })
          .expect(201);

        const response3 = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({ fileIdA, fileIdB, primaryKey: '订单号' })
          .expect(201);

        // Then: 每个taskId都不同
        const taskIds = [response1.body.taskId, response2.body.taskId, response3.body.taskId];
        const uniqueTaskIds = new Set(taskIds);
        expect(uniqueTaskIds.size).toBe(3);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：primaryKey为中文列名
      // 预期：正确处理中文主键
      it('应该正确处理中文主键列名', async () => {
        // Given: 上传两份包含中文列名的文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'chinese-key-a.xlsx',
          ['订单编号', '交易金额', '交易日期'],
          [['ORD001', 100, '2024-01-01']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'chinese-key-b.xlsx',
          ['订单编号', '交易金额', '备注'],
          [['ORD001', 100, '已发货']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用中文列名作为主键
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单编号',
          })
          .expect(201);

        // Then: 中文主键被正确处理
        expect(response.body.config.primaryKey).toBe('订单编号');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：amountThreshold为边界值0
      // 预期：正确接受0作为有效值
      it('应该接受amountThreshold为0', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'zero-threshold-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'zero-threshold-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: amountThreshold为0
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            amountThreshold: 0,
          })
          .expect(201);

        // Then: 0被正确接受
        expect(response.body.config.amountThreshold).toBe(0);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：amountThreshold为边界值1
      // 预期：正确接受1作为有效值
      it('应该接受amountThreshold为1', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'max-threshold-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'max-threshold-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: amountThreshold为1
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            amountThreshold: 1,
          })
          .expect(201);

        // Then: 1被正确接受
        expect(response.body.config.amountThreshold).toBe(1);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：timeToleranceDays为边界值0
      // 预期：正确接受0作为有效值
      it('应该接受timeToleranceDays为0', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'zero-days-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'zero-days-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: timeToleranceDays为0
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            timeToleranceDays: 0,
          })
          .expect(201);

        // Then: 0被正确接受
        expect(response.body.config.timeToleranceDays).toBe(0);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：timeToleranceDays为边界值30
      // 预期：正确接受30作为有效值
      it('应该接受timeToleranceDays为30', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'max-days-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'max-days-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: timeToleranceDays为30
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
            timeToleranceDays: 30,
          })
          .expect(201);

        // Then: 30被正确接受
        expect(response.body.config.timeToleranceDays).toBe(30);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：请求体为空对象
      // 预期：返回400状态码
      it('应该在请求体为空时返回400', async () => {
        // Given: 空请求体
        const emptyBody = {};

        // When: 发送空请求体
        const response = await request(app.getHttpServer())
          .post('/api/reconciliation/configure')
          .send(emptyBody)
          .expect(400);

        // Then: 返回参数错误
        expect(response.body.message).toBeDefined();
      });
    });
  });
});
