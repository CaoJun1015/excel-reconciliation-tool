import { Injectable, NotFoundException } from '@nestjs/common';
import {
  TEMPLATES,
  ReconciliationTemplate,
  RecommendedConfig,
} from './data/templates';

@Injectable()
export class TemplatesService {
  /**
   * 获取所有模板列表（不含 recommendedConfig，保持轻量）
   */
  getAll(): Omit<ReconciliationTemplate, 'recommendedConfig'>[] {
    return TEMPLATES.map(({ recommendedConfig: _, ...rest }) => rest);
  }

  /**
   * 根据 ID 获取模板详情（含 recommendedConfig）
   * 模板不存在时抛出 NotFoundException
   */
  getById(id: string): ReconciliationTemplate {
    const template = TEMPLATES.find((t) => t.id === id);
    if (!template) {
      throw new NotFoundException(`模板不存在: id=${id}`);
    }
    return template;
  }

  /**
   * 应用模板，返回可直接使用的推荐配置
   * 模板不存在时抛出 NotFoundException
   */
  apply(id: string): RecommendedConfig {
    const template = this.getById(id);
    return template.recommendedConfig;
  }
}
