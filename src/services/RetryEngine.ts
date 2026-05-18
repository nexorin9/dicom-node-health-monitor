import { DicomNode } from '../types/dicom';

/**
 * 重试任务
 */
export interface RetryTask {
  nodeId: string;          // 节点ID
  attempt: number;          // 当前重试次数（1-based）
  nextRetryTime: number;   // 下次重试时间戳（毫秒）
  maxAttempts: number;     // 最大重试次数
}

/**
 * 重试引擎事件
 */
export interface RetryEvent {
  type: 'scheduled' | 'executed' | 'cancelled' | 'exhausted';
  task: RetryTask;
  timestamp: number;
}

/**
 * 自动重试引擎
 * 使用指数退避算法管理节点重试任务
 */
export class RetryEngine {
  private queue: Map<string, RetryTask> = new Map();
  private timer: NodeJS.Timeout | null = null;
  private listeners: Array<(event: RetryEvent) => void> = [];
  private isRunning: boolean = false;

  // 指数退避时间表（毫秒）
  private readonly backoffMs: number[] = [5000, 10000, 20000]; // attempt 1→5s, 2→10s, 3→20s

  constructor() {
    // 空构造函数
  }

  /**
   * 安排重试任务
   * @param nodeId 节点ID
   * @param maxAttempts 最大重试次数，默认3次
   */
  scheduleRetry(nodeId: string, maxAttempts: number = 3): void {
    // 如果已有该节点的重试任务，不重复安排
    if (this.queue.has(nodeId)) {
      return;
    }

    const task: RetryTask = {
      nodeId,
      attempt: 1,
      nextRetryTime: Date.now() + this.backoffMs[0],
      maxAttempts
    };

    this.queue.set(nodeId, task);
    this.emitEvent({ type: 'scheduled', task, timestamp: Date.now() });

    // 启动定时器
    this.startTimer();
  }

  /**
   * 取消重试任务
   * @param nodeId 节点ID
   */
  cancelRetry(nodeId: string): void {
    const task = this.queue.get(nodeId);
    if (task) {
      this.queue.delete(nodeId);
      this.emitEvent({ type: 'cancelled', task, timestamp: Date.now() });
    }

    // 如果队列为空，停止定时器
    if (this.queue.size === 0) {
      this.stopTimer();
    }
  }

  /**
   * 处理到期的重试任务
   * @returns 需要立即执行的重试任务数组
   */
  processRetries(): RetryTask[] {
    const now = Date.now();
    const dueTasks: RetryTask[] = [];

    for (const [nodeId, task] of this.queue.entries()) {
      if (task.nextRetryTime <= now) {
        dueTasks.push(task);
      }
    }

    return dueTasks;
  }

  /**
   * 执行重试后调用，更新任务状态
   * @param nodeId 节点ID
   * @param success 重试是否成功
   */
  onRetryResult(nodeId: string, success: boolean): void {
    if (!success) {
      // 重试失败，增加重试次数
      const task = this.queue.get(nodeId);
      if (task) {
        task.attempt++;

        if (task.attempt > task.maxAttempts) {
          // 达到最大重试次数，取消任务
          this.queue.delete(nodeId);
          this.emitEvent({ type: 'exhausted', task, timestamp: Date.now() });

          if (this.queue.size === 0) {
            this.stopTimer();
          }
        } else {
          // 计算下一次重试时间（指数退避）
          const backoffIndex = Math.min(task.attempt - 1, this.backoffMs.length - 1);
          task.nextRetryTime = Date.now() + this.backoffMs[backoffIndex];
        }
      }
    } else {
      // 重试成功，取消后续重试
      this.cancelRetry(nodeId);
    }
  }

  /**
   * 获取当前队列中的任务
   */
  getQueue(): Map<string, RetryTask> {
    return new Map(this.queue);
  }

  /**
   * 获取指定节点的重试任务
   */
  getTask(nodeId: string): RetryTask | undefined {
    return this.queue.get(nodeId);
  }

  /**
   * 获取下一个到期任务的时间（毫秒）
   * 用于调度下一次检查
   */
  getNextRetryDelay(): number {
    if (this.queue.size === 0) {
      return -1;
    }

    let minDelay = Infinity;
    const now = Date.now();

    for (const task of this.queue.values()) {
      const delay = task.nextRetryTime - now;
      if (delay < minDelay) {
        minDelay = delay;
      }
    }

    return Math.max(0, minDelay);
  }

  /**
   * 获取队列中等待重试的任务数量
   */
  getQueueSize(): number {
    return this.queue.size;
  }

  /**
   * 检查是否有指定节点的重试任务
   */
  hasTask(nodeId: string): boolean {
    return this.queue.has(nodeId);
  }

  /**
   * 清除所有重试任务
   */
  clear(): void {
    this.queue.clear();
    this.stopTimer();
  }

  /**
   * 订阅重试事件
   */
  onEvent(listener: (event: RetryEvent) => void): void {
    this.listeners.push(listener);
  }

  /**
   * 取消订阅
   */
  offEvent(listener: (event: RetryEvent) => void): void {
    const index = this.listeners.indexOf(listener);
    if (index > -1) {
      this.listeners.splice(index, 1);
    }
  }

  /**
   * 触发事件
   */
  private emitEvent(event: RetryEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (e) {
        // 忽略监听器错误
      }
    }
  }

  /**
   * 启动定时器
   */
  private startTimer(): void {
    if (this.timer !== null || this.queue.size === 0) {
      return;
    }

    this.isRunning = true;
    this.scheduleNextCheck();
  }

  /**
   * 停止定时器
   */
  private stopTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
  }

  /**
   * 调度下一次检查
   */
  private scheduleNextCheck(): void {
    const delay = this.getNextRetryDelay();
    if (delay < 0) {
      this.stopTimer();
      return;
    }

    this.timer = setTimeout(() => {
      // 检查是否有到期的任务
      const dueTasks = this.processRetries();
      if (dueTasks.length > 0) {
        // 通知监听器
        for (const task of dueTasks) {
          this.emitEvent({ type: 'executed', task, timestamp: Date.now() });
        }
      }

      // 继续调度下一次检查
      if (this.queue.size > 0) {
        this.scheduleNextCheck();
      } else {
        this.stopTimer();
      }
    }, Math.min(delay, 1000)); // 最多等待1秒，避免延迟太久
  }

  /**
   * 获取重试状态摘要
   */
  getSummary(): {
    pendingCount: number;
    nodeIds: string[];
    nextRetryIn: number;
  } {
    return {
      pendingCount: this.queue.size,
      nodeIds: Array.from(this.queue.keys()),
      nextRetryIn: this.getNextRetryDelay()
    };
  }
}