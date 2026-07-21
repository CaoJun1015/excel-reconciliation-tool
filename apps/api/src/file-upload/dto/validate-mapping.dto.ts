/**
 * 列映射验证请求 DTO
 */
export class ValidateMappingRequestDto {
  /** 文件A的ID */
  fileIdA: string;

  /** 文件B的ID */
  fileIdB: string;

  /** 主键列名 */
  primaryKey: string | null;
}

/**
 * 列映射验证响应 DTO
 */
export class ValidateMappingResponseDto {
  /** 配置是否有效 */
  valid: boolean;

  /** 两份文件的共有列 */
  commonColumns: string[];

  /** 结果提示信息 */
  message: string;
}
