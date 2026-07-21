import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { FileUploadModule } from './file-upload/file-upload.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { TemplatesModule } from './templates/templates.module';

@Module({
  imports: [PrismaModule, FileUploadModule, ReconciliationModule, TemplatesModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
