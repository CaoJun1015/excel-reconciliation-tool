/**
 * Prisma 测试环境初始化
 * 
 * 功能：
 * 1. 设置测试数据库连接
 * 2. 提供全局 setup/teardown
 */

import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';
import { join } from 'path';

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'file:./test.db',
    },
  },
});

// 全局 setup：运行 migration
beforeAll(async () => {
  const prismaDir = join(__dirname, '..', 'prisma');
  
  try {
    // 生成 Prisma Client
    execSync('npx prisma generate', {
      cwd: prismaDir,
      stdio: 'inherit',
    });

    // 运行 migration（创建数据库表）
    execSync('npx prisma db push --accept-data-loss', {
      cwd: prismaDir,
      env: {
        ...process.env,
        DATABASE_URL: 'file:./test.db',
      },
      stdio: 'inherit',
    });
  } catch (error) {
    console.error('Prisma setup failed:', error);
    throw error;
  }

  await prisma.$connect();

  // 种子数据：预设一条已过期的文件记录，供 column-mapping 测试410场景使用
  await prisma.fileRecord.upsert({
    where: { id: 'expired-file-id-12345' },
    create: {
      id: 'expired-file-id-12345',
      originalName: 'expired.xlsx',
      storedPath: '/tmp/expired.xlsx',
      size: 0,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      expiresAt: new Date('2020-01-01'),
    },
    update: {
      expiresAt: new Date('2020-01-01'),
    },
  });
});

// 全局 teardown：清理测试数据
afterAll(async () => {
  // 清理所有表数据
  await prisma.taskResult.deleteMany();
  await prisma.reconciliationTask.deleteMany();
  await prisma.fileRecord.deleteMany();
  
  await prisma.$disconnect();
});

export { prisma };
