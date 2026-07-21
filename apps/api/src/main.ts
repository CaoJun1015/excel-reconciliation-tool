import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 设置全局前缀
  app.setGlobalPrefix('api');

  // 启用CORS
  app.enableCors();

  // 启动服务器，端口3001
  await app.listen(process.env.PORT ?? 3001);

  console.log(`应用运行在: http://localhost:${process.env.PORT ?? 3001}`);
}

void bootstrap();
