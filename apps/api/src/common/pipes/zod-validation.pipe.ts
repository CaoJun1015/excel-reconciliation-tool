import { PipeTransform, Injectable, BadRequestException } from '@nestjs/common';
import { ZodSchema, ZodError } from 'zod';

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private schema: ZodSchema) {}

  transform(value: unknown) {
    try {
      return this.schema.parse(value);
    } catch (error) {
      if (error instanceof ZodError) {
        // 将 Zod 错误转换为 NestJS 标准的 BadRequestException
        // 格式：{ statusCode: 400, message: [...], error: "Bad Request" }
        const messages = error.errors.map(err => err.message);
        throw new BadRequestException(messages);
      }
      throw error;
    }
  }
}
