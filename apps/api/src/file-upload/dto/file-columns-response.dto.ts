/**
 * 获取文件列名响应 DTO
 */
export class FileColumnsResponseDto {
  /** 第一行解析出的列名列表 */
  columns: string[];

  /** 数据行数（不含表头） */
  rowCount: number;
}
