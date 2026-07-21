import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

/**
 * 对账模板模块测试
 *
 * 测试范围：
 * 1. GET /api/templates - 获取内置模板列表
 * 2. GET /api/templates/:templateId - 获取模板详情
 * 3. POST /api/templates/:templateId/apply - 应用模板获取配置
 *
 * 内置模板数据：
 * - ecommerce: 电商对账（订单表 vs 支付平台流水）
 * - bank: 银行流水对账（银行回款流水 vs 内部台账）
 * - inventory: 进销存对账（出库单据 vs 收款记录）
 */
describe('对账模板模块', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // ============================================================
  // 1. 模板列表 API - GET /api/templates
  // ============================================================
  describe('GET /api/templates - 获取模板列表', () => {
    // 场景：正常获取所有内置模板
    // 预期：返回200，templates数组包含3个模板
    // 为什么测：验证模板列表接口的基本可用性，确保所有内置模板都能被检索到
    it('应该返回3个内置模板', async () => {
      // Given: 无前置条件，直接请求模板列表

      // When: 请求模板列表接口
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 返回包含templates字段的响应
      expect(response.body.templates).toBeDefined();
      expect(Array.isArray(response.body.templates)).toBe(true);
      expect(response.body.templates).toHaveLength(3);
    });

    // 场景：验证每个模板都包含必要的基础字段
    // 预期：每个模板都有id、name、description
    // 为什么测：前端需要这些字段来展示模板卡片，缺失任何字段都会导致显示异常
    it('每个模板应该包含id、name、description字段', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 每个模板都有必要的基础字段
      response.body.templates.forEach((template: any) => {
        expect(template.id).toBeDefined();
        expect(typeof template.id).toBe('string');
        expect(template.id.length).toBeGreaterThan(0);

        expect(template.name).toBeDefined();
        expect(typeof template.name).toBe('string');
        expect(template.name.length).toBeGreaterThan(0);

        expect(template.description).toBeDefined();
        expect(typeof template.description).toBe('string');
        expect(template.description.length).toBeGreaterThan(0);
      });
    });

    // 场景：验证列表中的模板ID唯一性
    // 预期：3个模板的ID各不相同
    // 为什么测：模板ID是唯一标识符，重复ID会导致模板查找和应用出现歧义
    it('模板ID应该唯一', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 所有模板ID都是唯一的
      const ids = response.body.templates.map((t: any) => t.id);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });

    // 场景：验证返回的模板列表包含所有预期的内置模板
    // 预期：包含ecommerce、bank、inventory三个模板
    // 为什么测：确保业务需要的三个核心对账场景都有对应的模板
    it('应该包含ecommerce、bank、inventory三个内置模板', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 包含所有预期的模板ID
      const templateIds = response.body.templates.map((t: any) => t.id);
      expect(templateIds).toContain('ecommerce');
      expect(templateIds).toContain('bank');
      expect(templateIds).toContain('inventory');
    });

    // 场景：验证模板列表中不包含recommendedConfig字段
    // 预期：列表接口只返回基础信息，不返回详细配置
    // 为什么测：列表接口应保持轻量，详细配置通过详情接口获取，避免数据冗余
    it('列表接口不应该返回recommendedConfig字段', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 模板对象中没有recommendedConfig字段
      response.body.templates.forEach((template: any) => {
        expect(template.recommendedConfig).toBeUndefined();
      });
    });

    // 场景：验证电商对账模板的基础信息
    // 预期：ecommerce模板的name和description符合预期
    // 为什么测：确保模板元数据正确，用户能准确理解模板用途
    it('电商对账模板应该有正确的名称和描述', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 找到ecommerce模板并验证其基础信息
      const ecommerceTemplate = response.body.templates.find(
        (t: any) => t.id === 'ecommerce',
      );
      expect(ecommerceTemplate).toBeDefined();
      expect(ecommerceTemplate.name).toBe('电商对账');
      expect(ecommerceTemplate.description).toBe('订单表 vs 支付平台流水');
    });

    // 场景：验证银行流水对账模板的基础信息
    // 预期：bank模板的name和description符合预期
    // 为什么测：确保模板元数据正确
    it('银行流水对账模板应该有正确的名称和描述', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 找到bank模板并验证其基础信息
      const bankTemplate = response.body.templates.find(
        (t: any) => t.id === 'bank',
      );
      expect(bankTemplate).toBeDefined();
      expect(bankTemplate.name).toBe('银行流水对账');
      expect(bankTemplate.description).toBe('银行回款流水 vs 内部台账');
    });

    // 场景：验证进销存对账模板的基础信息
    // 预期：inventory模板的name和description符合预期
    // 为什么测：确保模板元数据正确
    it('进销存对账模板应该有正确的名称和描述', async () => {
      // Given: 请求模板列表

      // When: 获取模板列表
      const response = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // Then: 找到inventory模板并验证其基础信息
      const inventoryTemplate = response.body.templates.find(
        (t: any) => t.id === 'inventory',
      );
      expect(inventoryTemplate).toBeDefined();
      expect(inventoryTemplate.name).toBe('进销存对账');
      expect(inventoryTemplate.description).toBe('出库单据 vs 收款记录');
    });
  });

  // ============================================================
  // 2. 模板详情 API - GET /api/templates/:templateId
  // ============================================================
  describe('GET /api/templates/:templateId - 获取模板详情', () => {
    // 场景：获取ecommerce模板的完整详情
    // 预期：返回200，包含完整的recommendedConfig
    // 为什么测：用户选择模板后需要查看详细配置才能决定是否使用
    it('应该返回ecommerce模板的完整配置', async () => {
      // Given: 使用有效的模板ID

      // When: 请求ecommerce模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: 返回完整的模板信息和推荐配置
      expect(response.body.id).toBe('ecommerce');
      expect(response.body.name).toBe('电商对账');
      expect(response.body.description).toBe('订单表 vs 支付平台流水');
      expect(response.body.recommendedConfig).toBeDefined();
    });

    // 场景：验证ecommerce模板的recommendedConfig包含所有必要字段
    // 预期：包含primaryKey、amountField、timeField、amountThreshold、timeToleranceDays
    // 为什么测：这些字段是对账配置的核心参数，缺失任何字段都会导致配置不完整
    it('ecommerce模板的推荐配置应该包含所有必要字段', async () => {
      // Given: 请求ecommerce模板详情

      // When: 获取模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: recommendedConfig包含所有必要字段
      const config = response.body.recommendedConfig;
      expect(config).toBeDefined();
      expect(config.primaryKey).toBeDefined();
      expect(config.amountField).toBeDefined();
      expect(config.timeField).toBeDefined();
      expect(config.amountThreshold).toBeDefined();
      expect(config.timeToleranceDays).toBeDefined();
    });

    // 场景：验证ecommerce模板推荐配置的具体值
    // 预期：primaryKey为'订单号'，amountField为'金额'，timeField为'下单时间'
    // 为什么测：电商场景下这些字段名是最常见的，需要验证默认值符合业务预期
    it('ecommerce模板应该推荐订单号作为主键', async () => {
      // Given: 请求ecommerce模板详情

      // When: 获取模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: 推荐配置的字段名正确
      const config = response.body.recommendedConfig;
      expect(config.primaryKey).toBe('订单号');
      expect(config.amountField).toBe('金额');
      expect(config.timeField).toBe('下单时间');
    });

    // 场景：验证ecommerce模板的金额阈值和时间容差
    // 预期：amountThreshold为0.01，timeToleranceDays为1
    // 为什么测：电商对账通常允许0.01元误差（四舍五入）和1天时间差（跨日订单）
    it('ecommerce模板应该有合理的金额阈值和时间容差', async () => {
      // Given: 请求ecommerce模板详情

      // When: 获取模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: 金额阈值和时间容差符合电商场景
      const config = response.body.recommendedConfig;
      expect(config.amountThreshold).toBe(0.01);
      expect(config.timeToleranceDays).toBe(1);
    });

    // 场景：获取bank模板的完整详情
    // 预期：返回200，包含银行场景的推荐配置
    // 为什么测：银行对账场景与电商不同，需要验证其特定的配置值
    it('应该返回bank模板的完整配置', async () => {
      // Given: 使用有效的模板ID

      // When: 请求bank模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/bank')
        .expect(200);

      // Then: 返回完整的模板信息
      expect(response.body.id).toBe('bank');
      expect(response.body.name).toBe('银行流水对账');
      expect(response.body.description).toBe('银行回款流水 vs 内部台账');
      expect(response.body.recommendedConfig).toBeDefined();
    });

    // 场景：验证bank模板推荐配置的具体值
    // 预期：primaryKey为'流水号'，金额和时间容差为0
    // 为什么测：银行流水需要精确匹配，不允许金额误差和时间偏差
    it('bank模板应该推荐流水号作为主键，且金额和时间容差为0', async () => {
      // Given: 请求bank模板详情

      // When: 获取模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/bank')
        .expect(200);

      // Then: 银行场景的配置特点：精确匹配
      const config = response.body.recommendedConfig;
      expect(config.primaryKey).toBe('流水号');
      expect(config.amountField).toBe('交易金额');
      expect(config.timeField).toBe('交易时间');
      expect(config.amountThreshold).toBe(0);
      expect(config.timeToleranceDays).toBe(0);
    });

    // 场景：获取inventory模板的完整详情
    // 预期：返回200，包含进销存场景的推荐配置
    // 为什么测：进销存对账有其特定的业务场景和容差要求
    it('应该返回inventory模板的完整配置', async () => {
      // Given: 使用有效的模板ID

      // When: 请求inventory模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/inventory')
        .expect(200);

      // Then: 返回完整的模板信息
      expect(response.body.id).toBe('inventory');
      expect(response.body.name).toBe('进销存对账');
      expect(response.body.description).toBe('出库单据 vs 收款记录');
      expect(response.body.recommendedConfig).toBeDefined();
    });

    // 场景：验证inventory模板推荐配置的具体值
    // 预期：primaryKey为'单据编号'，amountThreshold为0.1，timeToleranceDays为3
    // 为什么测：进销存场景允许0.1元误差（可能有手续费）和3天时间差（物流周期）
    it('inventory模板应该有适中的金额阈值和较长的时间容差', async () => {
      // Given: 请求inventory模板详情

      // When: 获取模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/inventory')
        .expect(200);

      // Then: 进销存场景的配置特点：适度容差
      const config = response.body.recommendedConfig;
      expect(config.primaryKey).toBe('单据编号');
      expect(config.amountField).toBe('金额');
      expect(config.timeField).toBe('单据日期');
      expect(config.amountThreshold).toBe(0.1);
      expect(config.timeToleranceDays).toBe(3);
    });

    // 场景：请求不存在的模板ID
    // 预期：返回404状态码
    // 为什么测：必须处理无效模板ID，防止用户输入错误导致系统异常
    it('应该在模板ID不存在时返回404', async () => {
      // Given: 使用不存在的模板ID

      // When: 请求不存在的模板
      const response = await request(app.getHttpServer())
        .get('/api/templates/nonexistent')
        .expect(404);

      // Then: 返回404错误
      expect(response.body.statusCode).toBe(404);
    });

    // 场景：请求空模板ID（路由不匹配）
    // 预期：可能返回404或其他错误
    // 为什么测：边界条件，空ID应该被正确处理
    it('应该正确处理边界情况的模板ID', async () => {
      // Given: 使用特殊字符的模板ID

      // When: 请求包含特殊字符的模板ID
      const response = await request(app.getHttpServer())
        .get('/api/templates/invalid-id-with-special-chars!@#');

      // Then: 应该返回404或适当的错误
      expect(response.status).toBeGreaterThanOrEqual(400);
    });

    // 场景：验证推荐配置中的数值字段类型
    // 预期：amountThreshold和timeToleranceDays为数字类型
    // 为什么测：前端需要直接使用这些数值进行计算，类型错误会导致计算异常
    it('推荐配置中的数值字段应该是数字类型', async () => {
      // Given: 请求任意模板详情

      // When: 获取ecommerce模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: 数值字段类型正确
      const config = response.body.recommendedConfig;
      expect(typeof config.amountThreshold).toBe('number');
      expect(typeof config.timeToleranceDays).toBe('number');
    });

    // 场景：验证推荐配置中的字符串字段类型
    // 预期：primaryKey、amountField、timeField为非空字符串
    // 为什么测：这些字段用于列名匹配，必须是有效的非空字符串
    it('推荐配置中的字符串字段应该是非空字符串', async () => {
      // Given: 请求任意模板详情

      // When: 获取ecommerce模板详情
      const response = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      // Then: 字符串字段类型正确且非空
      const config = response.body.recommendedConfig;
      expect(typeof config.primaryKey).toBe('string');
      expect(config.primaryKey.length).toBeGreaterThan(0);
      expect(typeof config.amountField).toBe('string');
      expect(config.amountField.length).toBeGreaterThan(0);
      expect(typeof config.timeField).toBe('string');
      expect(config.timeField.length).toBeGreaterThan(0);
    });
  });

  // ============================================================
  // 3. 应用模板 API - POST /api/templates/:templateId/apply
  // ============================================================
  describe('POST /api/templates/:templateId/apply - 应用模板', () => {
    // 场景：应用ecommerce模板
    // 预期：返回200，返回可直接使用的配置对象
    // 为什么测：这是模板功能的核心用例，用户选择模板后需要获取配置
    it('应该成功应用ecommerce模板并返回配置', async () => {
      // Given: 使用有效的模板ID

      // When: 应用ecommerce模板
      const response = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      // Then: 返回可直接使用的配置
      expect(response.body).toBeDefined();
      expect(response.body.primaryKey).toBe('订单号');
      expect(response.body.amountField).toBe('金额');
      expect(response.body.timeField).toBe('下单时间');
      expect(response.body.amountThreshold).toBe(0.01);
      expect(response.body.timeToleranceDays).toBe(1);
    });

    // 场景：应用bank模板
    // 预期：返回200，返回银行场景的配置
    // 为什么测：验证不同模板都能正确应用
    it('应该成功应用bank模板并返回配置', async () => {
      // Given: 使用有效的模板ID

      // When: 应用bank模板
      const response = await request(app.getHttpServer())
        .post('/api/templates/bank/apply')
        .expect(200);

      // Then: 返回银行场景的配置
      expect(response.body).toBeDefined();
      expect(response.body.primaryKey).toBe('流水号');
      expect(response.body.amountField).toBe('交易金额');
      expect(response.body.timeField).toBe('交易时间');
      expect(response.body.amountThreshold).toBe(0);
      expect(response.body.timeToleranceDays).toBe(0);
    });

    // 场景：应用inventory模板
    // 预期：返回200，返回进销存场景的配置
    // 为什么测：验证不同模板都能正确应用
    it('应该成功应用inventory模板并返回配置', async () => {
      // Given: 使用有效的模板ID

      // When: 应用inventory模板
      const response = await request(app.getHttpServer())
        .post('/api/templates/inventory/apply')
        .expect(200);

      // Then: 返回进销存场景的配置
      expect(response.body).toBeDefined();
      expect(response.body.primaryKey).toBe('单据编号');
      expect(response.body.amountField).toBe('金额');
      expect(response.body.timeField).toBe('单据日期');
      expect(response.body.amountThreshold).toBe(0.1);
      expect(response.body.timeToleranceDays).toBe(3);
    });

    // 场景：应用不存在的模板
    // 预期：返回404状态码
    // 为什么测：必须处理无效模板ID，防止系统错误
    it('应该在模板不存在时返回404', async () => {
      // Given: 使用不存在的模板ID

      // When: 尝试应用不存在的模板
      const response = await request(app.getHttpServer())
        .post('/api/templates/nonexistent/apply')
        .expect(404);

      // Then: 返回404错误
      expect(response.body.statusCode).toBe(404);
    });

    // 场景：验证应用模板返回的配置是可直接使用的
    // 预期：返回的配置包含所有必要字段，且值都是有效的
    // 为什么测：用户期望应用模板后能直接用于创建对账任务，不需要额外修改
    it('返回的配置应该包含所有必要字段且值有效', async () => {
      // Given: 应用ecommerce模板

      // When: 获取应用后的配置
      const response = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      // Then: 配置包含所有必要字段
      const config = response.body;
      expect(config).toHaveProperty('primaryKey');
      expect(config).toHaveProperty('amountField');
      expect(config).toHaveProperty('timeField');
      expect(config).toHaveProperty('amountThreshold');
      expect(config).toHaveProperty('timeToleranceDays');

      // 验证字段值的有效性
      expect(typeof config.primaryKey).toBe('string');
      expect(config.primaryKey.length).toBeGreaterThan(0);
      expect(typeof config.amountField).toBe('string');
      expect(config.amountField.length).toBeGreaterThan(0);
      expect(typeof config.timeField).toBe('string');
      expect(config.timeField.length).toBeGreaterThan(0);
      expect(typeof config.amountThreshold).toBe('number');
      expect(config.amountThreshold).toBeGreaterThanOrEqual(0);
      expect(typeof config.timeToleranceDays).toBe('number');
      expect(config.timeToleranceDays).toBeGreaterThanOrEqual(0);
    });

    // 场景：验证应用模板返回的配置与详情接口一致
    // 预期：apply接口返回的配置与detail接口的recommendedConfig一致
    // 为什么测：确保两个接口返回的数据一致，避免用户困惑
    it('应用模板返回的配置应该与详情接口的推荐配置一致', async () => {
      // Given: 获取ecommerce模板详情

      // When: 分别调用详情接口和应用接口
      const detailResponse = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      const applyResponse = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      // Then: 两个接口返回的配置一致
      expect(applyResponse.body).toEqual(detailResponse.body.recommendedConfig);
    });

    // 场景：连续多次应用同一模板
    // 预期：每次返回的配置都相同
    // 为什么测：确保模板配置是稳定的，不会因为多次调用而改变
    it('多次应用同一模板应该返回相同的配置', async () => {
      // Given: 准备多次调用

      // When: 连续3次应用ecommerce模板
      const response1 = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      const response2 = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      const response3 = await request(app.getHttpServer())
        .post('/api/templates/ecommerce/apply')
        .expect(200);

      // Then: 三次返回的配置完全相同
      expect(response1.body).toEqual(response2.body);
      expect(response2.body).toEqual(response3.body);
    });
  });

  // ============================================================
  // 4. 跨接口一致性验证
  // ============================================================
  describe('跨接口一致性验证', () => {
    // 场景：列表接口返回的每个模板都能通过详情接口获取
    // 预期：列表中的3个模板都能成功获取详情
    // 为什么测：确保列表和详情接口的数据源一致
    it('列表中的每个模板都应该能通过详情接口获取', async () => {
      // Given: 获取模板列表
      const listResponse = await request(app.getHttpServer())
        .get('/api/templates')
        .expect(200);

      // When & Then: 遍历列表中的每个模板，验证详情接口可用
      for (const template of listResponse.body.templates) {
        const detailResponse = await request(app.getHttpServer())
          .get(`/api/templates/${template.id}`)
          .expect(200);

        expect(detailResponse.body.id).toBe(template.id);
        expect(detailResponse.body.name).toBe(template.name);
        expect(detailResponse.body.description).toBe(template.description);
      }
    });

    // 场景：详情接口返回的每个模板都能通过应用接口获取配置
    // 预期：3个模板都能成功应用
    // 为什么测：确保详情和应用接口的数据源一致
    it('详情中的每个模板都应该能通过应用接口获取配置', async () => {
      // Given: 定义所有模板ID
      const templateIds = ['ecommerce', 'bank', 'inventory'];

      // When & Then: 遍历每个模板，验证应用接口可用
      for (const templateId of templateIds) {
        const detailResponse = await request(app.getHttpServer())
          .get(`/api/templates/${templateId}`)
          .expect(200);

        const applyResponse = await request(app.getHttpServer())
          .post(`/api/templates/${templateId}/apply`)
          .expect(200);

        // 应用接口返回的配置应该与详情接口的推荐配置一致
        expect(applyResponse.body).toEqual(detailResponse.body.recommendedConfig);
      }
    });

    // 场景：三个模板的推荐配置各不相同
    // 预期：ecommerce、bank、inventory的配置有明显差异
    // 为什么测：如果所有模板配置相同，则模板功能没有意义
    it('三个模板的推荐配置应该有明显差异', async () => {
      // Given: 获取三个模板的配置
      const ecommerceResponse = await request(app.getHttpServer())
        .get('/api/templates/ecommerce')
        .expect(200);

      const bankResponse = await request(app.getHttpServer())
        .get('/api/templates/bank')
        .expect(200);

      const inventoryResponse = await request(app.getHttpServer())
        .get('/api/templates/inventory')
        .expect(200);

      // Then: 三个模板的主键字段不同
      const primaryKeys = [
        ecommerceResponse.body.recommendedConfig.primaryKey,
        bankResponse.body.recommendedConfig.primaryKey,
        inventoryResponse.body.recommendedConfig.primaryKey,
      ];
      const uniquePrimaryKeys = new Set(primaryKeys);
      expect(uniquePrimaryKeys.size).toBe(3);

      // 金额阈值也不同
      const thresholds = [
        ecommerceResponse.body.recommendedConfig.amountThreshold,
        bankResponse.body.recommendedConfig.amountThreshold,
        inventoryResponse.body.recommendedConfig.amountThreshold,
      ];
      const uniqueThresholds = new Set(thresholds);
      expect(uniqueThresholds.size).toBe(3);
    });
  });
});
