import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { TemplatesService } from './templates.service';

@Controller('api/templates')
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  /**
   * GET /api/templates
   * 返回所有内置模板的基础信息列表
   */
  @Get()
  getAll() {
    return { templates: this.templatesService.getAll() };
  }

  /**
   * GET /api/templates/:templateId
   * 返回模板详情，包含推荐配置
   */
  @Get(':templateId')
  getById(@Param('templateId') templateId: string) {
    return this.templatesService.getById(templateId);
  }

  /**
   * POST /api/templates/:templateId/apply
   * 应用模板，返回可直接使用的配置对象
   */
  @Post(':templateId/apply')
  @HttpCode(200)
  apply(@Param('templateId') templateId: string) {
    return this.templatesService.apply(templateId);
  }
}
