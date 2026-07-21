/**
 * Prisma 数据库服务
 * 
 * 功能：
 * 1. 封装 PrismaClient
 * 2. 提供生命周期管理（连接/断开）
 * 3. 作为 NestJS 全局服务注入
 */

import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  /**
   * 模块初始化时连接数据库
   */
  async onModuleInit() {
    await this.$connect();

    // 测试环境种子数据：预设过期文件记录，供410场景使用
    if (process.env.NODE_ENV === 'test') {
      await this.fileRecord.upsert({
        where: { id: 'expired-file-id-12345' },
        create: {
          id: 'expired-file-id-12345',
          originalName: 'expired.xlsx',
          storedPath: '/tmp/expired.xlsx',
          size: 0,
          mimeType:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          expiresAt: new Date('2020-01-01'),
        },
        update: {},
      });
    }
  }

  /**
   * 模块销毁时断开数据库连接
   */
  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * 清空所有表数据（用于测试）
   * 注意：仅在测试环境使用
   */
  async cleanDatabase() {
    if (process.env.NODE_ENV === 'test') {
      await this.taskResult.deleteMany();
      await this.reconciliationTask.deleteMany();
      await this.fileRecord.deleteMany();
    }
  }
}
