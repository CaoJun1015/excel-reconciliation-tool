FROM node:18-alpine AS builder

# 安装 pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# 复制根目录的 pnpm 相关文件
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./

# 复制前端代码
COPY apps/web/package.json ./apps/web/

# 安装依赖
RUN pnpm install --frozen-lockfile

# 复制整个项目（因为 monorepo，但只构建前端）
COPY . .

# 进入前端目录并构建
WORKDIR /app/apps/web
RUN pnpm build

FROM nginx:alpine

# 复制构建产物
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

# 复制 nginx 配置
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]