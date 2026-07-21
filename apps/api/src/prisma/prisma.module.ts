/**
 * Prisma 数据库模块
 * 
 * 功能：
 * 1. 注册 PrismaService
 * 2. 导出给其他模块使用
 */

import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
