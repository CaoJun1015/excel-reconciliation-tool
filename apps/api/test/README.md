# 数据库模块测试说明

## 测试文件结构

```
test/
├── prisma.spec.ts          # Prisma Schema 和 CRUD 测试
├── prisma-setup.ts         # 测试环境初始化
├── jest-e2e.json           # E2E 测试配置
└── README.md               # 本文件
```

## 测试覆盖范围

### 1. Schema 验证
- ReconciliationTask 表结构和默认值
- TaskResult 表结构和外键关联
- FileRecord 表结构
- 级联删除功能

### 2. CRUD 操作
- 创建任务（带所有必填字段）
- 查询任务（按 ID、按状态）
- 更新任务状态和配置
- 删除任务
- 关联查询（include）

### 3. 边界条件
- 空 JSON 对象
- 复杂嵌套 JSON
- 超长字符串字段
- null 值处理
- 无效外键约束

### 4. 种子数据
- 批量插入测试数据
- 查询验证数据正确性
- 聚合统计

## 运行测试

### 前置条件

1. 安装依赖：
```bash
cd apps/api
pnpm install
```

2. 生成 Prisma Client：
```bash
cd prisma
npx prisma generate
```

3. 创建测试数据库：
```bash
npx prisma db push --accept-data-loss
```

### 运行所有测试

```bash
pnpm test:e2e
```

### 运行特定测试文件

```bash
pnpm test:e2e -- --testPathPattern=prisma.spec.ts
```

### 运行并显示覆盖率

```bash
pnpm test:e2e -- --coverage
```

## 测试数据说明

测试用例使用内存中的 SQLite 数据库（`file:./test.db`），每个测试前会清理数据，确保测试独立性。

### 测试数据示例

```typescript
// 对账任务
{
  fileAPath: '/uploads/file-a.xlsx',
  fileBPath: '/uploads/file-b.xlsx',
  primaryKey: 'transactionId',
  config: {
    amountThreshold: 0.01,
    timeTolerance: 300,
    dedup: true
  }
}

// 对账结果
{
  type: 'matched',           // 匹配成功
  dataA: { id: '001', amount: 100 },
  dataB: { id: '001', amount: 100 },
  difference: { amountDiff: 0 }
}

// 文件记录
{
  originalName: '财务数据A.xlsx',
  storedPath: '/uploads/abc123.xlsx',
  size: 1024 * 50,  // 50KB
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)  // 24小时后
}
```

## 验收标准

| 功能点 | 测试用例 | 状态 |
|--------|---------|------|
| Schema 创建 | 表结构正确、默认值生效 | 待验证 |
| 级联删除 | 删除任务时结果被删除 | 待验证 |
| CRUD 操作 | 增删改查功能完整 | 待验证 |
| 边界条件 | 异常输入处理正确 | 待验证 |
| 种子数据 | 批量插入和查询 | 待验证 |

## 注意事项

1. 测试使用真实 SQLite 数据库，不使用 mock
2. 每个测试前清理数据，确保独立性
3. 测试文件使用 `*.spec.ts` 命名规范
4. 每个测试用例包含场景描述注释
