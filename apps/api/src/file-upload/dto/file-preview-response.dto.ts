/**
 * 数据预览响应 DTO
 */
export class FilePreviewResponseDto {
  /** 预览数据行，每行为列名→值的映射 */
  data: Record<string, unknown>[];

  /** 列名列表 */
  columns: string[];
}
