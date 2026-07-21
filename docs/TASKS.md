# Excel 对账工具 - 任务拆分

> 基于 PRD v1.0
> 更新日期：2026-07-19

---

## 任务依赖图

```
T01 项目初始化
  ↓
T02 数据库设计
  ↓
T03 文件上传模块 ← T02
  ↓
T04 列映射配置 ← T03
  ↓
T05 对账规则配置 ← T04
  ↓
T06 对账引擎核心 ← T05
  ↓
T07 结果展示 ← T06
  ↓
T08 Excel导出 ← T06
  ↓
T09 异步队列改造 ← T06
  ↓
T10 WebSocket进度 ← T09
  ↓
T11 历史记录管理 ← T09
  ↓
T12 对账模板 ← T05
  ↓
T13 Docker部署 ← ALL
  ↓
T14 文档与截图 ← T13
```

---

## 任务卡片

### T01: 项目初始化

**描述：** 搭建Monorepo项目骨架，配置开发环境

**输入：** 无

**输出：**
- 可运行的前后端空项目
- 统一的TypeScript配置
- ESLint + Prettier配置
- Git仓库初始化

**验收标准：**
- [ ] `pnpm dev` 可同时启动前后端
- [ ] 前端访问 http://localhost:3000 显示页面
- [ ] 后端访问 http://localhost:3001/api/health 返回200
- [ ] ESLint零warning

**依赖：** 无

---

### T02: 数据库设计与Prisma配置

**描述：** 设计数据库Schema，配置Prisma ORM

**输入：** PRD中的数据分类定义

**输出：**
- Prisma Schema文件
- 数据库迁移文件
- 基础CRUD工具函数

**验收标准：**
- [ ] Schema包含：ReconciliationTask、TaskResult、FileRecord
- [ ] `prisma migrate dev` 执行成功
- [ ] 有种子数据脚本可插入测试数据

**依赖：** T01

**数据模型：**
```prisma
model ReconciliationTask {
  id          String   @id @default(uuid())
  status      String   // pending | processing | completed | failed
  fileAPath   String
  fileBPath   String
  primaryKey  String
  config      Json     // { amountThreshold, timeTolerance, dedup }
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  results     TaskResult[]
}

model TaskResult {
  id          String   @id @default(uuid())
  taskId      String
  task        ReconciliationTask @relation(fields: [taskId], references: [id])
  type        String   // matched | single_side | amount_mismatch
  dataA       Json?
  dataB       Json?
  difference  Json?
}
```

---

### T03: 文件上传模块

**描述：** 实现前端文件上传组件 + 后端文件接收API

**输入：** 用户选择的xlsx/csv文件

**输出：**
- 前端：拖拽上传组件，显示文件信息
- 后端：文件接收API，返回文件解析后的列名列表

**验收标准：**
- [ ] 支持拖拽和点击上传
- [ ] 文件大小超过50MB时前端拦截提示
- [ ] 只接受.xlsx和.csv格式
- [ ] 上传成功后返回文件列名列表
- [ ] 损坏文件返回友好错误信息
- [ ] 测试用例覆盖：正常上传、格式错误、文件过大、文件损坏

**依赖：** T01

**API设计：**
```
POST /api/files/upload
Content-Type: multipart/form-data

Response:
{
  "fileId": "uuid",
  "filename": "orders.xlsx",
  "columns": ["订单号", "金额", "日期", "状态"],
  "rowCount": 10000
}
```

---

### T04: 列映射配置组件

**描述：** 前端组件，让用户选择两份文件的主键列

**输入：** T03返回的列名列表

**输出：**
- 列映射配置组件
- 主键选择下拉框
- 预览匹配逻辑

**验收标准：**
- [ ] 显示文件A和文件B的列名下拉框
- [ ] 只显示两份文件共有的列名
- [ ] 选择主键后显示预览（前10行数据）
- [ ] 未选择主键时禁用"下一步"按钮
- [ ] 测试用例覆盖：正常选择、无共有列、空文件

**依赖：** T03

---

### T05: 对账规则配置

**描述：** 配置金额误差、时间容差、去重开关等规则

**输入：** 用户配置的规则参数

**输出：**
- 规则配置表单组件
- 规则校验逻辑（Zod Schema）

**验收标准：**
- [ ] 金额误差输入框，范围0-1元，默认0
- [ ] 时间容差输入框，范围0-30天，默认0
- [ ] 去重开关，默认关闭
- [ ] 表单校验：非法值提示错误
- [ ] 配置预览：显示当前规则摘要
- [ ] 测试用例覆盖：边界值、非法输入、默认值

**依赖：** T04

**Zod Schema：**
```typescript
const ReconciliationConfigSchema = z.object({
  primaryKey: z.string().min(1),
  amountThreshold: z.number().min(0).max(1).default(0),
  timeToleranceDays: z.number().int().min(0).max(30).default(0),
  dedup: z.boolean().default(false),
});
```

---

### T06: 对账引擎核心

**描述：** 实现核心对账匹配算法

**输入：**
- 文件A数据流
- 文件B数据流
- 对账规则配置

**输出：**
- 三类数据：matched、single_side、amount_mismatch
- 统计摘要：匹配数、差异数、单边数、差异总额

**验收标准：**
- [ ] 流式读取文件，不一次性加载全部数据
- [ ] 正确分类三类数据
- [ ] 金额误差在阈值内视为匹配
- [ ] 时间容差在范围内视为匹配
- [ ] 去重开关开启时自动去除重复记录
- [ ] 空值行跳过，计入"无效数据"
- [ ] 非数字金额跳过，计入"格式错误"
- [ ] 测试用例覆盖：正常匹配、金额差异、时间差异、单边数据、空值、格式错误、大数据量

**依赖：** T05

**核心接口：**
```typescript
interface ReconciliationResult {
  matched: MatchedRecord[];
  singleSideA: SingleSideRecord[];
  singleSideB: SingleSideRecord[];
  amountMismatch: MismatchRecord[];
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
```

---

### T07: 结果展示组件

**描述：** 前端表格展示对账结果，支持筛选和高亮

**输入：** T06返回的对账结果

**输出：**
- 统计摘要卡片
- 结果表格组件（虚拟滚动）
- 筛选器（只看差异/只看匹配）

**验收标准：**
- [ ] 统计卡片显示：匹配数、差异数、单边数、差异总额
- [ ] 表格使用虚拟滚动，支持50万行不卡顿
- [ ] 差异行红色高亮，单边行黄色，匹配行绿色
- [ ] 筛选器可切换：全部/只看差异/只看匹配
- [ ] 点击行可展开查看详情（A文件数据 vs B文件数据）
- [ ] 测试用例覆盖：正常渲染、空结果、大数据量、筛选切换

**依赖：** T06

---

### T08: Excel导出功能

**描述：** 后端生成带样式的Excel报告

**输入：** T06返回的对账结果

**输出：**
- Excel文件流
- 差异行标红单元格
- 正常行标绿

**验收标准：**
- [ ] 导出的Excel包含三个Sheet：匹配数据、单边数据、金额异常
- [ ] 差异行单元格标红背景
- [ ] 匹配行单元格标绿背景
- [ ] 文件名包含日期和任务ID
- [ ] 大数据量导出不超时（5分钟内）
- [ ] 测试用例覆盖：正常导出、空数据、大数据量、样式正确性

**依赖：** T06

**API设计：**
```
GET /api/tasks/:taskId/export
Response: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
```

---

### T09: 异步队列改造

**描述：** 将同步对账改为BullMQ异步队列处理

**输入：** T06的对账逻辑

**输出：**
- BullMQ队列配置
- 任务状态机：pending → processing → completed/failed
- 任务ID返回给前端

**验收标准：**
- [ ] 提交对账任务后立即返回任务ID
- [ ] 后台异步执行对账，不阻塞前端
- [ ] 任务状态可查询：GET /api/tasks/:id
- [ ] 任务失败时状态变为failed，记录错误信息
- [ ] 最多同时运行10个任务，超出排队等待
- [ ] 测试用例覆盖：正常执行、任务失败、并发限制

**依赖：** T06

**API设计：**
```
POST /api/tasks
Body: { fileIdA, fileIdB, primaryKey, config }
Response: { taskId: "uuid", status: "pending" }

GET /api/tasks/:id
Response: { taskId, status, progress, stats?, error? }
```

---

### T10: WebSocket进度推送

**描述：** 实时推送对账进度到前端

**输入：** T09的任务执行过程

**输出：**
- Socket.IO服务端配置
- 进度事件：解析行数、匹配进度、完成通知
- 前端进度条组件

**验收标准：**
- [ ] 前端连接WebSocket后实时显示进度
- [ ] 进度事件包含：解析行数、已匹配数、百分比
- [ ] 任务完成时推送完成通知
- [ ] 任务失败时推送错误信息
- [ ] 断线自动重连
- [ ] 测试用例覆盖：正常推送、断线重连、任务失败

**依赖：** T09

**事件定义：**
```typescript
// 服务端 → 客户端
'progress': { taskId, phase, current, total, percentage }
'completed': { taskId, stats }
'failed': { taskId, error }
```

---

### T11: 历史记录管理

**描述：** 保存对账任务历史，支持回看和重新下载

**输入：** T09的任务数据

**输出：**
- 任务列表页面
- 任务详情页面
- 重新下载报告功能

**验收标准：**
- [ ] 任务列表显示：任务ID、创建时间、状态、文件名
- [ ] 列表支持分页，每页20条
- [ ] 点击任务可查看详情和结果
- [ ] 可重新下载Excel报告
- [ ] 测试用例覆盖：列表渲染、分页、详情查看、下载

**依赖：** T09

**API设计：**
```
GET /api/tasks?page=1&limit=20
Response: { items: Task[], total: number, page: number }

GET /api/tasks/:id
Response: { task: TaskDetail }
```

---

### T12: 对账模板

**描述：** 内置3套常用对账模板，开箱即用

**输入：** 无

**输出：**
- 模板数据配置
- 模板选择组件
- 一键应用模板配置

**验收标准：**
- [ ] 内置模板：电商对账、银行流水、进销存
- [ ] 每个模板预设：主键列名、金额列名、时间列名、推荐误差
- [ ] 选择模板后自动填充配置表单
- [ ] 用户可基于模板微调配置
- [ ] 测试用例覆盖：模板加载、配置应用、自定义修改

**依赖：** T05

**模板数据：**
```typescript
const TEMPLATES = {
  ecommerce: {
    name: '电商对账',
    description: '订单表 vs 支付平台流水',
    primaryKey: '订单号',
    amountField: '金额',
    timeField: '下单时间',
    amountThreshold: 0.01,
    timeToleranceDays: 1,
  },
  bank: { ... },
  inventory: { ... },
};
```

---

### T13: Docker部署

**描述：** Docker Compose一键部署整套服务

**输入：** 所有功能模块

**输出：**
- Dockerfile（前端、后端）
- docker-compose.yml
- 环境变量配置

**验收标准：**
- [ ] `docker-compose up -d` 一键启动所有服务
- [ ] 包含服务：前端、后端、Redis、SQLite
- [ ] 数据持久化：SQLite数据文件挂载到宿主机
- [ ] 健康检查：所有服务启动后可访问
- [ ] 测试用例覆盖：首次启动、数据持久化、服务重启

**依赖：** T01-T12

**docker-compose.yml 结构：**
```yaml
services:
  frontend:
    build: ./apps/web
    ports: ["3000:3000"]
  backend:
    build: ./apps/api
    ports: ["3001:3001"]
    depends_on: [redis]
  redis:
    image: redis:7-alpine
    volumes: ["redis-data:/data"]
```

---

### T14: 文档与截图

**描述：** 编写README、功能截图、部署文档

**输入：** 完成的项目

**输出：**
- README.md（项目介绍、功能截图、快速开始）
- 部署文档
- 功能演示截图/视频

**验收标准：**
- [ ] README包含：项目简介、功能列表、技术栈、快速开始、截图
- [ ] 部署文档包含：环境要求、配置说明、启动命令
- [ ] 至少5张功能截图
- [ ] 可选：1分钟演示视频

**依赖：** T13

---

## 开发顺序

### Phase 1（第1周）：MVP核心

1. **T01** 项目初始化（0.5天）
2. **T02** 数据库设计（0.5天）
3. **T03** 文件上传模块（1天）
4. **T04** 列映射配置（0.5天）
5. **T05** 对账规则配置（0.5天）
6. **T06** 对账引擎核心（2天）
7. **T07** 结果展示（1天）
8. **T08** Excel导出（0.5天）

### Phase 2（第2周前半）：增强功能

9. **T09** 异步队列改造（1天）
10. **T10** WebSocket进度（0.5天）
11. **T11** 历史记录管理（0.5天）
12. **T12** 对账模板（0.5天）

### Phase 3（第2周后半）：部署与打磨

13. **T13** Docker部署（0.5天）
14. **T14** 文档与截图（0.5天）

---

## 任务分配建议

每个任务卡片可以独立交给子agent执行，建议：

| 任务 | Agent | 备注 |
|------|-------|------|
| T01-T02 | code-writer | 基础架构 |
| T03-T05 | code-writer | 前端组件 + API |
| T06 | code-writer + qa-tester | 核心算法，需要详细测试 |
| T07-T08 | code-writer | 前端展示 |
| T09-T12 | code-writer | 后端增强 |
| T13-T14 | code-writer | 部署与文档 |
