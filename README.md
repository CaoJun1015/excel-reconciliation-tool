# Excel 对账系统

基于 Monorepo 架构的 Excel 对账系统，使用 pnpm workspace 管理多个包。

## 项目结构

```
excel-reconciliation/
├── apps/
│   ├── web/          # React前端 (Vite + React + TypeScript + Tailwind CSS)
│   └── api/          # NestJS后端
├── packages/
│   └── shared/       # 共享类型和工具函数
├── docs/             # 项目文档
├── package.json      # 根配置
├── pnpm-workspace.yaml
└── tsconfig.json     # 根TS配置
```

## 技术栈

- **前端**: React 18 + TypeScript + Tailwind CSS + Vite
- **后端**: NestJS + TypeScript
- **包管理**: pnpm workspace
- **代码规范**: ESLint + Prettier

## 快速开始

### 安装依赖

```bash
pnpm install
```

### 开发模式

同时启动前端和后端：

```bash
pnpm dev
```

- 前端: http://localhost:3000
- 后端: http://localhost:3001
- 健康检查: http://localhost:3001/api/health

### 构建

```bash
pnpm build
```

### 代码检查

```bash
pnpm lint
```

## 主要功能

### 健康检查接口

- **URL**: `GET /api/health`
- **响应**:
  ```json
  {
    "status": "ok",
    "timestamp": "2026-07-21T05:00:42.724Z",
    "service": "excel-reconciliation-api"
  }
  ```

### 前端页面

- 显示系统状态
- 检查后端健康状态
- 响应式设计

## 开发规范

### 代码风格

- TypeScript 严格模式
- ESLint 零警告
- Prettier 格式化

### 提交规范

使用 Conventional Commits 规范：

```
feat: 添加新功能
fix: 修复bug
docs: 文档更新
style: 代码格式调整
refactor: 代码重构
test: 测试相关
chore: 构建/工具相关
```

## 目录说明

### apps/web

React 前端应用，使用 Vite 构建，Tailwind CSS 样式。

### apps/api

NestJS 后端应用，提供 RESTful API。

### packages/shared

共享类型定义和工具函数，供前端和后端使用。

## 环境要求

- Node.js >= 18.0.0
- pnpm >= 8.0.0

## 许可证

私有项目