/**
 * 共享类型定义
 * 用于前端和后端之间的数据传输
 */

// 健康检查响应
export interface HealthCheckResponse {
  status: 'ok' | 'error';
  timestamp: string;
  service: string;
}

// API响应基础结构
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

// 用户信息
export interface User {
  id: string;
  username: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

// Excel文件信息
export interface ExcelFile {
  id: string;
  filename: string;
  originalName: string;
  size: number;
  mimeType: string;
  uploadedBy: string;
  uploadedAt: string;
}

// 对账任务
export interface ReconciliationTask {
  id: string;
  name: string;
  description?: string;
  sourceFileId: string;
  targetFileId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

// 对账结果
export interface ReconciliationResult {
  id: string;
  taskId: string;
  totalRows: number;
  matchedRows: number;
  unmatchedRows: number;
  matchRate: number;
  details: ReconciliationDetail[];
  createdAt: string;
}

// 对账详情
export interface ReconciliationDetail {
  id: string;
  resultId: string;
  sourceRowIndex: number;
  targetRowIndex: number;
  status: 'matched' | 'unmatched' | 'partial';
  differences: FieldDifference[];
}

// 字段差异
export interface FieldDifference {
  fieldName: string;
  sourceValue: string | number | boolean;
  targetValue: string | number | boolean;
  type: 'mismatch' | 'missing_in_source' | 'missing_in_target';
}

// 分页参数
export interface PaginationParams {
  page: number;
  limit: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

// 分页响应
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}