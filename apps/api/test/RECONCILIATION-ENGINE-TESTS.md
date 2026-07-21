# 对账引擎核心模块测试

## 概述

本测试文件 (`reconciliation-engine.spec.ts`) 覆盖对账引擎的核心功能，遵循TDD原则编写。

## 测试覆盖范围

### 1. 正常匹配场景 (6个用例)
- ✅ 完全相同数据 → 全部matched
- ✅ 金额在误差内 → matched
- ✅ 金额超出误差 → amount_mismatch
- ✅ 需求文档示例数据验证
- ✅ 日期在时间容差内 → matched
- ✅ 日期超出时间容差 → 不匹配

### 2. 单边数据场景 (4个用例)
- ✅ A有B无 → single_side_a
- ✅ B有A无 → single_side_b
- ✅ 两边都有独有数据 → 正确分类
- ✅ B为空时 → 所有A记录标记为single_side_a

### 3. 边界条件 (7个用例)
- ✅ 空文件（只有表头）→ 零计数
- ✅ 主键为空 → 跳过，计入invalid
- ✅ 金额非数字 → 跳过，计入format_error
- ✅ 主键空+金额错误 → 优先计入invalid
- ✅ 大量数据（1000行）→ 正常处理
- ✅ 特殊字符主键 → 正确处理
- ✅ 负数金额 → 正确处理

### 4. 去重功能 (4个用例)
- ✅ 开启去重 → 重复记录只保留一条
- ✅ 关闭去重 → 重复记录保留
- ✅ 两边都有重复记录 → 正确去重并匹配
- ✅ 同主键不同金额 → 去重策略验证

### 5. 统计准确性 (4个用例)
- ✅ 混合场景统计准确
- ✅ 差异总额计算正确
- ✅ 全部匹配时差异总额为0
- ✅ 单边数据不计入差异总额

### 6. API错误处理 (4个用例)
- ✅ 不存在的taskId → 404
- ✅ 无效taskId格式 → 400
- ✅ 重复执行已完成任务 → 409或幂等
- ✅ 文件不存在 → 错误提示

### 7. 结果详情验证 (3个用例)
- ✅ 结果详情分类正确
- ✅ matched记录包含两边数据
- ✅ 单边记录只包含对应边数据

## 总计：32个测试用例

## 运行测试

```bash
# 运行对账引擎测试
cd D:\OH-workspace\excel-reconciliation\apps\api
pnpm test -- --testPathPattern=reconciliation-engine

# 运行所有测试
pnpm test

# 运行测试并生成覆盖率报告
pnpm test:cov
```

## 测试数据说明

### 基础测试数据
```typescript
// 文件A
const fileA = [
  { '订单号': '001', '金额': 100.00, '日期': '2024-01-01' },
  { '订单号': '002', '金额': 200.00, '日期': '2024-01-02' },
  { '订单号': '003', '金额': 300.00, '日期': '2024-01-03' },
  { '订单号': '004', '金额': 400.00, '日期': '2024-01-04' }, // A独有
];

// 文件B
const fileB = [
  { '订单号': '001', '金额': 100.00, '日期': '2024-01-01' }, // 匹配
  { '订单号': '002', '金额': 200.01, '日期': '2024-01-02' }, // 金额差异0.01
  { '订单号': '003', '金额': 350.00, '日期': '2024-01-03' }, // 金额异常
  { '订单号': '005', '金额': 500.00, '日期': '2024-01-05' }, // B独有
];

// 配置
const config = {
  primaryKey: '订单号',
  amountThreshold: 0.01,
  timeToleranceDays: 0,
  dedup: false,
};

// 预期结果
// matched: 2条（001, 002）
// single_side_a: 1条（004）
// single_side_b: 1条（005）
// amount_mismatch: 1条（003）
```

## 接口契约

### POST /api/reconciliation/:taskId/execute

**请求参数**：
- `taskId`: UUID格式的任务ID

**成功响应** (200):
```json
{
  "taskId": "uuid",
  "status": "completed",
  "stats": {
    "totalA": 4,
    "totalB": 4,
    "matchedCount": 2,
    "singleSideCount": 2,
    "mismatchCount": 1,
    "invalidCount": 0,
    "formatErrorCount": 0,
    "totalDifference": 50.00
  }
}
```

**错误响应**：
- 400: taskId格式无效
- 404: 任务不存在
- 409: 任务已执行完成（可选）

### GET /api/reconciliation/:taskId/results

**成功响应** (200):
```json
{
  "taskId": "uuid",
  "matched": [...],
  "singleSideA": [...],
  "singleSideB": [...],
  "amountMismatch": [...],
  "invalid": [...],
  "formatError": [...]
}
```

## 待实现功能

测试用例已编写完成，以下功能需要开发实现：

1. **对账引擎核心逻辑**
   - 文件读取和解析
   - 主键匹配算法
   - 金额/时间容差比较
   - 去重逻辑

2. **API接口**
   - `POST /api/reconciliation/:taskId/execute`
   - `GET /api/reconciliation/:taskId/results`

3. **数据库模型**
   - 对账结果表
   - 匹配详情表

## 注意事项

1. 测试使用真实Excel文件，通过exceljs生成
2. 每个测试都会创建临时文件并在测试后清理
3. 测试依赖文件上传和对账配置模块的正常工作
4. 性能测试（1000行）设置了30秒超时限制

## 下一步

1. 开发对账引擎核心服务 (`ReconciliationEngineService`)
2. 实现对账执行控制器 (`ReconciliationController.execute`)
3. 创建数据库模型和迁移
4. 运行测试验证实现
