import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('列映射配置模块', () => {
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
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'column-mapping-test-'));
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
  // 1. 获取文件列名 API - GET /api/files/:fileId/columns
  // ============================================================
  describe('GET /api/files/:fileId/columns', () => {
    describe('正常返回', () => {
      // 场景：上传包含多列的Excel文件后，请求获取列名
      // 预期：返回200，columns数组包含所有列名，rowCount为数据行数
      it('应该返回文件的所有列名和行数', async () => {
        // Given: 上传一个包含3列5行数据的Excel文件
        const { filePath, tempDir } = await createTestExcelFile(
          'columns-test.xlsx',
          ['订单号', '金额', '日期'],
          [
            ['ORD001', 100, '2024-01-01'],
            ['ORD002', 200, '2024-01-02'],
            ['ORD003', 150, '2024-01-03'],
            ['ORD004', 300, '2024-01-04'],
            ['ORD005', 250, '2024-01-05'],
          ],
        );
        const fileId = await uploadFile(filePath);

        // When: 请求获取该文件的列名
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/columns`)
          .expect(200);

        // Then: 返回列名数组和行数
        expect(response.body.columns).toEqual(['订单号', '金额', '日期']);
        expect(response.body.rowCount).toBe(5);

        cleanupFile(filePath, tempDir);
      });

      // 场景：上传只有表头没有数据行的文件
      // 预期：返回200，columns包含列名，rowCount为0
      it('应该处理只有表头没有数据的文件', async () => {
        // Given: 上传只有表头行的Excel文件
        const { filePath, tempDir } = await createTestExcelFile(
          'header-only.xlsx',
          ['id', 'name', 'value'],
          [],
        );
        const fileId = await uploadFile(filePath);

        // When: 请求获取列名
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/columns`)
          .expect(200);

        // Then: 列名正确，行数为0
        expect(response.body.columns).toEqual(['id', 'name', 'value']);
        expect(response.body.rowCount).toBe(0);

        cleanupFile(filePath, tempDir);
      });

      // 场景：上传包含中文列名的文件
      // 预期：正确返回中文列名，无乱码
      it('应该正确处理中文列名', async () => {
        // Given: 上传包含中文列名的Excel文件
        const { filePath, tempDir } = await createTestExcelFile(
          'chinese-columns.xlsx',
          ['客户名称', '联系电话', '收货地址', '订单金额'],
          [['张三', '13800138000', '北京市朝阳区', 999.99]],
        );
        const fileId = await uploadFile(filePath);

        // When: 请求获取列名
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/columns`)
          .expect(200);

        // Then: 中文列名完整保留
        expect(response.body.columns).toEqual(['客户名称', '联系电话', '收货地址', '订单金额']);

        cleanupFile(filePath, tempDir);
      });
    });

    describe('异常场景', () => {
      // 场景：请求不存在的fileId
      // 预期：返回404状态码，错误信息提示文件不存在
      it('应该对不存在的fileId返回404', async () => {
        // Given: 一个不存在的fileId
        const nonExistentFileId = 'non-existent-file-id-12345';

        // When: 请求获取列名
        const response = await request(app.getHttpServer())
          .get(`/api/files/${nonExistentFileId}/columns`)
          .expect(404);

        // Then: 返回文件不存在的错误信息
        expect(response.body.message).toContain('文件不存在');

        // 无需清理
      });

      // 场景：请求已过期被清理的文件
      // 预期：返回410状态码（Gone），提示文件已过期
      // 为什么测：文件有生命周期，过期后应正确提示用户重新上传
      it('应该对已过期文件返回410', async () => {
        // Given: 模拟一个已过期的fileId（需要通过数据库或缓存设置过期状态）
        // 这里假设我们可以通过某种方式标记文件为过期
        // 实际实现可能需要直接操作数据库或等待文件过期
        const expiredFileId = 'expired-file-id-12345';

        // When: 请求获取列名
        const response = await request(app.getHttpServer())
          .get(`/api/files/${expiredFileId}/columns`)
          .expect(410);

        // Then: 返回文件已过期的错误信息
        expect(response.body.message).toContain('文件已过期');

        // 无需清理
      });
    });
  });

  // ============================================================
  // 2. 数据预览 API - GET /api/files/:fileId/preview
  // ============================================================
  describe('GET /api/files/:fileId/preview', () => {
    describe('正常返回', () => {
      // 场景：请求预览包含20行数据的文件
      // 预期：默认返回前10行数据，包含列名
      it('应该返回前10行数据供预览', async () => {
        // Given: 上传一个包含20行数据的Excel文件
        const rows = Array.from({ length: 20 }, (_, i) => [
          `ORD${String(i + 1).padStart(3, '0')}`,
          (i + 1) * 100,
          `2024-01-${String(i + 1).padStart(2, '0')}`,
        ]);
        const { filePath, tempDir } = await createTestExcelFile(
          'preview-test.xlsx',
          ['订单号', '金额', '日期'],
          rows,
        );
        const fileId = await uploadFile(filePath);

        // When: 请求预览数据（默认limit=10）
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/preview`)
          .expect(200);

        // Then: 返回前10行数据和列名
        expect(response.body.data).toHaveLength(10);
        expect(response.body.columns).toEqual(['订单号', '金额', '日期']);
        expect(response.body.data[0]).toEqual({
          订单号: 'ORD001',
          金额: 100,
          日期: '2024-01-01',
        });

        cleanupFile(filePath, tempDir);
      });

      // 场景：请求预览数据时指定limit参数
      // 预期：返回指定行数的数据
      it('应该支持自定义limit参数', async () => {
        // Given: 上传一个包含15行数据的Excel文件
        const rows = Array.from({ length: 15 }, (_, i) => [
          `ITEM${i + 1}`,
          `Product ${i + 1}`,
        ]);
        const { filePath, tempDir } = await createTestExcelFile(
          'custom-limit.xlsx',
          ['id', 'name'],
          rows,
        );
        const fileId = await uploadFile(filePath);

        // When: 请求预览数据，指定limit=5
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/preview?limit=5`)
          .expect(200);

        // Then: 返回5行数据
        expect(response.body.data).toHaveLength(5);
        expect(response.body.data[0]).toEqual({ id: 'ITEM1', name: 'Product 1' });

        cleanupFile(filePath, tempDir);
      });

      // 场景：预览空文件（只有表头没有数据）
      // 预期：返回200，data为空数组
      it('应该对空文件返回空数据数组', async () => {
        // Given: 上传只有表头的Excel文件
        const { filePath, tempDir } = await createTestExcelFile(
          'empty-preview.xlsx',
          ['col1', 'col2', 'col3'],
          [],
        );
        const fileId = await uploadFile(filePath);

        // When: 请求预览数据
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/preview`)
          .expect(200);

        // Then: 返回空数组
        expect(response.body.data).toEqual([]);
        expect(response.body.columns).toEqual(['col1', 'col2', 'col3']);

        cleanupFile(filePath, tempDir);
      });

      // 场景：文件数据行数少于limit参数
      // 预期：返回实际数据行数，不报错
      it('应该在数据少于limit时返回实际行数', async () => {
        // Given: 上传只有3行数据的Excel文件
        const { filePath, tempDir } = await createTestExcelFile(
          'few-rows.xlsx',
          ['id', 'value'],
          [
            [1, 'a'],
            [2, 'b'],
            [3, 'c'],
          ],
        );
        const fileId = await uploadFile(filePath);

        // When: 请求预览数据，limit=10但只有3行
        const response = await request(app.getHttpServer())
          .get(`/api/files/${fileId}/preview?limit=10`)
          .expect(200);

        // Then: 返回实际的3行数据
        expect(response.body.data).toHaveLength(3);

        cleanupFile(filePath, tempDir);
      });
    });

    describe('异常场景', () => {
      // 场景：请求不存在的fileId的预览数据
      // 预期：返回404状态码
      it('应该对不存在的fileId返回404', async () => {
        // Given: 不存在的fileId
        const nonExistentFileId = 'non-existent-preview-12345';

        // When: 请求预览数据
        const response = await request(app.getHttpServer())
          .get(`/api/files/${nonExistentFileId}/preview`)
          .expect(404);

        // Then: 返回文件不存在的错误
        expect(response.body.message).toContain('文件不存在');
      });
    });
  });

  // ============================================================
  // 3. 列映射验证 API - POST /api/files/validate-mapping
  // ============================================================
  describe('POST /api/files/validate-mapping', () => {
    describe('共有列检测', () => {
      // 场景：两份文件有多个共有列
      // 预期：返回valid=true，commonColumns包含所有共有列
      it('应该正确识别两份文件的共有列', async () => {
        // Given: 上传两份有共有列的文件
        // 文件A：订单号、金额、客户、日期
        // 文件B：订单号、金额、备注
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'file-a.xlsx',
          ['订单号', '金额', '客户', '日期'],
          [['ORD001', 100, '张三', '2024-01-01']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'file-b.xlsx',
          ['订单号', '金额', '备注'],
          [['ORD001', 100, '已发货']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 验证列映射
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
          })
          .expect(200);

        // Then: 返回共有列和验证结果
        expect(response.body.valid).toBe(true);
        expect(response.body.commonColumns).toContain('订单号');
        expect(response.body.commonColumns).toContain('金额');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：两份文件没有共有列
      // 预期：返回valid=false，commonColumns为空数组，message提示无共有列
      // 为什么测：无共有列时无法进行对账，需要明确提示用户
      it('应该在无共有列时返回空数组和提示信息', async () => {
        // Given: 上传两份没有共有列的文件
        // 文件A：col_a1, col_a2
        // 文件B：col_b1, col_b2
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'no-common-a.xlsx',
          ['col_a1', 'col_a2'],
          [['data1', 'data2']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'no-common-b.xlsx',
          ['col_b1', 'col_b2'],
          [['data3', 'data4']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 验证列映射
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '',
          })
          .expect(200);

        // Then: 返回空共有列和提示信息
        expect(response.body.valid).toBe(false);
        expect(response.body.commonColumns).toEqual([]);
        expect(response.body.message).toContain('无共有列');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：两份文件只有1个共有列
      // 预期：返回包含1个元素的commonColumns数组
      it('应该正确处理只有1个共有列的情况', async () => {
        // Given: 上传两份只有1个共有列的文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'one-common-a.xlsx',
          ['id', 'name', 'age'],
          [[1, 'John', 30]],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'one-common-b.xlsx',
          ['id', 'email', 'phone'],
          [[1, 'john@test.com', '123456']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 验证列映射
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
          })
          .expect(200);

        // Then: 只有id是共有列
        expect(response.body.valid).toBe(true);
        expect(response.body.commonColumns).toEqual(['id']);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });
    });

    describe('主键配置校验', () => {
      // 场景：选择的主键列存在于共有列中
      // 预期：返回valid=true，配置成功
      it('应该在主键列存在时配置成功', async () => {
        // Given: 上传两份有共有列的文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'valid-key-a.xlsx',
          ['订单号', '金额', '客户'],
          [['ORD001', 100, '张三']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'valid-key-b.xlsx',
          ['订单号', '金额', '备注'],
          [['ORD001', 100, '已发货']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用存在的列名作为主键
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '订单号',
          })
          .expect(200);

        // Then: 配置成功
        expect(response.body.valid).toBe(true);

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：选择的主键列不存在于共有列中
      // 预期：返回400状态码，错误信息提示列不存在
      // 为什么测：主键必须是共有列，否则无法关联两份数据
      it('应该在主键列不存在时返回400', async () => {
        // Given: 上传两份文件，共有列是"订单号"和"金额"
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'invalid-key-a.xlsx',
          ['订单号', '金额', '客户'],
          [['ORD001', 100, '张三']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'invalid-key-b.xlsx',
          ['订单号', '金额', '备注'],
          [['ORD001', 100, '已发货']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 使用不存在的列名作为主键
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '不存在的列',
          })
          .expect(400);

        // Then: 返回列不存在的错误信息
        expect(response.body.message).toContain('主键列不存在');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：未选择主键（primaryKey为空字符串）
      // 预期：返回400状态码，错误信息提示必须选择主键
      // 为什么测：主键是对账的核心，必须强制要求选择
      it('应该在未选择主键时返回400', async () => {
        // Given: 上传两份文件
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'no-key-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'no-key-b.xlsx',
          ['id', 'value'],
          [[1, 'b']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 不选择主键（空字符串）
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: '',
          })
          .expect(400);

        // Then: 返回必须选择主键的错误信息
        expect(response.body.message).toContain('请选择主键');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：未选择主键（primaryKey为null）
      // 预期：返回400状态码
      it('应该在主键为null时返回400', async () => {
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

        // When: 主键为null
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: null,
          })
          .expect(400);

        // Then: 返回错误信息
        expect(response.body.message).toContain('请选择主键');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });

      // 场景：选择的主键列只存在于文件A，不存在于文件B
      // 预期：返回400状态码，主键必须是共有列
      it('应该在主键不是共有列时返回400', async () => {
        // Given: 文件A有"id"和"name"，文件B有"order_id"和"name"
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'partial-key-a.xlsx',
          ['id', 'name'],
          [[1, 'John']],
        );
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'partial-key-b.xlsx',
          ['order_id', 'name'],
          [[100, 'John']],
        );
        const fileIdA = await uploadFile(filePathA);
        const fileIdB = await uploadFile(filePathB);

        // When: 选择"id"作为主键（只在文件A中存在）
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB,
            primaryKey: 'id',
          })
          .expect(400);

        // Then: 返回主键列不存在的错误
        expect(response.body.message).toContain('主键列不存在');

        cleanupFile(filePathA, tempDirA);
        cleanupFile(filePathB, tempDirB);
      });
    });

    describe('参数校验', () => {
      // 场景：fileIdA不存在
      // 预期：返回404状态码
      it('应该在fileIdA不存在时返回404', async () => {
        // Given: 上传文件B，fileIdA使用不存在的ID
        const { filePath: filePathB, tempDir: tempDirB } = await createTestExcelFile(
          'valid-b.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdB = await uploadFile(filePathB);

        // When: 使用不存在的fileIdA
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA: 'non-existent-id',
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
      it('应该在fileIdB不存在时返回404', async () => {
        // Given: 上传文件A，fileIdB使用不存在的ID
        const { filePath: filePathA, tempDir: tempDirA } = await createTestExcelFile(
          'valid-a.xlsx',
          ['id', 'value'],
          [[1, 'a']],
        );
        const fileIdA = await uploadFile(filePathA);

        // When: 使用不存在的fileIdB
        const response = await request(app.getHttpServer())
          .post('/api/files/validate-mapping')
          .send({
            fileIdA,
            fileIdB: 'non-existent-id',
            primaryKey: 'id',
          })
          .expect(404);

        // Then: 返回文件不存在的错误
        expect(response.body.message).toContain('文件不存在');

        cleanupFile(filePathA, tempDirA);
      });
    });
  });

  // ============================================================
  // 4. 边界条件和特殊场景
  // ============================================================
  describe('边界条件', () => {
    // 场景：列名包含特殊字符（空格、标点、emoji）
    // 预期：正确返回列名，不丢失字符
    it('应该正确处理包含特殊字符的列名', async () => {
      // Given: 列名包含特殊字符
      const { filePath, tempDir } = await createTestExcelFile(
        'special-chars.xlsx',
        ['订单 编号', '金额(元)', '备注/说明', '状态✓'],
        [['001', 100, '测试', '完成']],
      );
      const fileId = await uploadFile(filePath);

      // When: 获取列名
      const response = await request(app.getHttpServer())
        .get(`/api/files/${fileId}/columns`)
        .expect(200);

      // Then: 特殊字符完整保留
      expect(response.body.columns).toEqual(['订单 编号', '金额(元)', '备注/说明', '状态✓']);

      cleanupFile(filePath, tempDir);
    });

    // 场景：列名包含重复名称
    // 预期：API应该正确处理（去重或保留原样，取决于业务规则）
    it('应该处理包含重复列名的文件', async () => {
      // Given: 列名有重复
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dup-col-test-'));
      const filePath = path.join(tempDir, 'dup-columns.xlsx');
      const ExcelJS = require('exceljs');
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Sheet1');
      // 注意：ExcelJS可能不允许重复列名，这里测试API的处理能力
      worksheet.addRow(['name', 'name', 'value']);
      worksheet.addRow(['a', 'b', 'c']);
      await workbook.xlsx.writeFile(filePath);
      const fileId = await uploadFile(filePath);

      // When: 获取列名
      const response = await request(app.getHttpServer())
        .get(`/api/files/${fileId}/columns`)
        .expect(200);

      // Then: 验证返回结果（具体行为取决于业务规则）
      // 这里假设保留原样，实际可能需要去重
      expect(response.body.columns).toHaveLength(3);

      cleanupFile(filePath, tempDir);
    });

    // 场景：列名为空字符串
    // 预期：API应该处理空列名（返回空字符串或报错）
    it('应该处理空列名的情况', async () => {
      // Given: 第一列列名为空
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-col-test-'));
      const filePath = path.join(tempDir, 'empty-column.xlsx');
      const ExcelJS = require('exceljs');
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Sheet1');
      worksheet.addRow(['', 'name', 'value']); // 第一列为空
      worksheet.addRow(['data1', 'John', 100]);
      await workbook.xlsx.writeFile(filePath);
      const fileId = await uploadFile(filePath);

      // When: 获取列名
      const response = await request(app.getHttpServer())
        .get(`/api/files/${fileId}/columns`)
        .expect(200);

      // Then: 空列名应该被保留或有默认值
      expect(response.body.columns).toHaveLength(3);
      expect(response.body.columns[0]).toBe(''); // 或者是某种默认值如"列1"

      cleanupFile(filePath, tempDir);
    });

    // 场景：大量列（100列）
    // 预期：正确返回所有列名，性能可接受
    it('应该正确处理大量列的情况', async () => {
      // Given: 创建100列的文件
      const columns = Array.from({ length: 100 }, (_, i) => `column_${i + 1}`);
      const row = Array.from({ length: 100 }, (_, i) => `value_${i + 1}`);
      const { filePath, tempDir } = await createTestExcelFile(
        'many-columns.xlsx',
        columns,
        [row],
      );
      const fileId = await uploadFile(filePath);

      // When: 获取列名
      const response = await request(app.getHttpServer())
        .get(`/api/files/${fileId}/columns`)
        .expect(200);

      // Then: 返回所有100列
      expect(response.body.columns).toHaveLength(100);
      expect(response.body.columns[0]).toBe('column_1');
      expect(response.body.columns[99]).toBe('column_100');

      cleanupFile(filePath, tempDir);
    });
  });
});
