# Excel 对账工具

自动化 Excel 文件对账系统，支持自定义匹配规则、异步处理、实时进度推送。

## 功能特性

- **文件上传**：支持 xlsx/csv 格式，最大 50MB
- **列映射验证**：自动识别文件列名，支持预览数据
- **自定义匹配**：主键列、金额误差、时间容差可配置
- **异步处理**：BullMQ 队列，不阻塞页面
- **实时进度**：Socket.IO 推送对账进度
- **结果导出**：带样式的 Excel 报告
- **历史管理**：任务记录、重新下载
- **对账模板**：内置电商、银行、进销存模板

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | React 19 + TypeScript + Tailwind CSS + Vite |
| 后端 | NestJS + TypeScript + Prisma + SQLite |
| 队列 | BullMQ + Redis |
| 实时通信 | Socket.IO |
| 包管理 | pnpm workspace (Monorepo) |
| 部署 | Docker Compose |

## 快速开始

### 环境要求

- Node.js >= 18.0.0
- pnpm >= 8.0.0
- Redis >= 7（可选，异步队列需要）

### Docker 部署（推荐）

```bash
# 克隆项目
git clone <repo-url>
cd excel-reconciliation

# 启动服务
docker-compose up -d

# 访问
# 前端：http://localhost:3000
# 后端：http://localhost:3001/api/health
```

### 手动部署

```bash
# 安装依赖
pnpm install

# 生成数据库
cd apps/api
npx prisma generate
npx prisma db push
cd ../..

# 启动开发服务器
pnpm dev
```

### 访问地址

| 服务 | 地址 |
|------|------|
| 前端 | http://localhost:3000 |
| 后端 | http://localhost:3001 |
| 健康检查 | http://localhost:3001/api/health |

## 项目结构

```
excel-reconciliation/
├── apps/
│   ├── web/                    # React 前端
│   │   ├── src/                # 源代码
│   │   ├── public/             # 静态资源
│   │   ├── package.json
│   │   └── Dockerfile
│   └── api/                    # NestJS 后端
│       ├── src/                # 源代码
│       │   ├── file-upload/    # 文件上传模块
│       │   ├── reconciliation/ # 对账核心模块
│       │   ├── templates/      # 模板模块
│       │   ├── queue/          # 队列模块
│       │   ├── websocket/      # WebSocket 模块
│       │   └── prisma/         # 数据库模块
│       ├── prisma/             # Prisma 配置
│       │   └── schema.prisma   # 数据库模型
│       ├── test/               # 测试文件
│       ├── package.json
│       └── Dockerfile
├── packages/
│   └── shared/                 # 共享类型和工具
│       └── src/
├── docs/                       # 项目文档
├── docker-compose.yml          # Docker 编排配置
├── package.json                # 根配置
├── pnpm-workspace.yaml         # Monorepo 配置
└── README.md
```

## API 文档

### 健康检查

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/health` | GET | 系统健康状态 |

### 文件管理

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/files/upload` | POST | 上传文件（form-data，字段名 `file`） |
| `/api/files/:fileId/columns` | GET | 获取文件列名和行数 |
| `/api/files/:fileId/preview?limit=10` | GET | 预览文件数据 |
| `/api/files/validate-mapping` | POST | 验证列映射配置 |

### 对账任务

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/reconciliation/configure` | POST | 配置对账规则 |
| `/api/reconciliation/tasks` | POST | 创建对账任务 |
| `/api/reconciliation/tasks?page=1&limit=20` | GET | 任务列表（分页） |
| `/api/reconciliation/tasks/:taskId` | GET | 任务详情 |
| `/api/reconciliation/tasks/:taskId` | DELETE | 删除任务 |
| `/api/reconciliation/tasks/:taskId/export` | GET | 重新下载报告 |
| `/api/reconciliation/:taskId/execute` | POST | 执行对账 |
| `/api/reconciliation/:taskId/status` | GET | 任务状态 |
| `/api/reconciliation/:taskId/results?page=1&limit=20&type=matched` | GET | 对账结果（分页+筛选） |
| `/api/reconciliation/:taskId/stats` | GET | 对账统计摘要 |
| `/api/reconciliation/:taskId/export` | GET | 导出 Excel 报告 |

### 对账模板

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/templates` | GET | 获取所有模板列表 |
| `/api/templates/:templateId` | GET | 获取模板详情 |
| `/api/templates/:templateId/apply` | POST | 应用模板配置 |

### 结果筛选类型

| 类型 | 说明 |
|------|------|
| `matched` | 匹配成功 |
| `single_side_a` | 仅存在于文件 A |
| `single_side_b` | 仅存在于文件 B |
| `amount_mismatch` | 金额不匹配 |
| `invalid` | 无效数据 |
| `format_error` | 格式错误 |

## 内置模板

| 模板 ID | 名称 | 适用场景 | 金额容差 | 时间容差 |
|---------|------|----------|----------|----------|
| `ecommerce` | 电商对账 | 订单表 vs 支付平台流水 | 0.01 | 1 天 |
| `bank` | 银行流水对账 | 银行回款流水 vs 内部台账 | 0 | 0 天 |
| `inventory` | 进销存对账 | 出库单据 vs 收款记录 | 0.1 | 3 天 |

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | 3001 | 后端服务端口 |
| `DATABASE_URL` | `file:./dev.db` | SQLite 数据库路径 |
| `REDIS_HOST` | localhost | Redis 地址 |
| `REDIS_PORT` | 6379 | Redis 端口 |
| `NODE_ENV` | development | 运行环境 |

## 开发规范

### 代码风格

- TypeScript 严格模式
- ESLint + Prettier 格式化
- Conventional Commits 提交规范

### 提交规范

```
feat: 添加新功能
fix: 修复 bug
docs: 文档更新
style: 代码格式调整
refactor: 代码重构
test: 测试相关
chore: 构建/工具相关
```

### 常用命令

```bash
# 开发模式（同时启动前后端）
pnpm dev

# 构建项目
pnpm build

# 代码检查
pnpm lint

# 运行测试
pnpm test
```

## 数据库

使用 Prisma ORM + SQLite，数据库文件位于 `apps/api/prisma/dev.db`。

### 数据模型

- `ReconciliationTask`：对账任务表
- `TaskResult`：对账结果表
- `FileRecord`：文件记录表（24 小时自动清理）

### 数据库操作

```bash
# 进入 api 目录
cd apps/api

# 生成 Prisma Client
npx prisma generate

# 同步数据库结构
npx prisma db push

# 查看数据库
npx prisma studio
```

## 许可证

本项目的原创代码和文档采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。除第 2 条列明的 Anthropic 及其他排除对象外，使用者可以使用、修改、分发和销售本项目。再分发时须保留版权和许可声明，并将第 2 条的限制传递给下游。

第三方组件和素材仍按各自的许可条款使用。
