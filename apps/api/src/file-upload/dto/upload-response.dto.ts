/**
 * 文件上传成功响应 DTO
 *
 * 描述文件解析后的返回结构
 */
export class UploadResponseDto {
  /** 文件唯一标识 */
  fileId: string;

  /** 原始文件名 */
  filename: string;

  /** 第一行解析出的列名列表 */
  columns: string[];

  /** 数据行数（不含表头） */
  rowCount: number;

  /** 文件大小（字节） */
  size: number;
}
