import { Controller, Post, Get, Delete, Body, Param, Query, HttpCode, HttpStatus, Res } from '@nestjs/common';
import { ReconciliationService } from './reconciliation.service';
import { ConfigureReconciliationDto, ConfigureReconciliationSchema } from './dto/configure-reconciliation.dto';
import { CreateTaskSchema, CreateTaskDto } from './dto/create-task.dto';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

/** 合法的筛选类型值 */
const VALID_FILTER_TYPES = [
  'matched',
  'single_side_a',
  'single_side_b',
  'amount_mismatch',
  'invalid',
  'format_error',
] as const;

@Controller('api/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  /**
   * 配置对账规则
   *
   * POST /api/reconciliation/configure
   *
   * @param dto 配置参数
   * @returns 任务ID、状态和配置
   */
  @Post('configure')
  @HttpCode(HttpStatus.CREATED)
  async configure(
    @Body(new ZodValidationPipe(ConfigureReconciliationSchema)) dto: ConfigureReconciliationDto,
  ) {
    return this.reconciliationService.configure(dto);
  }

  /**
   * 创建对账任务（config 为嵌套对象格式）
   *
   * POST /api/reconciliation/tasks
   *
   * @param body { fileIdA, fileIdB, config: { primaryKey, amountThreshold, ... } }
   * @returns 任务ID、状态和配置
   */
  @Post('tasks')
  @HttpCode(HttpStatus.CREATED)
  async createTask(
    @Body(new ZodValidationPipe(CreateTaskSchema)) body: CreateTaskDto,
  ) {
    // 将嵌套 config 转换为平铺的 ConfigureReconciliationDto
    const dto: ConfigureReconciliationDto = {
      fileIdA: body.fileIdA,
      fileIdB: body.fileIdB,
      primaryKey: body.config.primaryKey,
      amountThreshold: body.config.amountThreshold,
      timeToleranceDays: body.config.timeToleranceDays,
      dedup: body.config.dedup,
    };
    return this.reconciliationService.configure(dto);
  }

  /**
   * 获取任务列表（分页，按创建时间倒序）
   *
   * GET /api/reconciliation/tasks?page=1&limit=20
   *
   * @param page 页码（默认1，无效值回退为1）
   * @param limit 每页条数（默认20，上限100，无效值回退为20）
   * @returns { pagination, tasks }
   */
  @Get('tasks')
  @HttpCode(HttpStatus.OK)
  async getTaskList(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = this.parsePositiveInt(page, 1);
    const normalizedPage = Math.max(1, parsedPage);

    const parsedLimit = this.parsePositiveInt(limit, 20);
    const normalizedLimit = Math.min(100, Math.max(1, parsedLimit));

    return this.reconciliationService.getTaskList(normalizedPage, normalizedLimit);
  }

  /**
   * 获取任务详情
   *
   * GET /api/reconciliation/tasks/:taskId
   *
   * @param taskId 任务ID
   * @returns 任务详情（含配置、文件信息、统计信息）
   */
  @Get('tasks/:taskId')
  @HttpCode(HttpStatus.OK)
  async getTaskDetail(@Param('taskId') taskId: string) {
    return this.reconciliationService.getTaskDetail(taskId);
  }

  /**
   * 删除任务
   *
   * DELETE /api/reconciliation/tasks/:taskId
   *
   * @param taskId 任务ID
   */
  @Delete('tasks/:taskId')
  @HttpCode(HttpStatus.OK)
  async deleteTask(@Param('taskId') taskId: string) {
    await this.reconciliationService.deleteTask(taskId);
  }

  /**
   * 重新下载对账报告
   *
   * GET /api/reconciliation/tasks/:taskId/export
   *
   * @param taskId 任务ID
   * @returns Excel文件流
   */
  @Get('tasks/:taskId/export')
  async reExportExcel(@Param('taskId') taskId: string, @Res() res: import('express').Response) {
    const { buffer, filename } = await this.reconciliationService.exportToExcel(taskId);

    // 设置 headers（Content-Disposition 先用 ASCII 占位符）
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename=placeholder',
      'Content-Length': buffer.length,
    });

    // _header 已由 writeHead 生成，包含 ASCII Content-Disposition
    // 将占位符替换为 UTF-8 中文文件名
    const rawRes = res as unknown as { _header: string; _send: (data: string, enc: string, cb: unknown) => void; end: (chunk: Buffer) => void };
    rawRes._header = rawRes._header.replace('placeholder', filename);

    // 拦截 _send：header 发送时将 'latin1' 替换为 'binary'
    // Node.js 内部用 _send(this._header, 'latin1', null) 发送 header
    // latin1 编码会把 codePoint > 0xFF 的字符截断为 codePoint % 256
    // binary 编码保留字符串中每个字符的低8位，正确传递 UTF-8 字节
    const originalSend = rawRes._send;
    let headerSent = false;
    rawRes._send = function (data: string, enc: string, cb: unknown) {
      if (!headerSent && typeof data === 'string' && data.startsWith('HTTP/')) {
        headerSent = true;
        // 将中文文件名的 UTF-8 字节写入 header 字符串
        // 用 Buffer.from(filename, 'utf-8').toString('binary') 替换中文部分
        const filenameUtf8 = Buffer.from(filename, 'utf-8').toString('binary');
        const headerWithBinary = data.replace(filename, filenameUtf8);
        return originalSend.call(this, headerWithBinary, 'binary', cb);
      }
      return originalSend.call(this, data, enc, cb);
    };

    rawRes.end(buffer);
  }

  /**
   * 执行对账任务
   *
   * POST /api/reconciliation/:taskId/execute
   *
   * @param taskId 任务ID
   * @returns 对账执行结果和统计信息
   */
  @Post(':taskId/execute')
  @HttpCode(HttpStatus.OK)
  async execute(@Param('taskId') taskId: string) {
    return this.reconciliationService.executeReconciliation(taskId);
  }

  /**
   * 获取任务状态
   *
   * GET /api/reconciliation/:taskId/status
   *
   * @param taskId 任务ID
   * @returns 任务状态信息
   */
  @Get(':taskId/status')
  @HttpCode(HttpStatus.OK)
  async getStatus(@Param('taskId') taskId: string) {
    return this.reconciliationService.getTaskStatus(taskId);
  }

  /**
   * 获取对账结果（支持分页和类型筛选）
   *
   * GET /api/reconciliation/:taskId/results?page=1&limit=20&type=matched
   *
   * @param taskId 任务ID
   * @param page 页码（默认1，无效值回退为1）
   * @param limit 每页条数（默认20，上限100，无效值回退为20）
   * @param type 筛选类型（无效值忽略筛选，返回全部）
   * @returns { taskId, pagination, results }
   */
  @Get(':taskId/results')
  @HttpCode(HttpStatus.OK)
  async getResults(
    @Param('taskId') taskId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
  ) {
    // 解析并规范化分页参数
    const parsedPage = this.parsePositiveInt(page, 1);
    const normalizedPage = Math.max(1, parsedPage);

    const parsedLimit = this.parsePositiveInt(limit, 20);
    const normalizedLimit = Math.min(100, Math.max(1, parsedLimit));

    // 仅当 type 在合法范围内时才传入，否则不筛选
    const filterType =
      type && VALID_FILTER_TYPES.includes(type as (typeof VALID_FILTER_TYPES)[number])
        ? type
        : undefined;

    return this.reconciliationService.getResults(
      taskId,
      normalizedPage,
      normalizedLimit,
      filterType,
    );
  }

  /**
   * 获取对账统计摘要
   *
   * GET /api/reconciliation/:taskId/stats
   *
   * @param taskId 任务ID
   * @returns { taskId, stats }
   */
  @Get(':taskId/stats')
  @HttpCode(HttpStatus.OK)
  async getStats(@Param('taskId') taskId: string) {
    return this.reconciliationService.getStats(taskId);
  }

  /**
   * 导出对账结果为Excel
   *
   * GET /api/reconciliation/:taskId/export
   *
   * @param taskId 任务ID
   * @returns Excel文件流
   */
  @Get(':taskId/export')
  async exportExcel(@Param('taskId') taskId: string, @Res() res: import('express').Response) {
    const { buffer, filename } = await this.reconciliationService.exportToExcel(taskId);

    // 使用 Uint8Array 绕过 Node.js setHeader 对非 ISO-8859-1 字符的校验
    // UTF-8 字节直接写入 socket，客户端 HTTP 解析器按 latin1 解码 header
    const headerBytes = new TextEncoder().encode(`attachment; filename=${filename}`);

    const nodeRes = res as import('http').ServerResponse;
    nodeRes.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    nodeRes.setHeader('Content-Disposition', headerBytes);
    nodeRes.setHeader('Content-Length', buffer.length);
    nodeRes.end(buffer);
  }

  /**
   * 将字符串解析为正整数，解析失败或非正数时返回默认值
   */
  private parsePositiveInt(value: string | undefined, defaultValue: number): number {
    if (value === undefined || value === null || value === '') {
      return defaultValue;
    }
    const num = parseInt(value, 10);
    return isNaN(num) || num <= 0 ? defaultValue : num;
  }
}
