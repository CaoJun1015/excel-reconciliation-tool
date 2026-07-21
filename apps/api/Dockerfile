FROM node:18-alpine AS builder

# 安装 pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# 复制根目录的 pnpm 相关文件
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./

# 复制后端代码
COPY apps/api/package.json ./apps/api/

# 安装依赖
RUN pnpm install --frozen-lockfile

# 复制整个项目
COPY . .

# 进入后端目录
WORKDIR /app/apps/api

# 生成 Prisma 客户端
RUN npx prisma generate

# 构建
RUN pnpm build

FROM node:18-alpine

WORKDIR /app

# 复制构建产物
COPY --from=builder /app/apps/api/dist ./dist
COPY --from=builder /app/apps/api/node_modules ./node_modules
COPY --from=builder /app/apps/api/package.json ./
COPY --from=builder /app/apps/api/prisma ./prisma

# 复制根目录的 node_modules 中的一些共享包？不需要，因为后端依赖已经安装在 node_modules 中

EXPOSE 3001

CMD ["node", "dist/main"]