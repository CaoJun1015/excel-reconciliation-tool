import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

/** 进度事件数据 */
interface ProgressEvent {
  taskId: string;
  phase: 'parsing' | 'matching' | 'saving';
  current: number;
  total: number;
  percentage: number;
}

/** 完成事件数据 */
interface CompletedEvent {
  taskId: string;
  stats: ReconciliationStats;
}

/** 失败事件数据 */
interface FailedEvent {
  taskId: string;
  error: string;
}

/** 对账统计结果 */
interface ReconciliationStats {
  totalA: number;
  totalB: number;
  matchedCount: number;
  singleSideCount: number;
  mismatchCount: number;
  invalidCount: number;
  formatErrorCount: number;
  totalDifference: number;
}

/**
 * 对账进度 WebSocket 网关
 *
 * 负责：
 * 1. 管理客户端连接/断开
 * 2. 处理任务订阅/取消订阅
 * 3. 向订阅者广播进度、完成、失败事件
 */
@WebSocketGateway({
  cors: { origin: '*' },
})
export class ReconciliationGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  // 订阅关系: taskId -> Set<clientId>
  private subscriptions = new Map<string, Set<string>>();

  handleConnection(client: Socket): void {
    console.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket): void {
    // 清理该客户端的所有订阅，防止内存泄漏
    for (const [taskId, clients] of this.subscriptions) {
      clients.delete(client.id);
      if (clients.size === 0) {
        this.subscriptions.delete(taskId);
      }
    }
  }

  @SubscribeMessage('subscribe')
  handleSubscribe(client: Socket, taskId: string): void {
    if (!this.subscriptions.has(taskId)) {
      this.subscriptions.set(taskId, new Set());
    }
    this.subscriptions.get(taskId)!.add(client.id);
  }

  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(client: Socket, taskId: string): void {
    const clients = this.subscriptions.get(taskId);
    if (clients) {
      clients.delete(client.id);
      if (clients.size === 0) {
        this.subscriptions.delete(taskId);
      }
    }
  }

  /**
   * 广播进度事件到订阅了该任务的所有客户端
   */
  emitProgress(taskId: string, data: ProgressEvent): void {
    const clients = this.subscriptions.get(taskId);
    if (clients) {
      for (const clientId of clients) {
        this.server.to(clientId).emit('progress', { taskId, ...data });
      }
    }
  }

  /**
   * 广播任务完成事件
   */
  emitCompleted(taskId: string, data: CompletedEvent): void {
    const clients = this.subscriptions.get(taskId);
    if (clients) {
      for (const clientId of clients) {
        this.server.to(clientId).emit('completed', { taskId, ...data });
      }
    }
  }

  /**
   * 广播任务失败事件
   */
  emitFailed(taskId: string, data: FailedEvent): void {
    const clients = this.subscriptions.get(taskId);
    if (clients) {
      for (const clientId of clients) {
        this.server.to(clientId).emit('failed', { taskId, ...data });
      }
    }
  }

  /**
   * 获取指定任务的订阅客户端数量
   */
  getSubscribedClients(taskId: string): number {
    return this.subscriptions.get(taskId)?.size ?? 0;
  }
}
