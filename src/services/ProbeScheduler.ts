/**
 * 数据采集调度器
 * 负责按配置的间隔对所有节点执行探测，更新状态机，处理重试队列，触发告警引擎
 */

import * as fs from 'fs';
import * as path from 'path';
import { DicomConfig, DicomNode, DicomNodeStatus, ProbeResult } from '../types';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { DicomProbeSimulator } from './DicomProbeSimulator';
import { RetryEngine, RetryTask } from './RetryEngine';
import { AlertEngine } from './AlertEngine';
import { logProbe, logStatusChange, logInfo, logError } from '../utils/logger';

/**
 * 探测调度器类
 * 负责管理整个探测生命周期
 */
export class ProbeScheduler {
  private config: DicomConfig;
  private stateMachines: Map<string, NodeStateMachine> = new Map();
  private probeSimulator: DicomProbeSimulator;
  private retryEngine: RetryEngine;
  private alertEngine: AlertEngine;
  private running: boolean = false;
  private probeTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private probeLogPath: string;

  constructor(config: DicomConfig) {
    this.config = config;
    this.probeSimulator = new DicomProbeSimulator();
    this.retryEngine = new RetryEngine();
    this.alertEngine = new AlertEngine(config.alertConfig || {
      downDurationThresholdMs: 15000,
      suppressionWindowMs: 30000
    });

    // 初始化节点状态机
    for (const node of config.nodes) {
      if (node.enabled !== false) {
        const sm = new NodeStateMachine(
          node,
          config.probeConfig?.downThreshold || 3,
          config.probeConfig?.upThreshold || 3
        );
        this.stateMachines.set(node.id, sm);
      }
    }

    // 确保 data 目录存在
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    // 探测日志路径
    this.probeLogPath = path.join(dataDir, 'probe_log.jsonl');

    // 注册告警监听器
    this.alertEngine.onAlert((alert) => {
      console.log(`[ALERT] ${alert.level} - ${alert.message}`);
    });

    // 启动告警升级检查器（定期检查未确认告警是否需要升级）
    this.alertEngine.startEscalationChecker(60000);

    // 配置 Webhook URL（如果配置中有）
    if (config.webhook?.enabled && config.webhook?.url) {
      this.alertEngine.setWebhookUrl(config.webhook.url);
      console.log(`[WEBHOOK] 已配置 Webhook: ${config.webhook.url}`);
    }
  }

  /**
   * 启动采集循环
   */
  start(): void {
    if (this.running) {
      console.log('探测调度器已在运行中...');
      return;
    }

    this.running = true;
    console.log('探测调度器已启动');
    console.log(`监控 ${this.stateMachines.size} 个节点`);

    // 注册信号处理（优雅关闭）
    process.on('SIGTERM', () => this.stop());
    process.on('SIGINT', () => this.stop());

    // 立即执行一次探测
    this.probeAllNodes();

    // 设置定时探测
    this.scheduleNextProbe();

    // 设置心跳日志
    this.startHeartbeat();
  }

  /**
   * 优雅停止
   */
  stop(): void {
    console.log('正在停止探测调度器...');
    this.running = false;

    if (this.probeTimer) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    this.retryEngine.clear();
    console.log('探测调度器已停止');
  }

  /**
   * 探测所有节点
   */
  async probeAllNodes(): Promise<void> {
    if (!this.running) return;

    const probePromises: Promise<void>[] = [];

    for (const node of this.config.nodes) {
      if (node.enabled === false) continue;

      probePromises.push(this.probeNode(node));
    }

    await Promise.all(probePromises);
  }

  /**
   * 探测单个节点
   */
  private async probeNode(node: DicomNode): Promise<void> {
    const stateMachine = this.stateMachines.get(node.id);
    if (!stateMachine) return;

    try {
      // 执行探测
      const result = await this.probeSimulator.probe(node);

      // 写入结构化日志
      logProbe(node.id, result.success, result.latencyMs, result.errorMessage);
      this.writeProbeLog(result);

      // 更新状态机
      const oldStatus = stateMachine.getCurrentStatus();
      const newStatus = stateMachine.probe(result.success, result.latencyMs, result.errorMessage);

      // 状态变化时记录日志
      if (oldStatus !== newStatus) {
        logStatusChange(node.id, node.name, oldStatus, newStatus);
      }

      // 处理重试
      if (newStatus === DicomNodeStatus.DOWN && result.success === false) {
        this.retryEngine.scheduleRetry(node.id, node.retryStrategy?.maxAttempts || 3);
      } else if (result.success) {
        this.retryEngine.cancelRetry(node.id);
      }

      // 触发告警引擎
      const downDuration = stateMachine.getStatusDuration();
      this.alertEngine.onNodeStatusChange(
        node.id,
        node.name,
        oldStatus,
        newStatus,
        downDuration
      );

    } catch (error) {
      console.error(`探测节点 ${node.id} 失败:`, (error as Error).message);
    }
  }

  /**
   * 调度下一次探测
   */
  private scheduleNextProbe(): void {
    if (!this.running) return;

    // 获取最短探测间隔
    const intervalMs = Math.min(
      ...this.config.nodes
        .filter(n => n.enabled !== false)
        .map(n => n.probeIntervalMs || 30000)
    );

    this.probeTimer = setTimeout(async () => {
      await this.probeAllNodes();

      // 处理重试队列
      this.processRetries();

      // 继续调度下一次探测
      this.scheduleNextProbe();
    }, intervalMs);
  }

  /**
   * 处理重试队列
   */
  private processRetries(): void {
    const dueTasks = this.retryEngine.processRetries();

    for (const task of dueTasks) {
      const node = this.config.nodes.find(n => n.id === task.nodeId);
      if (node) {
        console.log(`[RETRY] 正在重试节点 ${node.name} (第 ${task.attempt} 次)`);
        this.probeNode(node);
      }
    }
  }

  /**
   * 写入探测日志（JSON Lines 格式）
   */
  private writeProbeLog(result: ProbeResult): void {
    try {
      const line = JSON.stringify(result) + '\n';
      fs.appendFileSync(this.probeLogPath, line, 'utf-8');
    } catch (error) {
      console.error('写入探测日志失败:', (error as Error).message);
    }
  }

  /**
   * 启动心跳日志
   */
  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      if (!this.running) return;

      const stats = this.getStats();
      console.log(
        `[HEARTBEAT] 节点: ${stats.total} | 在线: ${stats.up} | 离线: ${stats.down} | 降级: ${stats.degraded} | 成功率: ${(stats.successRate * 100).toFixed(1)}%`
      );
    }, 30000); // 每30秒输出一次心跳
  }

  /**
   * 获取当前统计信息
   */
  getStats(): {
    total: number;
    up: number;
    down: number;
    degraded: number;
    unknown: number;
    successRate: number;
    averageLatency: number;
  } {
    let up = 0, down = 0, degraded = 0, unknown = 0;
    let totalLatency = 0;
    let latencyCount = 0;

    for (const sm of this.stateMachines.values()) {
      const status = sm.getCurrentStatus();
      switch (status) {
        case DicomNodeStatus.UP: up++; break;
        case DicomNodeStatus.DOWN: down++; break;
        case DicomNodeStatus.DEGRADED: degraded++; break;
        case DicomNodeStatus.UNKNOWN: unknown++; break;
      }

      const avgLat = sm.getAverageLatency();
      if (avgLat > 0) {
        totalLatency += avgLat;
        latencyCount++;
      }
    }

    return {
      total: this.stateMachines.size,
      up,
      down,
      degraded,
      unknown,
      successRate: this.calculateOverallSuccessRate(),
      averageLatency: latencyCount > 0 ? totalLatency / latencyCount : 0
    };
  }

  /**
   * 计算整体成功率
   */
  private calculateOverallSuccessRate(): number {
    let totalSuccess = 0;
    let totalProbes = 0;

    for (const sm of this.stateMachines.values()) {
      const history = sm.getAllHistory();
      totalProbes += history.length;
      totalSuccess += history.filter(r => r.success).length;
    }

    return totalProbes > 0 ? totalSuccess / totalProbes : 1.0;
  }

  /**
   * 获取状态机映射
   */
  getStateMachines(): Map<string, NodeStateMachine> {
    return this.stateMachines;
  }

  /**
   * 获取告警引擎
   */
  getAlertEngine(): AlertEngine {
    return this.alertEngine;
  }

  /**
   * 获取重试引擎
   */
  getRetryEngine(): RetryEngine {
    return this.retryEngine;
  }

  /**
   * 检查是否在运行
   */
  isRunning(): boolean {
    return this.running;
  }
}

export default ProbeScheduler;