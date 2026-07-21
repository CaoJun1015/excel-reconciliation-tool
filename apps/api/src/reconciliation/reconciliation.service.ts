import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { QueueService } from '../queue/queue.service';
import { ConfigureReconciliationDto } from './dto/configure-reconciliation.dto';
import { v4 as uuidv4 } from 'uuid';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';

/** 对账配置接口 */
interface ReconciliationConfig {
  primaryKey: string;
  amountThreshold: number;
  timeToleranceDays: number;
  dedup: boolean;
}

/** 匹配结果接口 */
interface MatchResult {
  category: 'matched' | 'single_side_a' | 'single_side_b' | 'amount_mismatch' | 'invalid' | 'format_error';
  primaryKey: string | null;
  dataA?: Record<string, unknown>;
  dataB?: Record<string, unknown>;
  amountDifference?: number;
  reason?: string;
}

/** 结果分类类型 */
type ResultCategory = 'matched' | 'single_side_a' | 'single_side_b' | 'amount_mismatch';

/** 对账统计结果 */
interface ReconciliationStats {
  totalA: number;
  totalB: number;
  matchedCount: number;
  singleSideCount: number;
  mismatchCount: number;
  invalidCount: number;
  formatErrorCount: number;
  totalDifference: number;
}

/** 验证后的记录 */
interface ValidatedRecord {
  isValid: boolean;
  category?: 'invalid' | 'format_error';
  reason?: string;
  data: Record<string, unknown>;
}

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fileUploadService: FileUploadService,
    private readonly queueService: QueueService,
  ) {}

  /**
   * 配置对账规则并创建对账任务
   *
   * @param dto 配置参数
   * @returns 任务ID、状态和配置
   */
  async configure(dto: ConfigureReconciliationDto) {
    // 1. 验证文件存在且未过期
    await this.validateFiles(dto.fileIdA, dto.fileIdB);

    // 2. 验证主键有效性（必须在共有列中）
    await this.validatePrimaryKey(dto.fileIdA, dto.fileIdB, dto.primaryKey);

    // 3. 创建任务记录
    const task = await this.createTask(dto);

    // 4. 返回响应
    return {
      taskId: task.id,
      status: task.status,
      config: {
        primaryKey: dto.primaryKey,
        amountThreshold: dto.amountThreshold,
        timeToleranceDays: dto.timeToleranceDays,
        dedup: dto.dedup,
      },
      createdAt: task.createdAt.toISOString(),
    };
  }

  /**
   * 异步提交对账任务到队列
   *
   * @param taskId 任务ID
   * @returns 任务提交结果
   */
  async executeAsync(taskId: string) {
    // 1. 验证任务存在
    await this.getTaskOrThrow(taskId);

    // 2. 提交到队列
    const result = await this.queueService.submitTask(taskId);

    // 3. 更新任务状态为 pending
    await this.prisma.reconciliationTask.update({
      where: { id: taskId },
      data: { status: 'pending' },
    });

    return result;
  }

  /**
   * 获取任务状态
   *
   * @param taskId 任务ID
   * @returns 任务状态信息
   */
  async getTaskStatus(taskId: string) {
    // 1. 验证任务存在
    await this.getTaskOrThrow(taskId);

    // 2. 从队列服务获取状态
    return this.queueService.getTaskStatus(taskId);
  }

  /**
   * 执行对账任务
   *
   * @param taskId 任务ID
   * @returns 对账执行结果
   */
  async executeReconciliation(taskId: string) {
    // 1. 获取任务记录
    const task = await this.getTaskOrThrow(taskId);

    // 2. 解析配置（primaryKey 单独存储在 task 表中）
    const configBase = JSON.parse(task.config);
    const config: ReconciliationConfig = {
      primaryKey: task.primaryKey,
      amountThreshold: configBase.amountThreshold ?? 0,
      timeToleranceDays: configBase.timeToleranceDays ?? 0,
      dedup: configBase.dedup ?? false,
    };

    // 3. 读取两份文件数据
    const dataA = await this.readFileData(task.fileAPath);
    const dataB = await this.readFileData(task.fileBPath);

    // 4. 执行匹配
    const { matched, singleSideA, singleSideB, amountMismatch, invalid, formatError } =
      this.matchRecords(dataA, dataB, config);

    // 5. 计算统计信息
    const stats = this.calculateStats(
      dataA.length,
      dataB.length,
      matched,
      singleSideA,
      singleSideB,
      amountMismatch,
      invalid,
      formatError,
    );

    // 6. 保存结果到数据库
    await this.saveResults(taskId, matched, singleSideA, singleSideB, amountMismatch, invalid, formatError);

    // 7. 更新任务状态为已完成，记录完成时间
    await this.prisma.reconciliationTask.update({
      where: { id: taskId },
      data: { status: 'completed', completedAt: new Date() },
    });

    return {
      taskId,
      status: 'completed',
      stats,
    };
  }

  /**
   * 获取对账结果（支持分页和类型筛选）
   *
   * @param taskId 任务ID
   * @param page 页码（≥1）
   * @param limit 每页条数（1~100）
   * @param type 筛选类型，undefined 表示不筛选
   * @returns { taskId, pagination, results }
   */
  async getResults(
    taskId: string,
    page: number = 1,
    limit: number = 20,
    type?: string,
  ) {
    // 验证任务存在
    await this.getTaskOrThrow(taskId);

    // 构建查询条件
    const where: { taskId: string; type?: string } = { taskId };
    if (type) {
      where.type = type;
    }

    // 查询总数
    const total = await this.prisma.taskResult.count({ where });

    // 计算分页
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const skip = (page - 1) * limit;

    // 查询当前页数据
    const records = await this.prisma.taskResult.findMany({
      where,
      skip,
      take: limit,
      orderBy: { id: 'asc' },
    });

    // 映射为前端所需格式
    const results = records.map((r) => ({
      category: r.type as ResultCategory,
      primaryKey: r.primaryKey ?? '',
      dataA: r.dataA ? (JSON.parse(r.dataA) as Record<string, unknown>) : undefined,
      dataB: r.dataB ? (JSON.parse(r.dataB) as Record<string, unknown>) : undefined,
      amountDifference: r.difference ? parseFloat(r.difference) : undefined,
    }));

    return {
      taskId,
      pagination: { page, limit, total, totalPages },
      results,
    };
  }

  /**
   * 获取对账统计摘要
   *
   * 从已保存的 TaskResult 记录中聚合统计数据：
   * - totalA / totalB：通过 dataA / dataB 是否存在来计数
   * - 各分类计数：按 type 字段分组
   * - totalDifference：amount_mismatch 类型的差异绝对值之和
   *
   * @param taskId 任务ID
   * @returns { taskId, stats }
   */
  async getStats(taskId: string) {
    // 验证任务存在
    await this.getTaskOrThrow(taskId);

    // 查询该任务的所有结果
    const results = await this.prisma.taskResult.findMany({
      where: { taskId },
    });

    // 聚合统计
    const stats: ReconciliationStats = {
      totalA: 0,
      totalB: 0,
      matchedCount: 0,
      singleSideCount: 0,
      mismatchCount: 0,
      invalidCount: 0,
      formatErrorCount: 0,
      totalDifference: 0,
    };

    for (const r of results) {
      // dataA 存在 → 属于文件A的记录
      if (r.dataA) stats.totalA++;
      // dataB 存在 → 属于文件B的记录
      if (r.dataB) stats.totalB++;

      switch (r.type) {
        case 'matched':
          stats.matchedCount++;
          break;
        case 'single_side_a':
        case 'single_side_b':
          stats.singleSideCount++;
          break;
        case 'amount_mismatch':
          stats.mismatchCount++;
          if (r.difference) {
            stats.totalDifference += parseFloat(r.difference);
          }
          break;
        case 'invalid':
          stats.invalidCount++;
          break;
        case 'format_error':
          stats.formatErrorCount++;
          break;
      }
    }

    // 浮点精度修正
    stats.totalDifference = parseFloat(stats.totalDifference.toFixed(2));

    return { taskId, stats };
  }

  /**
   * 获取任务列表（分页，按创建时间倒序）
   *
   * @param page 页码（≥1）
   * @param limit 每页条数（1~100）
   * @returns { pagination, tasks }
   */
  async getTaskList(
    page: number = 1,
    limit: number = 20,
  ): Promise<{
    pagination: { page: number; limit: number; total: number; totalPages: number };
    tasks: { taskId: string; status: string; primaryKey: string; createdAt: string; completedAt: string | null }[];
  }> {
    // 查询总数
    const total = await this.prisma.reconciliationTask.count();

    // 计算分页
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const skip = (page - 1) * limit;

    // 查询当前页数据，按创建时间倒序
    const records = await this.prisma.reconciliationTask.findMany({
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
    });

    // 映射为摘要格式
    const tasks = records.map((task) => ({
      taskId: task.id,
      status: task.status,
      primaryKey: task.primaryKey,
      createdAt: task.createdAt.toISOString(),
      completedAt: task.completedAt ? task.completedAt.toISOString() : null,
    }));

    return {
      pagination: { page, limit, total, totalPages },
      tasks,
    };
  }

  /**
   * 获取任务详情（含配置、文件信息、统计信息）
   *
   * @param taskId 任务ID
   * @returns 任务详情
   */
  async getTaskDetail(taskId: string) {
    // 验证任务存在
    const task = await this.getTaskOrThrow(taskId);

    // 解析配置
    const configBase = JSON.parse(task.config);

    // 获取文件信息
    const fileARecord = await this.prisma.fileRecord.findUnique({
      where: { id: task.fileAPath },
    });
    const fileBRecord = await this.prisma.fileRecord.findUnique({
      where: { id: task.fileBPath },
    });

    // 统计文件行数（通过读取结果中的 dataA/dataB 计数）
    const fileARowCount = await this.prisma.taskResult.count({
      where: { taskId, dataA: { not: null } },
    });
    const fileBRowCount = await this.prisma.taskResult.count({
      where: { taskId, dataB: { not: null } },
    });

    // 获取统计信息
    const statsResult = await this.getStats(taskId);

    return {
      taskId: task.id,
      status: task.status,
      config: {
        primaryKey: task.primaryKey,
        amountThreshold: configBase.amountThreshold ?? 0,
        timeToleranceDays: configBase.timeToleranceDays ?? 0,
        dedup: configBase.dedup ?? false,
      },
      fileA: {
        filename: fileARecord?.originalName ?? 'unknown',
        rowCount: fileARowCount,
      },
      fileB: {
        filename: fileBRecord?.originalName ?? 'unknown',
        rowCount: fileBRowCount,
      },
      stats: statsResult.stats,
      createdAt: task.createdAt.toISOString(),
      completedAt: task.completedAt ? task.completedAt.toISOString() : null,
    };
  }

  /**
   * 删除任务（硬删除，级联删除关联结果）
   *
   * Prisma schema 配置了 onDelete: Cascade，
   * 删除 ReconciliationTask 时会自动删除关联的 TaskResult。
   *
   * @param taskId 任务ID
   */
  async deleteTask(taskId: string): Promise<void> {
    // 验证任务存在（不存在则抛出 NotFoundException）
    await this.getTaskOrThrow(taskId);

    try {
      // 硬删除（级联删除结果）
      await this.prisma.reconciliationTask.delete({
        where: { id: taskId },
      });
    } catch (error: unknown) {
      // 并发场景：另一个请求可能已经删除了该任务
      // Prisma 抛出 P2025 错误码（Record to delete not found）
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code: string }).code === 'P2025'
      ) {
        throw new NotFoundException('任务不存在');
      }
      throw error;
    }
  }

  /**
   * 读取文件数据
   *
   * @param fileId 文件ID
   * @returns 文件数据数组
   */
  private async readFileData(fileId: string): Promise<Record<string, unknown>[]> {
    // 获取文件记录
    const record = await this.prisma.fileRecord.findUnique({
      where: { id: fileId },
    });

    if (!record) {
      throw new NotFoundException(`文件不存在: fileId=${fileId}`);
    }

    if (!fs.existsSync(record.storedPath)) {
      throw new BadRequestException(`文件已丢失: fileId=${fileId}`);
    }

    // 读取文件内容
    const buffer = fs.readFileSync(record.storedPath);
    const ext = path.extname(record.originalName).toLowerCase();

    if (ext === '.csv') {
      return this.parseCsvData(buffer);
    }

    return this.parseXlsxData(buffer);
  }

  /**
   * 解析 CSV 文件数据
   */
  private parseCsvData(buffer: Buffer): Record<string, unknown>[] {
    const content = buffer.toString('utf-8');
    const lines = content.split(/\r?\n/).filter(line => line.trim().length > 0);

    if (lines.length <= 1) {
      return [];
    }

    // 解析表头
    const columns = lines[0].split(',').map(col => col.trim().replace(/^["']|["']$/g, ''));

    // 解析数据行
    const data: Record<string, unknown>[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i].split(',').map(cell => cell.trim());
      const row: Record<string, unknown> = {};

      for (let j = 0; j < columns.length; j++) {
        const value = cells[j] ?? '';
        row[columns[j]] = this.tryParseNumber(value);
      }

      data.push(row);
    }

    return data;
  }

  /**
   * 解析 XLSX 文件数据
   */
  private async parseXlsxData(buffer: Buffer): Promise<Record<string, unknown>[]> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);

    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount <= 1) {
      return [];
    }

    // 提取表头
    const columns: string[] = [];
    const headerRow = worksheet.getRow(1);
    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      columns[colNumber - 1] = String(cell.value ?? '').trim();
    });

    // 去除尾部空列名
    while (columns.length > 0 && columns[columns.length - 1] === '') {
      columns.pop();
    }

    // 提取数据行
    const data: Record<string, unknown>[] = [];
    for (let rowNum = 2; rowNum <= worksheet.rowCount; rowNum++) {
      const row = worksheet.getRow(rowNum);
      const rowData: Record<string, unknown> = {};
      let hasValue = false;

      for (let colIdx = 0; colIdx < columns.length; colIdx++) {
        const cell = row.getCell(colIdx + 1);
        const val = this.cellToPlainValue(cell.value);
        rowData[columns[colIdx]] = val;
        if (val !== null && val !== undefined && val !== '') {
          hasValue = true;
        }
      }

      // 跳过完全空的行
      if (hasValue) {
        data.push(rowData);
      }
    }

    return data;
  }

  /**
   * 将 ExcelJS 单元格值转为普通 JS 值
   */
  private cellToPlainValue(cellValue: ExcelJS.CellValue): unknown {
    if (cellValue === null || cellValue === undefined) {
      return null;
    }
    if (typeof cellValue === 'string' || typeof cellValue === 'number' || typeof cellValue === 'boolean') {
      return cellValue;
    }
    if (cellValue instanceof Date) {
      return cellValue.toISOString().split('T')[0];
    }
    // RichText 对象
    if (typeof cellValue === 'object' && 'richText' in cellValue && Array.isArray(cellValue.richText)) {
      return cellValue.richText.map((r: { text: string }) => r.text).join('');
    }
    return String(cellValue);
  }

  /**
   * 尝试将字符串解析为数字
   */
  private tryParseNumber(value: string): unknown {
    if (value === '') return value;
    const num = Number(value);
    if (!isNaN(num) && value.trim() !== '') {
      return num;
    }
    return value;
  }

  /**
   * 构建主键索引
   *
   * @param data 数据数组
   * @param primaryKey 主键列名
   * @param dedup 是否去重
   * @returns 主键索引 Map
   */
  private buildIndex(
    data: Record<string, unknown>[],
    primaryKey: string,
    dedup: boolean,
  ): Map<string, Record<string, unknown>> {
    const index = new Map<string, Record<string, unknown>>();

    for (const record of data) {
      const keyValue = record[primaryKey];

      // 跳过主键为空的记录
      if (keyValue === null || keyValue === undefined || keyValue === '') {
        continue;
      }

      const key = String(keyValue);

      // 去重模式下，只保留第一条
      if (dedup && index.has(key)) {
        continue;
      }

      index.set(key, record);
    }

    return index;
  }

  /**
   * 验证记录是否有效
   *
   * @param record 数据记录
   * @param primaryKey 主键列名
   * @returns 验证结果
   */
  private validateRecord(record: Record<string, unknown>, primaryKey: string): ValidatedRecord {
    const keyValue = record[primaryKey];

    // 主键为空，标记为 invalid
    if (keyValue === null || keyValue === undefined || keyValue === '') {
      return {
        isValid: false,
        category: 'invalid',
        reason: '主键为空',
        data: record,
      };
    }

    // 检查金额字段（如果存在）
    const amount = record['金额'];
    
    // 金额为空字符串时，标记为 format_error（空字符串无法参与金额比较）
    if (amount === '') {
      return {
        isValid: false,
        category: 'format_error',
        reason: '金额为空',
        data: record,
      };
    }

    // 检查金额是否为非数字字符串
    if (amount !== undefined && amount !== null) {
      // 字符串类型金额需要额外校验
      if (typeof amount === 'string') {
        const trimmed = amount.trim();
        if (isNaN(Number(trimmed))) {
          return {
            isValid: false,
            category: 'format_error',
            reason: '金额格式错误',
            data: record,
          };
        }
      }
    }

    return { isValid: true, data: record };
  }

  /**
   * 执行对账匹配
   *
   * 核心算法：
   * 1. 验证记录有效性（主键为空、金额格式）
   * 2. 按主键构建索引
   * 3. 遍历A，查找B中的匹配
   * 4. 根据金额差异分类
   * 5. 剩余的B记录为单边数据
   *
   * @param dataA 文件A数据
   * @param dataB 文件B数据
   * @param config 对账配置
   * @returns 分类后的匹配结果
   */
  private matchRecords(
    dataA: Record<string, unknown>[],
    dataB: Record<string, unknown>[],
    config: ReconciliationConfig,
  ) {
    const matched: MatchResult[] = [];
    const singleSideA: MatchResult[] = [];
    const singleSideB: MatchResult[] = [];
    const amountMismatch: MatchResult[] = [];
    const invalid: MatchResult[] = [];
    const formatError: MatchResult[] = [];

    // 第一步：验证和过滤记录
    const validDataA: Record<string, unknown>[] = [];
    const validDataB: Record<string, unknown>[] = [];

    for (const record of dataA) {
      const validation = this.validateRecord(record, config.primaryKey);
      if (!validation.isValid) {
        const result: MatchResult = {
          category: validation.category!,
          primaryKey: null,
          dataA: record,
          reason: validation.reason,
        };
        if (validation.category === 'invalid') {
          invalid.push(result);
        } else {
          formatError.push(result);
        }
      } else {
        validDataA.push(record);
      }
    }

    for (const record of dataB) {
      const validation = this.validateRecord(record, config.primaryKey);
      if (!validation.isValid) {
        const result: MatchResult = {
          category: validation.category!,
          primaryKey: null,
          dataB: record,
          reason: validation.reason,
        };
        if (validation.category === 'invalid') {
          invalid.push(result);
        } else {
          formatError.push(result);
        }
      } else {
        validDataB.push(record);
      }
    }

    // 第二步：构建主键索引
    const indexA = this.buildIndex(validDataA, config.primaryKey, config.dedup);
    const indexB = this.buildIndex(validDataB, config.primaryKey, config.dedup);

    // 第三步：遍历A，查找B中的匹配
    for (const [key, recordA] of indexA) {
      
      if (!indexB.has(key)) {
        // A有B无
        singleSideA.push({
          category: 'single_side_a',
          primaryKey: key,
          dataA: recordA,
        });
        continue;
      }

      const recordB = indexB.get(key)!;
      const amountA = this.parseAmount(recordA['金额']);
      const amountB = this.parseAmount(recordB['金额']);
      const amountDiff = Math.abs(amountA - amountB);

      // 检查日期容差
      const dateA = recordA['日期'];
      const dateB = recordB['日期'];
      const dateDiffDays = this.calculateDateDifference(dateA, dateB);
      const exceedsTimeTolerance = config.timeToleranceDays > 0 && dateDiffDays > config.timeToleranceDays;

      if (amountDiff <= config.amountThreshold && !exceedsTimeTolerance) {
        // 金额在容差内且日期在容差内，匹配成功
        matched.push({
          category: 'matched',
          primaryKey: key,
          dataA: recordA,
          dataB: recordB,
        });
      } else {
        // 金额超出容差或日期超出容差
        amountMismatch.push({
          category: 'amount_mismatch',
          primaryKey: key,
          dataA: recordA,
          dataB: recordB,
          amountDifference: parseFloat(amountDiff.toFixed(2)),
        });
      }

      // 标记已处理
      indexB.delete(key);
    }

    // 第四步：剩余的B记录是单边数据
    for (const [key, recordB] of indexB) {
      singleSideB.push({
        category: 'single_side_b',
        primaryKey: key,
        dataB: recordB,
      });
    }

    return { matched, singleSideA, singleSideB, amountMismatch, invalid, formatError };
  }

  /**
   * 解析金额值
   *
   * @param value 金额值
   * @returns 数字金额
   */
  private parseAmount(value: unknown): number {
    if (value === null || value === undefined || value === '') {
      return 0;
    }
    const num = Number(value);
    return isNaN(num) ? 0 : num;
  }

  /**
   * 计算两个日期之间的差异（天数）
   *
   * @param dateA 日期A（可以是字符串、Date对象等）
   * @param dateB 日期B
   * @returns 日期差异的绝对值（天数），如果无法解析则返回0
   */
  private calculateDateDifference(dateA: unknown, dateB: unknown): number {
    try {
      const d1 = this.parseDate(dateA);
      const d2 = this.parseDate(dateB);

      if (!d1 || !d2) {
        return 0; // 无法解析日期，视为无差异
      }

      const diffMs = Math.abs(d1.getTime() - d2.getTime());
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      return diffDays;
    } catch {
      return 0;
    }
  }

  /**
   * 解析日期值
   *
   * @param value 日期值（字符串、Date对象等）
   * @returns Date对象或null
   */
  private parseDate(value: unknown): Date | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }

    if (value instanceof Date) {
      return value;
    }

    if (typeof value === 'string') {
      // 尝试解析日期字符串
      const date = new Date(value);
      if (!isNaN(date.getTime())) {
        return date;
      }
    }

    if (typeof value === 'number') {
      // Excel日期序列号（从1900-01-01开始）
      // Excel日期序列号2对应1900-01-01
      const excelEpoch = new Date(1899, 11, 30); // 1899-12-30
      const date = new Date(excelEpoch.getTime() + value * 24 * 60 * 60 * 1000);
      return date;
    }

    return null;
  }

  /**
   * 计算统计信息
   *
   * @param totalA 文件A总行数
   * @param totalB 文件B总行数
   * @param matched 匹配结果
   * @param singleSideA A单边数据
   * @param singleSideB B单边数据
   * @param amountMismatch 金额异常数据
   * @param invalid 无效数据
   * @param formatError 格式错误数据
   * @returns 统计信息
   */
  private calculateStats(
    totalA: number,
    totalB: number,
    matched: MatchResult[],
    singleSideA: MatchResult[],
    singleSideB: MatchResult[],
    amountMismatch: MatchResult[],
    invalid: MatchResult[],
    formatError: MatchResult[],
  ): ReconciliationStats {
    // 计算差异总额（只计算 amount_mismatch 的差异）
    const totalDifference = amountMismatch.reduce(
      (sum, item) => sum + (item.amountDifference || 0),
      0,
    );

    return {
      totalA,
      totalB,
      matchedCount: matched.length,
      singleSideCount: singleSideA.length + singleSideB.length,
      mismatchCount: amountMismatch.length,
      invalidCount: invalid.length,
      formatErrorCount: formatError.length,
      totalDifference: parseFloat(totalDifference.toFixed(2)),
    };
  }

  /**
   * 保存对账结果到数据库
   */
  private async saveResults(
    taskId: string,
    matched: MatchResult[],
    singleSideA: MatchResult[],
    singleSideB: MatchResult[],
    amountMismatch: MatchResult[],
    invalid: MatchResult[],
    formatError: MatchResult[],
  ): Promise<void> {
    const allResults = [
      ...matched,
      ...singleSideA,
      ...singleSideB,
      ...amountMismatch,
      ...invalid,
      ...formatError,
    ];

    // 批量插入
    await this.prisma.taskResult.createMany({
      data: allResults.map(result => ({
        id: uuidv4(),
        taskId,
        primaryKey: result.primaryKey,
        type: result.category,
        dataA: result.dataA ? JSON.stringify(result.dataA) : null,
        dataB: result.dataB ? JSON.stringify(result.dataB) : null,
        difference: result.amountDifference !== undefined ? String(result.amountDifference) : null,
        reason: result.reason || null,
      })),
    });
  }

  /**
   * 获取任务记录，不存在时抛出异常
   */
  private async getTaskOrThrow(taskId: string) {
    const task = await this.prisma.reconciliationTask.findUnique({
      where: { id: taskId },
    });

    if (!task) {
      throw new NotFoundException('任务不存在');
    }

    return task;
  }

  /**
   * 验证两个文件都存在且未过期
   *
   * 调用 FileUploadService 的私有方法 getFileRecordOrThrow
   * 注意：此方法会抛出 NotFoundException（404）或 HttpException（410）
   */
  private async validateFiles(fileIdA: string, fileIdB: string): Promise<void> {
    // 由于 getFileRecordOrThrow 是私有方法，我们需要通过公共方法间接调用
    // 这里使用 getFileColumns，它会抛出相同的异常
    await this.fileUploadService.getFileColumns(fileIdA);
    await this.fileUploadService.getFileColumns(fileIdB);
  }

  /**
   * 验证主键有效性（必须在共有列中）
   *
   * @param fileIdA 文件A ID
   * @param fileIdB 文件B ID
   * @param primaryKey 主键列名
   * @throws BadRequestException 如果主键不在共有列中
   */
  private async validatePrimaryKey(fileIdA: string, fileIdB: string, primaryKey: string): Promise<void> {
    // 获取两个文件的列名
    const columnsA = await this.fileUploadService.getFileColumns(fileIdA);
    const columnsB = await this.fileUploadService.getFileColumns(fileIdB);

    // 计算共有列
    const commonColumns = columnsA.columns.filter(col => columnsB.columns.includes(col));

    // 检查主键是否在共有列中
    if (!commonColumns.includes(primaryKey)) {
      throw new BadRequestException(`主键列不存在: '${primaryKey}' 不在共有列中`);
    }
  }

  /**
   * 创建对账任务记录
   *
   * @param dto 配置参数
   * @returns 创建的任务记录
   */
  private async createTask(dto: ConfigureReconciliationDto) {
    const configJson = JSON.stringify({
      amountThreshold: dto.amountThreshold,
      timeToleranceDays: dto.timeToleranceDays,
      dedup: dto.dedup,
    });

    const task = await this.prisma.reconciliationTask.create({
      data: {
        id: uuidv4(),
        fileAPath: dto.fileIdA, // 注意：这里存储的是文件ID，不是路径
        fileBPath: dto.fileIdB,
        primaryKey: dto.primaryKey,
        config: configJson,
        status: 'pending',
      },
    });

    return task;
  }

  /**
   * 导出对账结果为Excel文件
   *
   * @param taskId 任务ID
   * @returns Excel文件Buffer和文件名
   */
  async exportToExcel(taskId: string): Promise<{ buffer: Buffer; filename: string }> {
    // 1. 验证任务存在并已执行
    const task = await this.getTaskOrThrow(taskId);
    if (task.status === 'pending') {
      throw new BadRequestException('任务尚未执行，无法导出');
    }

    // 2. 获取对账结果
    const results = await this.prisma.taskResult.findMany({
      where: { taskId },
    });

    // 3. 获取统计信息
    const statsResult = await this.getStats(taskId);
    const stats = statsResult.stats;

    // 4. 创建Excel工作簿
    const workbook = new ExcelJS.Workbook();

    // 5. 添加4个Sheet
    this.addMatchedSheet(workbook, results);
    this.addSingleSideSheet(workbook, results);
    this.addAmountMismatchSheet(workbook, results);
    this.addStatsSheet(workbook, stats);

    // 6. 生成文件名
    const dateStr = this.formatDate(new Date());
    const taskIdPrefix = taskId.substring(0, 8);
    const filename = `对账报告_${taskIdPrefix}_${dateStr}.xlsx`;

    // 7. 生成Buffer
    const buffer = await workbook.xlsx.writeBuffer();

    return { buffer: Buffer.from(buffer), filename };
  }

  /**
   * 添加匹配数据Sheet
   */
  private addMatchedSheet(workbook: ExcelJS.Workbook, results: { type: string; primaryKey: string | null; dataA: string | null; dataB: string | null }[]): void {
    const sheet = workbook.addWorksheet('匹配数据');

    // 设置表头
    sheet.columns = [
      { header: '主键', key: 'primaryKey', width: 15 },
      { header: '文件A数据', key: 'dataA', width: 30 },
      { header: '文件B数据', key: 'dataB', width: 30 },
    ];

    // 表头样式
    this.applyHeaderStyle(sheet.getRow(1));

    // 过滤匹配数据
    const matchedResults = results.filter(r => r.type === 'matched');

    // 添加数据行
    for (const result of matchedResults) {
      const row = sheet.addRow({
        primaryKey: result.primaryKey ?? '',
        dataA: result.dataA ? JSON.stringify(JSON.parse(result.dataA)) : '',
        dataB: result.dataB ? JSON.stringify(JSON.parse(result.dataB)) : '',
      });

      // 匹配行标绿
      this.applyRowFill(row, 'FF92D050');
    }
  }

  /**
   * 添加单边数据Sheet
   */
  private addSingleSideSheet(workbook: ExcelJS.Workbook, results: { type: string; primaryKey: string | null; dataA: string | null; dataB: string | null }[]): void {
    const sheet = workbook.addWorksheet('单边数据');

    // 设置表头
    sheet.columns = [
      { header: '主键', key: 'primaryKey', width: 15 },
      { header: '来源', key: 'source', width: 10 },
      { header: '数据', key: 'data', width: 40 },
    ];

    // 表头样式
    this.applyHeaderStyle(sheet.getRow(1));

    // 过滤单边数据
    const singleSideResults = results.filter(r => r.type === 'single_side_a' || r.type === 'single_side_b');

    // 添加数据行
    for (const result of singleSideResults) {
      const source = result.type === 'single_side_a' ? '文件A' : '文件B';
      const data = result.type === 'single_side_a' ? result.dataA : result.dataB;

      const row = sheet.addRow({
        primaryKey: result.primaryKey ?? '',
        source,
        data: data ? JSON.stringify(JSON.parse(data)) : '',
      });

      // 单边数据不标色
    }
  }

  /**
   * 添加金额异常Sheet
   */
  private addAmountMismatchSheet(workbook: ExcelJS.Workbook, results: { type: string; primaryKey: string | null; dataA: string | null; dataB: string | null; difference: string | null }[]): void {
    const sheet = workbook.addWorksheet('金额异常');

    // 设置表头
    sheet.columns = [
      { header: '主键', key: 'primaryKey', width: 15 },
      { header: '文件A金额', key: 'amountA', width: 15 },
      { header: '文件B金额', key: 'amountB', width: 15 },
      { header: '差异', key: 'difference', width: 15 },
    ];

    // 表头样式
    this.applyHeaderStyle(sheet.getRow(1));

    // 过滤金额异常数据
    const mismatchResults = results.filter(r => r.type === 'amount_mismatch');

    // 添加数据行
    for (const result of mismatchResults) {
      const dataA = result.dataA ? JSON.parse(result.dataA) : {};
      const dataB = result.dataB ? JSON.parse(result.dataB) : {};

      const row = sheet.addRow({
        primaryKey: result.primaryKey ?? '',
        amountA: dataA['金额'] ?? '',
        amountB: dataB['金额'] ?? '',
        difference: result.difference ?? '',
      });

      // 金额异常行标红
      this.applyRowFill(row, 'FFFF0000');
    }
  }

  /**
   * 添加统计摘要Sheet
   */
  private addStatsSheet(workbook: ExcelJS.Workbook, stats: ReconciliationStats): void {
    const sheet = workbook.addWorksheet('统计摘要');

    // 设置表头
    sheet.columns = [
      { header: '指标', key: 'metric', width: 20 },
      { header: '数值', key: 'value', width: 15 },
    ];

    // 表头样式
    this.applyHeaderStyle(sheet.getRow(1));

    // 添加统计数据
    const statsData = [
      { metric: '文件A总行数', value: stats.totalA },
      { metric: '文件B总行数', value: stats.totalB },
      { metric: '匹配行数', value: stats.matchedCount },
      { metric: '单边数据行数', value: stats.singleSideCount },
      { metric: '金额异常行数', value: stats.mismatchCount },
      { metric: '无效数据行数', value: stats.invalidCount },
      { metric: '格式错误行数', value: stats.formatErrorCount },
      { metric: '总差异金额', value: stats.totalDifference },
    ];

    for (const item of statsData) {
      sheet.addRow(item);
    }
  }

  /**
   * 应用表头样式
   */
  private applyHeaderStyle(row: ExcelJS.Row): void {
    row.eachCell(cell => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9D9D9' },
      };
      cell.font = { bold: true };
    });
  }

  /**
   * 应用行填充颜色
   */
  private applyRowFill(row: ExcelJS.Row, color: string): void {
    row.eachCell(cell => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: color },
      };
    });
  }

  /**
   * 格式化日期为YYYYMMDD
   */
  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}${month}${day}`;
  }
}
