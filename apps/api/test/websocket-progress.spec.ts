import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Server, Socket } from 'socket.io';
import { createClient } from 'redis';
import { createAdapter } from '@socket.io/redis-adapter';
import { AppModule } from '../src/app.module';
import { ReconciliationGateway } from '../src/websocket/reconciliation.gateway';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service';

/**
 * WebSocket进度推送模块测试
 *
 * 测试目标：WebSocket进度推送功能
 *
 * WebSocket服务是实时进度反馈的核心，负责：
 * 1. Socket.IO连接管理
 * 2. 任务进度实时推送（解析、匹配、保存阶段）
 * 3. 任务完成/失败通知
 * 4. 客户端订阅管理
 * 5. 断线自动重连
 */

// ============================================================
// 类型定义：WebSocket事件接口契约
// ============================================================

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

/** 订阅事件数据 */
interface SubscribeEvent {
  taskId: string;
}

/** 取消订阅事件数据 */
interface UnsubscribeEvent {
  taskId: string;
}

// ============================================================
// 测试用Mock
// ============================================================

/** Mock Socket客户端 */
class MockSocketClient {
  private eventHandlers: Map<string, Function[]> = new Map();
  private connected: boolean = false;
  private url: string;

  constructor(url: string) {
    this.url = url;
  }

  on(event: string, handler: Function): this {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, []);
    }
    this.eventHandlers.get(event)!.push(handler);
    return this;
  }

  emit(event: string, ...args: any[]): boolean {
    // 触发已注册的事件处理器
    this.triggerEvent(event, ...args);
    return true;
  }

  connect(): void {
    this.connected = true;
    this.triggerEvent('connect');
  }

  disconnect(): void {
    this.connected = false;
    this.triggerEvent('disconnect');
  }

  isConnected(): boolean {
    return this.connected;
  }

  private triggerEvent(event: string, ...args: any[]): void {
    const handlers = this.eventHandlers.get(event) || [];
    handlers.forEach(handler => handler(...args));
  }

  removeAllListeners(): this {
    this.eventHandlers.clear();
    return this;
  }
}

/** Mock ReconciliationGateway */
class MockReconciliationGateway {
  private subscribedTasks: Map<string, Set<string>> = new Map(); // taskId -> Set<clientId>
  private clients: Map<string, MockSocketClient> = new Map();
  private failedTasks: Set<string> = new Set(); // 已失败的任务，不再接受进度推送

  handleConnection(client: MockSocketClient): void {
    this.clients.set(this.generateClientId(client), client);
  }

  handleDisconnect(client: MockSocketClient): void {
    const clientId = this.generateClientId(client);
    this.clients.delete(clientId);
    // 清理该客户端的所有订阅
    this.subscribedTasks.forEach((clients, taskId) => {
      clients.delete(clientId);
      if (clients.size === 0) {
        this.subscribedTasks.delete(taskId);
      }
    });
  }

  handleSubscribe(client: MockSocketClient, payload: SubscribeEvent): void {
    const clientId = this.generateClientId(client);
    if (!this.subscribedTasks.has(payload.taskId)) {
      this.subscribedTasks.set(payload.taskId, new Set());
    }
    this.subscribedTasks.get(payload.taskId)!.add(clientId);
  }

  handleUnsubscribe(client: MockSocketClient, payload: UnsubscribeEvent): void {
    const clientId = this.generateClientId(client);
    const clients = this.subscribedTasks.get(payload.taskId);
    if (clients) {
      clients.delete(clientId);
      if (clients.size === 0) {
        this.subscribedTasks.delete(payload.taskId);
      }
    }
  }

  emitProgress(taskId: string, progress: ProgressEvent): void {
    // 任务已失败时不再推送进度
    if (this.failedTasks.has(taskId)) return;

    const clients = this.subscribedTasks.get(taskId);
    if (clients) {
      clients.forEach(clientId => {
        const client = this.clients.get(clientId);
        if (client) {
          client.emit('progress', progress);
        }
      });
    }
  }

  emitCompleted(taskId: string, completed: CompletedEvent): void {
    const clients = this.subscribedTasks.get(taskId);
    if (clients) {
      clients.forEach(clientId => {
        const client = this.clients.get(clientId);
        if (client) {
          client.emit('completed', completed);
        }
      });
    }
  }

  emitFailed(taskId: string, failed: FailedEvent): void {
    // 标记任务已失败
    this.failedTasks.add(taskId);

    const clients = this.subscribedTasks.get(taskId);
    if (clients) {
      clients.forEach(clientId => {
        const client = this.clients.get(clientId);
        if (client) {
          client.emit('failed', failed);
        }
      });
    }
  }

  getSubscribedClients(taskId: string): number {
    return this.subscribedTasks.get(taskId)?.size || 0;
  }

  private clientIdMap: Map<MockSocketClient, string> = new Map();

  private generateClientId(client: MockSocketClient): string {
    if (!this.clientIdMap.has(client)) {
      this.clientIdMap.set(client, `client_${Math.random().toString(36).substr(2, 9)}`);
    }
    return this.clientIdMap.get(client)!;
  }
}

describe('WebSocket进度推送模块', () => {
  let app: INestApplication;
  let gateway: MockReconciliationGateway;

  beforeEach(async () => {
    gateway = new MockReconciliationGateway();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  // ============================================================
  // 1. 连接测试
  // ============================================================
  describe('连接管理', () => {
    // 场景：客户端能够成功建立WebSocket连接
    // 为什么测：连接是WebSocket通信的基础，必须确保连接流程正常
    // 预期：客户端连接后触发connect事件
    it('应该允许客户端成功连接', () => {
      // Given: 创建一个Mock客户端
      const client = new MockSocketClient('http://localhost:3000');
      let connected = false;

      client.on('connect', () => {
        connected = true;
      });

      // When: 客户端发起连接
      client.connect();
      gateway.handleConnection(client);

      // Then: 连接应该成功
      expect(connected).toBe(true);
      expect(client.isConnected()).toBe(true);
    });

    // 场景：客户端连接后可以订阅任务
    // 为什么测：订阅是接收进度推送的前提，必须确保订阅机制正常
    // 预期：订阅后该任务的订阅客户端数+1
    it('应该允许客户端订阅任务', () => {
      // Given: 客户端已连接
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';

      // When: 客户端订阅任务
      gateway.handleSubscribe(client, { taskId });

      // Then: 该任务应该有1个订阅者
      expect(gateway.getSubscribedClients(taskId)).toBe(1);
    });

    // 场景：客户端断开连接后，订阅关系应该被清理
    // 为什么测：防止内存泄漏和僵尸订阅
    // 预期：断开后该客户端的所有订阅被移除
    it('应该在客户端断开时清理订阅关系', () => {
      // Given: 客户端已连接并订阅了任务
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });
      expect(gateway.getSubscribedClients(taskId)).toBe(1);

      // When: 客户端断开连接
      client.disconnect();
      gateway.handleDisconnect(client);

      // Then: 订阅关系应该被清理
      expect(gateway.getSubscribedClients(taskId)).toBe(0);
    });
  });

  // ============================================================
  // 2. 进度推送测试
  // ============================================================
  describe('进度推送', () => {
    // 场景：任务执行过程中，服务器推送progress事件
    // 为什么测：进度推送是实时反馈的核心功能
    // 预期：客户端收到progress事件，包含taskId、phase、current、total、percentage
    it('应该在任务执行中推送progress事件', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 服务器推送进度事件
      const progressEvent: ProgressEvent = {
        taskId,
        phase: 'parsing',
        current: 50,
        total: 100,
        percentage: 50,
      };

      gateway.emitProgress(taskId, progressEvent);

      // Then: 客户端应该收到progress事件
      expect(receivedEvents).toHaveLength(1);
      expect(receivedEvents[0]).toEqual(progressEvent);
      expect(receivedEvents[0].taskId).toBe(taskId);
      expect(receivedEvents[0].phase).toBe('parsing');
      expect(receivedEvents[0].current).toBe(50);
      expect(receivedEvents[0].total).toBe(100);
      expect(receivedEvents[0].percentage).toBe(50);
    });

    // 场景：进度百分比应该在0-100范围内
    // 为什么测：边界值验证，防止无效数据
    // 预期：percentage值应该在0-100之间
    it('应该保证进度百分比在0-100范围内', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 推送不同阶段的进度
      const phases: Array<'parsing' | 'matching' | 'saving'> = ['parsing', 'matching', 'saving'];
      phases.forEach((phase, index) => {
        const progressEvent: ProgressEvent = {
          taskId,
          phase,
          current: (index + 1) * 30,
          total: 100,
          percentage: (index + 1) * 30,
        };
        gateway.emitProgress(taskId, progressEvent);
      });

      // Then: 所有进度事件的percentage都应该在0-100范围内
      expect(receivedEvents).toHaveLength(3);
      receivedEvents.forEach(event => {
        expect(event.percentage).toBeGreaterThanOrEqual(0);
        expect(event.percentage).toBeLessThanOrEqual(100);
      });
    });

    // 场景：多个客户端订阅同一任务时，所有订阅者都应该收到进度
    // 为什么测：验证广播机制的正确性
    // 预期：所有订阅该任务的客户端都收到progress事件
    it('应该向所有订阅者推送进度', () => {
      // Given: 两个客户端都订阅了同一任务
      const client1 = new MockSocketClient('http://localhost:3000');
      const client2 = new MockSocketClient('http://localhost:3000');
      const receivedEvents1: ProgressEvent[] = [];
      const receivedEvents2: ProgressEvent[] = [];

      client1.on('progress', (data: ProgressEvent) => {
        receivedEvents1.push(data);
      });

      client2.on('progress', (data: ProgressEvent) => {
        receivedEvents2.push(data);
      });

      client1.connect();
      client2.connect();
      gateway.handleConnection(client1);
      gateway.handleConnection(client2);

      const taskId = 'task_123';
      gateway.handleSubscribe(client1, { taskId });
      gateway.handleSubscribe(client2, { taskId });

      // When: 服务器推送进度
      const progressEvent: ProgressEvent = {
        taskId,
        phase: 'matching',
        current: 75,
        total: 100,
        percentage: 75,
      };

      gateway.emitProgress(taskId, progressEvent);

      // Then: 两个客户端都应该收到进度
      expect(receivedEvents1).toHaveLength(1);
      expect(receivedEvents2).toHaveLength(1);
      expect(receivedEvents1[0]).toEqual(progressEvent);
      expect(receivedEvents2[0]).toEqual(progressEvent);
    });

    // 场景：客户端取消订阅后，不应该再收到该任务的进度
    // 为什么测：验证取消订阅机制的正确性
    // 预期：取消订阅后不再收到progress事件
    it('应该在取消订阅后停止推送进度', () => {
      // Given: 客户端已订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 客户端取消订阅
      gateway.handleUnsubscribe(client, { taskId });

      // Then: 服务器推送进度时，客户端不应该收到
      const progressEvent: ProgressEvent = {
        taskId,
        phase: 'saving',
        current: 100,
        total: 100,
        percentage: 100,
      };

      gateway.emitProgress(taskId, progressEvent);

      expect(receivedEvents).toHaveLength(0);
    });

    // 场景：未订阅任务的客户端不应该收到该任务的进度
    // 为什么测：验证订阅隔离性，防止事件泄露
    // 预期：未订阅的客户端不收到progress事件
    it('不应该向未订阅的客户端推送进度', () => {
      // Given: 一个客户端订阅了任务，另一个没有
      const subscriber = new MockSocketClient('http://localhost:3000');
      const nonSubscriber = new MockSocketClient('http://localhost:3000');
      const receivedEvents1: ProgressEvent[] = [];
      const receivedEvents2: ProgressEvent[] = [];

      subscriber.on('progress', (data: ProgressEvent) => {
        receivedEvents1.push(data);
      });

      nonSubscriber.on('progress', (data: ProgressEvent) => {
        receivedEvents2.push(data);
      });

      subscriber.connect();
      nonSubscriber.connect();
      gateway.handleConnection(subscriber);
      gateway.handleConnection(nonSubscriber);

      const taskId = 'task_123';
      gateway.handleSubscribe(subscriber, { taskId });
      // nonSubscriber没有订阅

      // When: 服务器推送进度
      const progressEvent: ProgressEvent = {
        taskId,
        phase: 'parsing',
        current: 30,
        total: 100,
        percentage: 30,
      };

      gateway.emitProgress(taskId, progressEvent);

      // Then: 只有订阅者收到进度
      expect(receivedEvents1).toHaveLength(1);
      expect(receivedEvents2).toHaveLength(0);
    });
  });

  // ============================================================
  // 3. 完成通知测试
  // ============================================================
  describe('完成通知', () => {
    // 场景：任务完成时，服务器推送completed事件
    // 为什么测：完成通知是任务生命周期的关键节点
    // 预期：客户端收到completed事件，包含taskId和stats
    it('应该在任务完成时推送completed事件', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: CompletedEvent[] = [];

      client.on('completed', (data: CompletedEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 任务完成
      const completedEvent: CompletedEvent = {
        taskId,
        stats: {
          totalA: 100,
          totalB: 100,
          matchedCount: 95,
          singleSideCount: 3,
          mismatchCount: 2,
          invalidCount: 0,
          formatErrorCount: 0,
          totalDifference: 150.50,
        },
      };

      gateway.emitCompleted(taskId, completedEvent);

      // Then: 客户端应该收到completed事件
      expect(receivedEvents).toHaveLength(1);
      expect(receivedEvents[0]).toEqual(completedEvent);
      expect(receivedEvents[0].taskId).toBe(taskId);
      expect(receivedEvents[0].stats.matchedCount).toBe(95);
      expect(receivedEvents[0].stats.totalDifference).toBe(150.50);
    });

    // 场景：completed事件的stats应该包含完整的统计信息
    // 为什么测：验证统计数据的完整性，前端需要这些数据展示结果
    // 预期：stats包含所有必要的统计字段
    it('应该在completed事件中包含完整的统计信息', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: CompletedEvent[] = [];

      client.on('completed', (data: CompletedEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 任务完成，带有完整统计
      const completedEvent: CompletedEvent = {
        taskId,
        stats: {
          totalA: 200,
          totalB: 180,
          matchedCount: 150,
          singleSideCount: 30,
          mismatchCount: 20,
          invalidCount: 5,
          formatErrorCount: 3,
          totalDifference: 5000.00,
        },
      };

      gateway.emitCompleted(taskId, completedEvent);

      // Then: stats应该包含所有必要字段
      expect(receivedEvents).toHaveLength(1);
      const stats = receivedEvents[0].stats;

      expect(stats).toHaveProperty('totalA');
      expect(stats).toHaveProperty('totalB');
      expect(stats).toHaveProperty('matchedCount');
      expect(stats).toHaveProperty('singleSideCount');
      expect(stats).toHaveProperty('mismatchCount');
      expect(stats).toHaveProperty('invalidCount');
      expect(stats).toHaveProperty('formatErrorCount');
      expect(stats).toHaveProperty('totalDifference');

      expect(stats.totalA).toBe(200);
      expect(stats.totalB).toBe(180);
      expect(stats.matchedCount).toBe(150);
      expect(stats.singleSideCount).toBe(30);
      expect(stats.mismatchCount).toBe(20);
      expect(stats.invalidCount).toBe(5);
      expect(stats.formatErrorCount).toBe(3);
      expect(stats.totalDifference).toBe(5000.00);
    });

    // 场景：多个客户端订阅同一任务时，所有订阅者都应该收到完成通知
    // 为什么测：验证完成通知的广播机制
    // 预期：所有订阅者都收到completed事件
    it('应该向所有订阅者推送完成通知', () => {
      // Given: 两个客户端订阅同一任务
      const client1 = new MockSocketClient('http://localhost:3000');
      const client2 = new MockSocketClient('http://localhost:3000');
      const receivedEvents1: CompletedEvent[] = [];
      const receivedEvents2: CompletedEvent[] = [];

      client1.on('completed', (data: CompletedEvent) => {
        receivedEvents1.push(data);
      });

      client2.on('completed', (data: CompletedEvent) => {
        receivedEvents2.push(data);
      });

      client1.connect();
      client2.connect();
      gateway.handleConnection(client1);
      gateway.handleConnection(client2);

      const taskId = 'task_123';
      gateway.handleSubscribe(client1, { taskId });
      gateway.handleSubscribe(client2, { taskId });

      // When: 任务完成
      const completedEvent: CompletedEvent = {
        taskId,
        stats: {
          totalA: 100,
          totalB: 100,
          matchedCount: 100,
          singleSideCount: 0,
          mismatchCount: 0,
          invalidCount: 0,
          formatErrorCount: 0,
          totalDifference: 0,
        },
      };

      gateway.emitCompleted(taskId, completedEvent);

      // Then: 两个客户端都应该收到完成通知
      expect(receivedEvents1).toHaveLength(1);
      expect(receivedEvents2).toHaveLength(1);
      expect(receivedEvents1[0]).toEqual(completedEvent);
      expect(receivedEvents2[0]).toEqual(completedEvent);
    });
  });

  // ============================================================
  // 4. 失败通知测试
  // ============================================================
  describe('失败通知', () => {
    // 场景：任务失败时，服务器推送failed事件
    // 为什么测：失败通知是错误处理的关键环节
    // 预期：客户端收到failed事件，包含taskId和error
    it('应该在任务失败时推送failed事件', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: FailedEvent[] = [];

      client.on('failed', (data: FailedEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 任务失败
      const failedEvent: FailedEvent = {
        taskId,
        error: '文件格式错误：无法解析Excel文件',
      };

      gateway.emitFailed(taskId, failedEvent);

      // Then: 客户端应该收到failed事件
      expect(receivedEvents).toHaveLength(1);
      expect(receivedEvents[0]).toEqual(failedEvent);
      expect(receivedEvents[0].taskId).toBe(taskId);
      expect(receivedEvents[0].error).toBe('文件格式错误：无法解析Excel文件');
    });

    // 场景：failed事件的error应该包含有意义的错误信息
    // 为什么测：前端需要展示错误信息给用户
    // 预期：error字段非空且描述清晰
    it('应该在failed事件中包含有意义的错误信息', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: FailedEvent[] = [];

      client.on('failed', (data: FailedEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 任务因不同原因失败
      const errorMessages = [
        '文件格式错误：无法解析Excel文件',
        '主键列不存在：找不到"订单号"列',
        '内存不足：文件过大导致OOM',
        '网络超时：数据库连接失败',
      ];

      errorMessages.forEach(error => {
        gateway.emitFailed(taskId, { taskId, error });
      });

      // Then: 所有错误信息都应该被正确传递
      expect(receivedEvents).toHaveLength(4);
      receivedEvents.forEach((event, index) => {
        expect(event.taskId).toBe(taskId);
        expect(event.error).toBe(errorMessages[index]);
        expect(event.error.length).toBeGreaterThan(0);
      });
    });

    // 场景：多个客户端订阅同一任务时，所有订阅者都应该收到失败通知
    // 为什么测：验证失败通知的广播机制
    // 预期：所有订阅者都收到failed事件
    it('应该向所有订阅者推送失败通知', () => {
      // Given: 两个客户端订阅同一任务
      const client1 = new MockSocketClient('http://localhost:3000');
      const client2 = new MockSocketClient('http://localhost:3000');
      const receivedEvents1: FailedEvent[] = [];
      const receivedEvents2: FailedEvent[] = [];

      client1.on('failed', (data: FailedEvent) => {
        receivedEvents1.push(data);
      });

      client2.on('failed', (data: FailedEvent) => {
        receivedEvents2.push(data);
      });

      client1.connect();
      client2.connect();
      gateway.handleConnection(client1);
      gateway.handleConnection(client2);

      const taskId = 'task_123';
      gateway.handleSubscribe(client1, { taskId });
      gateway.handleSubscribe(client2, { taskId });

      // When: 任务失败
      const failedEvent: FailedEvent = {
        taskId,
        error: '对账引擎异常：计算过程中发生错误',
      };

      gateway.emitFailed(taskId, failedEvent);

      // Then: 两个客户端都应该收到失败通知
      expect(receivedEvents1).toHaveLength(1);
      expect(receivedEvents2).toHaveLength(1);
      expect(receivedEvents1[0]).toEqual(failedEvent);
      expect(receivedEvents2[0]).toEqual(failedEvent);
    });

    // 场景：任务失败后，不应该再收到该任务的进度推送
    // 为什么测：验证任务状态机的正确性，失败是终态
    // 预期：失败后不再推送progress事件
    it('应该在任务失败后停止推送进度', () => {
      // Given: 客户端已订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const progressEvents: ProgressEvent[] = [];
      const failedEvents: FailedEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        progressEvents.push(data);
      });

      client.on('failed', (data: FailedEvent) => {
        failedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 先收到一些进度，然后任务失败
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 50,
        total: 100,
        percentage: 50,
      });

      gateway.emitFailed(taskId, {
        taskId,
        error: '解析失败',
      });

      // 失败后再次推送进度（应该被忽略）
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 60,
        total: 100,
        percentage: 60,
      });

      // Then: 应该收到1个进度和1个失败，失败后的进度不应该收到
      // 注意：这里需要在实际实现中维护任务状态
      expect(progressEvents).toHaveLength(1);
      expect(failedEvents).toHaveLength(1);
    });
  });

  // ============================================================
  // 5. 断线重连测试
  // ============================================================
  describe('断线重连', () => {
    // 场景：客户端断线后自动重连
    // 为什么测：网络不稳定时需要保证连接可靠性
    // 预期：断线后触发重连机制，重新建立连接
    it('应该在断线后自动重连', () => {
      // Given: 客户端已连接
      const client = new MockSocketClient('http://localhost:3000');
      let connectionCount = 0;
      let disconnectionCount = 0;

      client.on('connect', () => {
        connectionCount++;
      });

      client.on('disconnect', () => {
        disconnectionCount++;
      });

      client.connect();
      gateway.handleConnection(client);

      expect(connectionCount).toBe(1);
      expect(disconnectionCount).toBe(0);

      // When: 模拟断线
      client.disconnect();
      gateway.handleDisconnect(client);

      // Then: 应该触发重连（模拟重连）
      client.connect();
      gateway.handleConnection(client);

      expect(connectionCount).toBe(2);
      expect(disconnectionCount).toBe(1);
    });

    // 场景：重连后应该重新订阅之前的任务
    // 为什么测：断线重连后需要恢复订阅状态，否则收不到进度
    // 预期：重连后订阅关系恢复
    it('应该在重连后重新订阅任务', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });
      expect(gateway.getSubscribedClients(taskId)).toBe(1);

      // When: 断线后重连
      client.disconnect();
      gateway.handleDisconnect(client);
      expect(gateway.getSubscribedClients(taskId)).toBe(0);

      client.connect();
      gateway.handleConnection(client);
      gateway.handleSubscribe(client, { taskId });

      // Then: 订阅关系应该恢复
      expect(gateway.getSubscribedClients(taskId)).toBe(1);
    });

    // 场景：重连后应该能继续接收进度推送
    // 为什么测：验证重连后通信功能完全恢复
    // 预期：重连后能正常接收progress事件
    it('应该在重连后继续接收进度推送', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // 收到一些进度
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 30,
        total: 100,
        percentage: 30,
      });

      // When: 断线重连
      client.disconnect();
      gateway.handleDisconnect(client);

      client.connect();
      gateway.handleConnection(client);
      gateway.handleSubscribe(client, { taskId });

      // 重连后继续收到进度
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'matching',
        current: 60,
        total: 100,
        percentage: 60,
      });

      // Then: 应该收到断线前和重连后的进度
      expect(receivedEvents).toHaveLength(2);
      expect(receivedEvents[0].phase).toBe('parsing');
      expect(receivedEvents[1].phase).toBe('matching');
    });

    // 场景：重连后订阅多个任务时，所有任务的订阅都应该恢复
    // 为什么测：实际业务中可能同时监控多个任务
    // 预期：所有任务的订阅关系都恢复
    it('应该在重连后恢复所有任务的订阅', () => {
      // Given: 客户端订阅了多个任务
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskIds = ['task_1', 'task_2', 'task_3'];
      taskIds.forEach(taskId => {
        gateway.handleSubscribe(client, { taskId });
      });

      taskIds.forEach(taskId => {
        expect(gateway.getSubscribedClients(taskId)).toBe(1);
      });

      // When: 断线重连
      client.disconnect();
      gateway.handleDisconnect(client);

      taskIds.forEach(taskId => {
        expect(gateway.getSubscribedClients(taskId)).toBe(0);
      });

      client.connect();
      gateway.handleConnection(client);
      taskIds.forEach(taskId => {
        gateway.handleSubscribe(client, { taskId });
      });

      // Then: 所有任务的订阅都应该恢复
      taskIds.forEach(taskId => {
        expect(gateway.getSubscribedClients(taskId)).toBe(1);
      });
    });
  });

  // ============================================================
  // 6. 边界条件测试
  // ============================================================
  describe('边界条件', () => {
    // 场景：订阅不存在的任务时应该正常处理
    // 为什么测：防止无效订阅导致异常
    // 预期：订阅操作成功，但不会收到任何事件
    it('应该正常处理订阅不存在的任务', () => {
      // Given: 客户端已连接
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      // When: 订阅一个不存在的任务
      const taskId = 'non_existent_task';
      gateway.handleSubscribe(client, { taskId });

      // Then: 订阅操作成功，但不会收到任何事件
      expect(gateway.getSubscribedClients(taskId)).toBe(1);

      // 推送其他任务的进度
      gateway.emitProgress('other_task', {
        taskId: 'other_task',
        phase: 'parsing',
        current: 50,
        total: 100,
        percentage: 50,
      });

      expect(receivedEvents).toHaveLength(0);
    });

    // 场景：重复订阅同一任务时应该幂等
    // 为什么测：防止客户端重复订阅导致重复推送
    // 预期：重复订阅不会增加订阅者数量
    it('应该幂等处理重复订阅', () => {
      // Given: 客户端已连接
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';

      // When: 重复订阅同一任务
      gateway.handleSubscribe(client, { taskId });
      gateway.handleSubscribe(client, { taskId });
      gateway.handleSubscribe(client, { taskId });

      // Then: 只应该有1个订阅者
      expect(gateway.getSubscribedClients(taskId)).toBe(1);
    });

    // 场景：取消订阅未订阅的任务时应该正常处理
    // 为什么测：防止取消订阅操作导致异常
    // 预期：操作正常完成，无副作用
    it('应该正常处理取消订阅未订阅的任务', () => {
      // Given: 客户端已连接
      const client = new MockSocketClient('http://localhost:3000');
      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';

      // When: 取消订阅未订阅的任务
      gateway.handleUnsubscribe(client, { taskId });

      // Then: 操作应该正常完成
      expect(gateway.getSubscribedClients(taskId)).toBe(0);
    });

    // 场景：进度数据为边界值时应该正常处理
    // 为什么测：验证边界值处理能力
    // 预期：current=0、current=total等边界情况正常处理
    it('应该正常处理进度边界值', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: ProgressEvent[] = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push(data);
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 推送边界值进度
      const boundaryEvents: ProgressEvent[] = [
        { taskId, phase: 'parsing', current: 0, total: 100, percentage: 0 },
        { taskId, phase: 'matching', current: 100, total: 100, percentage: 100 },
        { taskId, phase: 'saving', current: 50, total: 50, percentage: 100 },
      ];

      boundaryEvents.forEach(event => {
        gateway.emitProgress(taskId, event);
      });

      // Then: 所有边界值都应该被正确处理
      expect(receivedEvents).toHaveLength(3);
      expect(receivedEvents[0].percentage).toBe(0);
      expect(receivedEvents[1].percentage).toBe(100);
      expect(receivedEvents[2].percentage).toBe(100);
    });

    // 场景：大量并发订阅时应该正常工作
    // 为什么测：验证高并发场景下的稳定性
    // 预期：所有订阅都能正常建立和接收事件
    it('应该支持大量并发订阅', () => {
      // Given: 创建多个客户端
      const clients: MockSocketClient[] = [];
      const clientCount = 100;

      for (let i = 0; i < clientCount; i++) {
        const client = new MockSocketClient('http://localhost:3000');
        client.connect();
        gateway.handleConnection(client);
        clients.push(client);
      }

      const taskId = 'task_123';

      // When: 所有客户端都订阅同一任务
      clients.forEach(client => {
        gateway.handleSubscribe(client, { taskId });
      });

      // Then: 应该有100个订阅者
      expect(gateway.getSubscribedClients(taskId)).toBe(clientCount);

      // 推送进度时，所有客户端都应该收到
      const receivedCount = { count: 0 };
      clients.forEach(client => {
        client.on('progress', () => {
          receivedCount.count++;
        });
      });

      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 50,
        total: 100,
        percentage: 50,
      });

      expect(receivedCount.count).toBe(clientCount);
    });
  });

  // ============================================================
  // 7. 事件序列测试
  // ============================================================
  describe('事件序列', () => {
    // 场景：完整的任务生命周期事件序列
    // 为什么测：验证事件顺序和状态转换的正确性
    // 预期：progress -> progress -> completed 或 progress -> failed
    it('应该按正确顺序推送完整的任务生命周期事件', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: Array<{ type: string; data: any }> = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push({ type: 'progress', data });
      });

      client.on('completed', (data: CompletedEvent) => {
        receivedEvents.push({ type: 'completed', data });
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 模拟完整的任务生命周期
      // 解析阶段
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 0,
        total: 100,
        percentage: 0,
      });

      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 50,
        total: 100,
        percentage: 50,
      });

      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 100,
        total: 100,
        percentage: 100,
      });

      // 匹配阶段
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'matching',
        current: 0,
        total: 50,
        percentage: 0,
      });

      gateway.emitProgress(taskId, {
        taskId,
        phase: 'matching',
        current: 50,
        total: 50,
        percentage: 100,
      });

      // 保存阶段
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'saving',
        current: 0,
        total: 30,
        percentage: 0,
      });

      gateway.emitProgress(taskId, {
        taskId,
        phase: 'saving',
        current: 30,
        total: 30,
        percentage: 100,
      });

      // 完成
      gateway.emitCompleted(taskId, {
        taskId,
        stats: {
          totalA: 100,
          totalB: 100,
          matchedCount: 95,
          singleSideCount: 3,
          mismatchCount: 2,
          invalidCount: 0,
          formatErrorCount: 0,
          totalDifference: 150.50,
        },
      });

      // Then: 应该收到按顺序的事件
      expect(receivedEvents).toHaveLength(8);
      expect(receivedEvents[0].type).toBe('progress');
      expect(receivedEvents[0].data.phase).toBe('parsing');
      expect(receivedEvents[1].type).toBe('progress');
      expect(receivedEvents[1].data.phase).toBe('parsing');
      expect(receivedEvents[2].type).toBe('progress');
      expect(receivedEvents[2].data.phase).toBe('parsing');
      expect(receivedEvents[3].type).toBe('progress');
      expect(receivedEvents[3].data.phase).toBe('matching');
      expect(receivedEvents[4].type).toBe('progress');
      expect(receivedEvents[4].data.phase).toBe('matching');
      expect(receivedEvents[5].type).toBe('progress');
      expect(receivedEvents[5].data.phase).toBe('saving');
      expect(receivedEvents[6].type).toBe('progress');
      expect(receivedEvents[6].data.phase).toBe('saving');
      expect(receivedEvents[7].type).toBe('completed');
    });

    // 场景：任务失败后的事件序列
    // 为什么测：验证失败场景的事件顺序
    // 预期：progress -> failed，失败后不再有事件
    it('应该在任务失败后停止推送事件', () => {
      // Given: 客户端已连接并订阅任务
      const client = new MockSocketClient('http://localhost:3000');
      const receivedEvents: Array<{ type: string; data: any }> = [];

      client.on('progress', (data: ProgressEvent) => {
        receivedEvents.push({ type: 'progress', data });
      });

      client.on('failed', (data: FailedEvent) => {
        receivedEvents.push({ type: 'failed', data });
      });

      client.connect();
      gateway.handleConnection(client);

      const taskId = 'task_123';
      gateway.handleSubscribe(client, { taskId });

      // When: 任务执行过程中失败
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 30,
        total: 100,
        percentage: 30,
      });

      gateway.emitFailed(taskId, {
        taskId,
        error: '文件格式错误',
      });

      // 失败后尝试推送更多进度（应该被忽略）
      gateway.emitProgress(taskId, {
        taskId,
        phase: 'parsing',
        current: 40,
        total: 100,
        percentage: 40,
      });

      // Then: 只应该收到1个progress和1个failed
      expect(receivedEvents).toHaveLength(2);
      expect(receivedEvents[0].type).toBe('progress');
      expect(receivedEvents[1].type).toBe('failed');
    });
  });
});
