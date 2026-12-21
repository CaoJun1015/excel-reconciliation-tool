# 部署指南

本文档提供 Excel 对账工具的详细部署说明，支持 Docker 部署和手动部署两种方式。

## 环境要求

### 基础环境

| 依赖 | 最低版本 | 说明 |
|------|----------|------|
| Node.js | >= 18.0.0 | 推荐 LTS 版本 |
| pnpm | >= 8.0.0 | 包管理工具 |
| Redis | >= 7.0 | 可选，异步队列需要 |
| Docker | >= 20.0 | Docker 部署需要 |
| Docker Compose | >= 2.0 | Docker 部署需要 |

### 系统要求

- **内存**：建议 >= 2GB
- **磁盘**：建议 >= 1GB 可用空间
- **操作系统**：Linux / macOS / Windows (WSL2)

## Docker 部署（推荐）

Docker 部署是最简单的方式，自动配置所有依赖服务。

### 1. 克隆项目

```bash
git clone <repo-url>
cd excel-reconciliation
```

### 2. 配置环境变量（可选）

创建 `.env` 文件覆盖默认配置：

```bash
# 数据库路径
DATABASE_URL=file:/app/data/excel-reconciliation.db

# Redis 配置
REDIS_HOST=redis
REDIS_PORT=6379

# 后端端口
API_PORT=3001
```

### 3. 启动服务

```bash
# 构建并启动所有服务
docker-compose up -d

# 查看日志
docker-compose logs -f

# 查看服务状态
docker-compose ps
```

### 4. 访问服务

| 服务 | 地址 | 说明 |
|------|------|------|
| 前端 | http://localhost:3000 | React 应用 |
| 后端 | http://localhost:3001 | NestJS API |
| 健康检查 | http://localhost:3001/api/health | 服务状态 |
| Redis | localhost:6379 | 消息队列 |

### 5. 常用命令

```bash
# 停止服务
docker-compose down

# 停止并删除数据卷
docker-compose down -v

# 重新构建并启动
docker-compose up -d --build

# 查看后端日志
docker-compose logs -f backend

# 进入后端容器
docker exec -it excel-reconciliation-backend-1 sh
```

### Docker 服务架构

```
┌─────────────────────────────────────────────────────────────┐
│                      Docker Compose                         │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐     │
│  │  Frontend   │    │   Backend   │    │    Redis    │     │
│  │  (Nginx)    │───>│  (NestJS)   │───>│  (Queue)    │     │
│  │  Port: 3000 │    │  Port: 3001 │    │  Port: 6379 │     │
│  └─────────────┘    └─────────────┘    └─────────────┘     │
│                            │                                │
│                            ▼                                │
│                     ┌─────────────┐                         │
│                     │   SQLite    │                         │
│                     │  (Volume)   │                         │
│                     └─────────────┘                         │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

## 手动部署

适用于开发环境或需要自定义配置的场景。

### 1. 安装依赖

```bash
# 克隆项目
git clone <repo-url>
cd excel-reconciliation

# 安装 Node.js 依赖
pnpm install
```

### 2. 配置环境变量

在 `apps/api` 目录下创建 `.env` 文件：

```bash
# 数据库配置
DATABASE_URL=file:./dev.db

# Redis 配置（可选）
REDIS_HOST=localhost
REDIS_PORT=6379

# 服务端口
PORT=3001

# 运行环境
NODE_ENV=development
```

### 3. 配置 Redis（可选）

如果需要异步队列功能，需要安装并启动 Redis：

**macOS (Homebrew)**
```bash
brew install redis
brew services start redis
```

**Ubuntu/Debian**
```bash
sudo apt update
sudo apt install redis-server
sudo systemctl start redis
```

**Windows**
下载并安装 Redis for Windows，或使用 Docker：
```bash
docker run -d --name redis -p 6379:6379 redis:7-alpine
```

### 4. 初始化数据库

```bash
# 进入后端目录
cd apps/api

# 生成 Prisma Client
npx prisma generate

# 同步数据库结构
npx prisma db push

# 返回项目根目录
cd ../..
```

### 5. 启动开发服务器

```bash
# 同时启动前端和后端
pnpm dev
```

启动后：
- 前端：http://localhost:3000
- 后端：http://localhost:3001
- 健康检查：http://localhost:3001/api/health

### 6. 生产环境构建

```bash
# 构建项目
pnpm build

# 启动后端（生产模式）
cd apps/api
node dist/main
```

生产环境建议使用 PM2 管理进程：

```bash
# 安装 PM2
npm install -g pm2

# 启动后端
cd apps/api
pm2 start dist/main.js --name excel-reconciliation-api

# 启动前端（使用 Nginx 或 serve）
cd ../..
pm2 serve apps/web/dist 3000 --name excel-reconciliation-web --spa
```

## 配置说明

### 数据库配置

数据库使用 SQLite，数据文件位置：

| 环境 | 路径 |
|------|------|
| 开发环境 | `apps/api/prisma/dev.db` |
| Docker | `/app/data/excel-reconciliation.db` |

**修改数据库路径**：

编辑 `apps/api/.env`：
```bash
DATABASE_URL=file:/path/to/your/database.db
```

### 文件存储配置

上传文件存储在 `apps/api/uploads/` 目录，24 小时后自动清理。

**修改存储路径**：

编辑 `apps/api/src/file-upload/file-upload.service.ts` 中的上传目录配置。

### Redis 配置

Redis 用于 BullMQ 异步队列，如果不配置 Redis，对账任务将同步执行。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `REDIS_HOST` | localhost | Redis 地址 |
| `REDIS_PORT` | 6379 | Redis 端口 |

**禁用 Redis**：

如果不使用 Redis，需要修改队列模块配置，将队列处理改为同步模式。

### 端口配置

| 服务 | 默认端口 | 环境变量 |
|------|----------|----------|
| 前端 | 3000 | Vite 配置 |
| 后端 | 3001 | `PORT` |
| Redis | 6379 | `REDIS_PORT` |

### CORS 配置

后端默认允许所有来源的 CORS 请求。如需限制，编辑 `apps/api/src/main.ts`：

```typescript
app.enableCors({
  origin: ['http://localhost:3000', 'https://your-domain.com'],
  credentials: true,
});
```

## Nginx 配置（生产环境）

如果使用 Nginx 反向代理：

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 前端静态文件
    location / {
        root /path/to/apps/web/dist;
        try_files $uri $uri/ /index.html;
    }

    # 后端 API
    location /api/ {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # WebSocket
    location /socket.io/ {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

## SSL/HTTPS 配置

推荐使用 Let's Encrypt 配置 HTTPS：

```bash
# 安装 Certbot
sudo apt install certbot python3-certbot-nginx

# 获取证书
sudo certbot --nginx -d your-domain.com

# 自动续期
sudo certbot renew --dry-run
```

## 常见问题

### 1. 端口被占用

```bash
# 查看端口占用
lsof -i :3000
lsof -i :3001

# 杀死进程
kill -9 <PID>
```

### 2. Redis 连接失败

```bash
# 检查 Redis 状态
redis-cli ping

# 启动 Redis
redis-server
```

### 3. 数据库锁定

SQLite 不支持高并发写入，如遇锁定问题：
- 检查是否有多个进程同时写入
- 考虑迁移到 PostgreSQL

### 4. 文件上传失败

- 检查文件大小是否超过 50MB
- 检查 `apps/api/uploads/` 目录权限
- 检查磁盘空间

### 5. Prisma 生成失败

```bash
# 清除缓存
rm -rf node_modules/.prisma
rm -rf apps/api/node_modules/.prisma

# 重新生成
cd apps/api
npx prisma generate
```

## 监控与日志

### Docker 日志

```bash
# 查看所有服务日志
docker-compose logs -f

# 查看特定服务日志
docker-compose logs -f backend
docker-compose logs -f frontend
docker-compose logs -f redis
```

### 应用日志

后端日志输出到 stdout，可通过 PM2 或 systemd 管理：

```bash
# PM2 日志
pm2 logs excel-reconciliation-api

# 查看错误日志
pm2 logs excel-reconciliation-api --err
```

### 健康检查

```bash
# 检查后端状态
curl http://localhost:3001/api/health

# 预期响应
{
  "status": "ok",
  "timestamp": "2026-07-21T05:00:42.724Z",
  "service": "excel-reconciliation-api"
}
```

## 备份与恢复

### 数据库备份

```bash
# 备份 SQLite 数据库
cp apps/api/prisma/dev.db apps/api/prisma/dev.db.backup

# Docker 环境
docker cp excel-reconciliation-backend-1:/app/data/excel-reconciliation.db ./backup/
```

### 数据库恢复

```bash
# 恢复数据库
cp apps/api/prisma/dev.db.backup apps/api/prisma/dev.db

# Docker 环境
docker cp ./backup/excel-reconciliation.db excel-reconciliation-backend-1:/app/data/
docker-compose restart backend
```

## 更新升级

```bash
# 拉取最新代码
git pull

# 更新依赖
pnpm install

# 重新构建
pnpm build

# Docker 环境
docker-compose down
docker-compose up -d --build
```

## 许可证

本项目采用 [MITNC-1.0](../LICENSE)。
