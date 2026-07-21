import {
  Controller,
  Post,
  Get,
  UseInterceptors,
  UploadedFile,
  HttpCode,
  Param,
  Query,
  Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { FileUploadService } from './file-upload.service';
import { UploadResponseDto } from './dto/upload-response.dto';
import { FileColumnsResponseDto } from './dto/file-columns-response.dto';
import { FilePreviewResponseDto } from './dto/file-preview-response.dto';
import {
  ValidateMappingRequestDto,
  ValidateMappingResponseDto,
} from './dto/validate-mapping.dto';

/** 最大文件大小：50MB */
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;

@Controller('api/files')
export class FileUploadController {
  constructor(private readonly fileUploadService: FileUploadService) {}

  /**
   * POST /api/files/upload
   *
   * 上传文件并解析
   * - 支持 xlsx 和 csv 格式
   * - 文件大小限制 50MB
   * - 返回列名列表和数据行数
   */
  @Post('upload')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async uploadFile(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<UploadResponseDto> {
    return this.fileUploadService.uploadFile(file);
  }

  /**
   * GET /api/files/:fileId/columns
   *
   * 获取文件的列名和数据行数
   */
  @Get(':fileId/columns')
  async getFileColumns(
    @Param('fileId') fileId: string,
  ): Promise<FileColumnsResponseDto> {
    return this.fileUploadService.getFileColumns(fileId);
  }

  /**
   * GET /api/files/:fileId/preview?limit=10
   *
   * 获取文件数据预览，默认前10行
   */
  @Get(':fileId/preview')
  async getFilePreview(
    @Param('fileId') fileId: string,
    @Query('limit') limit?: string,
  ): Promise<FilePreviewResponseDto> {
    const parsedLimit = limit ? parseInt(limit, 10) : 10;
    return this.fileUploadService.getFilePreview(fileId, parsedLimit);
  }

  /**
   * POST /api/files/validate-mapping
   *
   * 验证两份文件的列映射配置
   */
  @Post('validate-mapping')
  @HttpCode(200)
  async validateMapping(
    @Body() dto: ValidateMappingRequestDto,
  ): Promise<ValidateMappingResponseDto> {
    return this.fileUploadService.validateMapping(dto);
  }
}
