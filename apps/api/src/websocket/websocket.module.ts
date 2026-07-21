import { Module } from '@nestjs/common';
import { ReconciliationGateway } from './reconciliation.gateway';

@Module({
  providers: [ReconciliationGateway],
  exports: [ReconciliationGateway],
})
export class WebsocketModule {}
