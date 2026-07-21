import {
  Injectable,
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
  HttpException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { UploadResponseDto } from './dto/upload-response.dto';
import { FileColumnsResponseDto } from './dto/file-columns-response.dto';
import { FilePreviewResponseDto } from './dto/file-preview-response.dto';
import {
  ValidateMappingRequestDto,
  ValidateMappingResponseDto,
} from './dto/validate-mapping.dto';

/** 支持的文件扩展名 */
const SUPPORTED_EXTENSIONS = ['.xlsx', '.csv'];

/** 最大文件大小：50MB */
const MAX_FILE_SIZE = 50 * 1024 * 1024;

/** 临时文件目录 */
const UPLOAD_TEMP_DIR = path.join(process.cwd(), 'uploads', 'temp');

/** 文件过期时间：24小时 */
const EXPIRES_IN_HOURS = 24;

@Injectable()
export class FileUploadService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 处理文件上传的主入口
   *
   * 1. 校验文件格式和大小
   * 2. 解析文件内容（列名 + 行数）
   * 3. 保存文件到临时目录
   * 4. 写入数据库记录
   */
  async uploadFile(file: Express.Multer.File): Promise<UploadResponseDto> {
    this.validateFile(file);

    const fileExtension = this.getFileExtension(file.originalname);
    // NestJS 11 默认使用内存存储，文件内容在 file.buffer 中
    const fileBuffer = this.getFileBuffer(file);
    if (!fileBuffer || fileBuffer.length === 0) {
      throw new BadRequestException('文件为空');
    }

    const { columns, rowCount } = await this.parseFileContent(
      fileBuffer,
      fileExtension,
    );

    const fileId = uuidv4();
    const storedPath = await this.saveFileBuffer(
      fileBuffer,
      fileId,
      fileExtension,
    );

    await this.saveFileRecord({
      id: fileId,
      originalName: file.originalname,
      storedPath,
      size: file.size,
      mimeType: file.mimetype,
    });

    return {
      fileId,
      filename: file.originalname,
      columns,
      rowCount,
      size: file.size,
    };
  }

  /**
   * 获取文件内容的 Buffer
   *
   * 兼容内存存储（buffer）和磁盘存储（path）两种模式
   */
  private getFileBuffer(file: Express.Multer.File): Buffer | null {
    if (file.buffer) {
      return file.buffer;
    }
    if (file.path) {
      return fs.readFileSync(file.path);
    }
    return null;
  }

  /**
   * 校验文件格式、大小、是否为空
   */
  private validateFile(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('文件为空');
    }

    if (file.size === 0) {
      throw new BadRequestException('文件为空');
    }

    if (file.size > MAX_FILE_SIZE) {
      throw new PayloadTooLargeException('文件过大，最大支持50MB');
    }

    const ext = this.getFileExtension(file.originalname);
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      throw new BadRequestException('不支持的格式，仅支持 xlsx 和 csv');
    }
  }

  /**
   * 获取文件扩展名（小写，含点号）
   */
  private getFileExtension(filename: string): string {
    return path.extname(filename).toLowerCase();
  }

  /**
   * 根据扩展名解析文件内容，返回列名和数据行数
   */
  private async parseFileContent(
    buffer: Buffer,
    extension: string,
  ): Promise<{ columns: string[]; rowCount: number }> {
    try {
      if (extension === '.csv') {
        return this.parseCsvBuffer(buffer);
      } else if (extension === '.xlsx') {
        return await this.parseXlsxBuffer(buffer);
      }
      throw new BadRequestException('不支持的格式');
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof PayloadTooLargeException
      ) {
        throw error;
      }
      throw new BadRequestException('文件损坏，无法解析');
    }
  }

  /**
   * 解析 CSV 文件内容
   *
   * 按行解析，第一行作为表头
   */
  private parseCsvBuffer(
    buffer: Buffer,
  ): { columns: string[]; rowCount: number } {
    const content = buffer.toString('utf-8');

    if (content.trim().length === 0) {
      throw new BadRequestException('文件为空');
    }

    // 按行分割，过滤空行
    const lines = content
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    if (lines.length === 0) {
      throw new BadRequestException('文件为空');
    }

    // 解析第一行作为表头
    const columns = this.parseCsvLine(lines[0]);

    if (columns.length === 0) {
      throw new BadRequestException('文件为空');
    }

    // 校验表头：如果第一行包含纯数字，则认为缺少表头
    const hasNumericHeader = columns.some((col) => /^\d+(\.\d+)?$/.test(col));
    if (hasNumericHeader) {
      throw new BadRequestException('缺少表头，第一行不应包含纯数字');
    }

    // 数据行数 = 总行数 - 1（表头行）
    const rowCount = Math.max(0, lines.length - 1);

    return { columns, rowCount };
  }

  /**
   * 解析单行 CSV 内容
   * 处理逗号分隔，去除引号和空白
   */
  private parseCsvLine(line: string): string[] {
    return line
      .split(',')
      .map((cell) => cell.trim().replace(/^["']|["']$/g, ''));
  }

  /**
   * 解析 XLSX 文件内容
   *
   * 使用 ExcelJS 从 buffer 加载工作簿
   */
  private async parseXlsxBuffer(
    buffer: Buffer,
  ): Promise<{ columns: string[]; rowCount: number }> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);

    const worksheet = workbook.worksheets[0];

    if (!worksheet || worksheet.rowCount === 0) {
      throw new BadRequestException('文件为空');
    }

    return this.extractHeaderAndRowCount(worksheet);
  }

  /**
   * 从工作表中提取表头列名和数据行数
   *
   * 表头校验规则：
   * - 第一行不能为空
   * - 第一行不能包含纯数字值（视为数据行而非表头）
   */
  private extractHeaderAndRowCount(
    worksheet: ExcelJS.Worksheet,
  ): { columns: string[]; rowCount: number } {
    const firstRow = worksheet.getRow(1);
    const columns: string[] = [];

    // 遍历第一行的单元格，收集非空列名
    firstRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      columns[colNumber - 1] = String(cell.value ?? '').trim();
    });

    // 去除尾部空值
    while (columns.length > 0 && columns[columns.length - 1] === '') {
      columns.pop();
    }

    if (columns.length === 0) {
      throw new BadRequestException('文件为空');
    }

    // 校验表头：如果第一行包含纯数字，则认为缺少表头
    const hasNumericHeader = columns.some((col) => /^\d+(\.\d+)?$/.test(col));
    if (hasNumericHeader) {
      throw new BadRequestException('缺少表头，第一行不应包含纯数字');
    }

    // 数据行数 = 总行数 - 1（表头行）
    const rowCount = Math.max(0, worksheet.rowCount - 1);

    return { columns, rowCount };
  }

  /**
   * 将文件 buffer 保存到临时存储目录
   *
   * 使用 UUID 作为文件名，保留原始扩展名
   */
  private async saveFileBuffer(
    buffer: Buffer,
    fileId: string,
    extension: string,
  ): Promise<string> {
    // 确保目录存在
    fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });

    const storedFilename = `${fileId}${extension}`;
    const storedPath = path.join(UPLOAD_TEMP_DIR, storedFilename);

    fs.writeFileSync(storedPath, buffer);

    return storedPath;
  }

  /**
   * 获取文件的列名和行数
   *
   * 通过文件ID查找记录，重新解析存储的文件提取列信息
   */
  async getFileColumns(fileId: string): Promise<FileColumnsResponseDto> {
    const record = await this.getFileRecordOrThrow(fileId);
    const buffer = this.readStoredFile(record.storedPath);
    const ext = this.getFileExtension(record.originalName);
    const { columns, rowCount } = await this.parseFileContent(buffer, ext);
    return { columns, rowCount };
  }

  /**
   * 获取文件数据预览
   *
   * 返回前 limit 行数据，用于用户确认列映射
   */
  async getFilePreview(
    fileId: string,
    limit: number,
  ): Promise<FilePreviewResponseDto> {
    const record = await this.getFileRecordOrThrow(fileId);
    const buffer = this.readStoredFile(record.storedPath);
    const ext = this.getFileExtension(record.originalName);

    if (ext === '.xlsx') {
      return this.getXlsxPreview(buffer, limit);
    }
    return this.getCsvPreview(buffer, limit);
  }

  /**
   * 验证两份文件的列映射配置
   *
   * 校验逻辑：
   * 1. 两份文件必须存在且未过期
   * 2. 计算共有列
   * 3. 无共有列 → valid=false
   * 4. 有共有列但未选主键 → 400
   * 5. 主键不在共有列中 → 400
   * 6. 配置有效 → valid=true
   */
  async validateMapping(
    dto: ValidateMappingRequestDto,
  ): Promise<ValidateMappingResponseDto> {
    // 校验两份文件存在且未过期
    const recordA = await this.getFileRecordOrThrow(dto.fileIdA);
    const recordB = await this.getFileRecordOrThrow(dto.fileIdB);

    // 解析两份文件的列名
    const bufferA = this.readStoredFile(recordA.storedPath);
    const bufferB = this.readStoredFile(recordB.storedPath);
    const extA = this.getFileExtension(recordA.originalName);
    const extB = this.getFileExtension(recordB.originalName);
    const { columns: columnsA } = await this.parseFileContent(bufferA, extA);
    const { columns: columnsB } = await this.parseFileContent(bufferB, extB);

    // 计算共有列
    const commonColumns = columnsA.filter((col) => columnsB.includes(col));

    // 无共有列
    if (commonColumns.length === 0) {
      return {
        valid: false,
        commonColumns: [],
        message: '两份文件无共有列，无法进行对账',
      };
    }

    // 有共有列但未选主键
    if (!dto.primaryKey || dto.primaryKey.trim() === '') {
      throw new BadRequestException('请选择主键');
    }

    // 主键不在共有列中
    if (!commonColumns.includes(dto.primaryKey)) {
      throw new BadRequestException(
        `主键列不存在: '${dto.primaryKey}' 不在共有列中`,
      );
    }

    return {
      valid: true,
      commonColumns,
      message: '配置有效',
    };
  }

  /**
   * 查询文件记录，不存在或已过期时抛出异常
   *
   * - 404: 文件不存在
   * - 410: 文件已过期
   */
  private async getFileRecordOrThrow(fileId: string) {
    const record = await this.prisma.fileRecord.findUnique({
      where: { id: fileId },
    });

    if (!record) {
      throw new NotFoundException('文件不存在');
    }

    if (new Date() > record.expiresAt) {
      throw new HttpException('文件已过期，请重新上传', 410);
    }

    return record;
  }

  /**
   * 从磁盘读取存储的文件 buffer
   */
  private readStoredFile(storedPath: string): Buffer {
    if (!fs.existsSync(storedPath)) {
      throw new BadRequestException('文件已丢失，请重新上传');
    }
    return fs.readFileSync(storedPath);
  }

  /**
   * 解析 XLSX 文件，返回前 limit 行预览数据
   */
  private async getXlsxPreview(
    buffer: Buffer,
    limit: number,
  ): Promise<FilePreviewResponseDto> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);

    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount === 0) {
      return { data: [], columns: [] };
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
    const maxRow = Math.min(worksheet.rowCount, limit + 1); // +1 for header
    for (let rowNum = 2; rowNum <= maxRow; rowNum++) {
      const row = worksheet.getRow(rowNum);
      const rowData: Record<string, unknown> = {};
      for (let colIdx = 0; colIdx < columns.length; colIdx++) {
        const cell = row.getCell(colIdx + 1);
        rowData[columns[colIdx]] = this.cellToPlainValue(cell.value);
      }
      data.push(rowData);
    }

    return { data, columns };
  }

  /**
   * 解析 CSV 文件，返回前 limit 行预览数据
   */
  private getCsvPreview(
    buffer: Buffer,
    limit: number,
  ): Promise<FilePreviewResponseDto> {
    const content = buffer.toString('utf-8');
    const lines = content
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    if (lines.length === 0) {
      return Promise.resolve({ data: [], columns: [] });
    }

    const columns = this.parseCsvLine(lines[0]);
    const data: Record<string, unknown>[] = [];
    const maxRow = Math.min(lines.length, limit + 1); // +1 for header

    for (let i = 1; i < maxRow; i++) {
      const cells = this.parseCsvLine(lines[i]);
      const rowData: Record<string, unknown> = {};
      for (let j = 0; j < columns.length; j++) {
        const raw = cells[j] ?? '';
        rowData[columns[j]] = this.tryParseNumber(raw);
      }
      data.push(rowData);
    }

    return Promise.resolve({ data, columns });
  }

  /**
   * 将 ExcelJS 单元格值转为普通 JS 值
   *
   * 处理 RichText、Date 等特殊类型
   */
  private cellToPlainValue(cellValue: ExcelJS.CellValue): unknown {
    if (cellValue === null || cellValue === undefined) {
      return null;
    }
    if (
      typeof cellValue === 'string' ||
      typeof cellValue === 'number' ||
      typeof cellValue === 'boolean'
    ) {
      return cellValue;
    }
    if (cellValue instanceof Date) {
      return cellValue.toISOString().split('T')[0];
    }
    // RichText 对象
    if (
      typeof cellValue === 'object' &&
      'richText' in cellValue &&
      Array.isArray(cellValue.richText)
    ) {
      return cellValue.richText
        .map((r: { text: string }) => r.text)
        .join('');
    }
    return String(cellValue);
  }

  /**
   * 尝试将字符串解析为数字，失败则返回原字符串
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
   * 保存文件记录到数据库
   */
  private async saveFileRecord(record: {
    id: string;
    originalName: string;
    storedPath: string;
    size: number;
    mimeType: string;
  }): Promise<void> {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + EXPIRES_IN_HOURS);

    await this.prisma.fileRecord.create({
      data: {
        id: record.id,
        originalName: record.originalName,
        storedPath: record.storedPath,
        size: record.size,
        mimeType: record.mimeType,
        expiresAt,
      },
    });
  }
}
