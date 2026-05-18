/**
 * 历史数据回放调度器
 * 读取模拟探测数据文件，模拟数据采集过程，输出与实时监控相同的大屏和报告
 */

import * as fs from 'fs';
import * as path from 'path';
import { DicomNode, DicomNodeStatus, ProbeResult } from '../types';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { AlertEngine } from './AlertEngine';
import { Dashboard } from '../cli/Dashboard';

export interface ReplayOptions {
  filePath: string;
  speed?: number;           // 回放倍速，默认为10x
  silent?: boolean;         // 是否禁用声音告警
  outputDir?: string;       // 报告输出目录
}

interface ReplayStats {
  totalProbes: number;
  successfulProbes: number;
  failedProbes: number;
  nodesUp: number;
  nodesDown: number;
  nodesDegraded: number;
  replayDurationMs: number;
}

/**
 * 历史数据回放调度器
 */
export class ReplayScheduler {
  private nodes: DicomNode[];
  private stateMachines: Map<string, NodeStateMachine> = new Map();
  private alertEngine: AlertEngine;
  private probeResults: ProbeResult[] = [];
  private running: boolean = false;
  private options: ReplayOptions;

  constructor(nodes: DicomNode[], alertEngine: AlertEngine, options: ReplayOptions) {
    this.nodes = nodes;
    this.alertEngine = alertEngine;
    this.options = {
      filePath: options.filePath,
      speed: options.speed || 10,
      silent: options.silent !== undefined ? options.silent : true,
      outputDir: options.outputDir || 'data/reports'
    };

    // 初始化节点状态机
    for (const node of nodes) {
      if (node.enabled !== false) {
        const sm = new NodeStateMachine(
          node,
          3, // downThreshold
          3  // upThreshold
        );
        this.stateMachines.set(node.id, sm);
      }
    }
  }

  /**
   * 加载历史探测数据
   */
  loadProbeData(): void {
    try {
      const fileContent = fs.readFileSync(this.options.filePath, 'utf-8');
      const lines = fileContent.split('\n').filter(line => line.trim());

      for (const line of lines) {
        try {
          const result = JSON.parse(line) as ProbeResult;
          this.probeResults.push(result);
        } catch (e) {
          // 跳过格式错误的行
          console.warn(`跳过格式错误的行: ${line.substring(0, 50)}...`);
        }
      }

      console.log(`已加载 ${this.probeResults.length} 条探测记录`);
    } catch (error) {
      throw new Error(`无法读取探测数据文件: ${(error as Error).message}`);
    }
  }

  /**
   * 开始回放
   */
  async replay(dashboard?: Dashboard): Promise<ReplayStats> {
    if (this.probeResults.length === 0) {
      throw new Error('没有可回放的数据，请先调用 loadProbeData()');
    }

    this.running = true;
    const startTime = Date.now();

    console.log(`\n开始回放历史数据（${this.options.speed}x 倍速）...`);
    console.log(`总记录数: ${this.probeResults.length}`);

    // 按时间戳排序
    this.probeResults.sort((a, b) => a.timestamp - b.timestamp);

    const firstTimestamp = this.probeResults[0].timestamp;
    const lastTimestamp = this.probeResults[this.probeResults.length - 1].timestamp;
    const realDurationMs = lastTimestamp - firstTimestamp;
    const scaledDurationMs = realDurationMs / this.options.speed!;

    console.log(`数据时间范围: ${new Date(firstTimestamp).toLocaleString()} - ${new Date(lastTimestamp).toLocaleString()}`);
    console.log(`预计回放时长: ${Math.round(scaledDurationMs / 1000)} 秒\n`);

    // 用于进度显示
    let lastProgressUpdate = 0;
    const progressInterval = Math.max(1, Math.floor(this.probeResults.length / 20));

    for (let i = 0; i < this.probeResults.length && this.running; i++) {
      const result = this.probeResults[i];

      // 计算实际等待时间（根据倍速调整）
      if (i > 0) {
        const prevTimestamp = this.probeResults[i - 1].timestamp;
        const timeDiff = result.timestamp - prevTimestamp;
        const scaledDelay = timeDiff / this.options.speed!;

        // 小延迟使用 setTimeout，大延迟则快进
        if (scaledDelay > 100) {
          await this.sleep(scaledDelay);
        }
      }

      // 处理探测结果
      this.processProbeResult(result);

      // 更新仪表盘（如果提供）
      if (dashboard && i % 10 === 0) {
        dashboard.renderOnce(
          this.nodes,
          this.stateMachines,
          this.alertEngine.getActiveAlerts()
        );
      }

      // 进度显示
      if (i - lastProgressUpdate >= progressInterval) {
        const progress = ((i + 1) / this.probeResults.length * 100).toFixed(1);
        const elapsed = Date.now() - startTime;
        const eta = this.estimateETA(i, elapsed);
        process.stdout.write(`\r进度: ${progress}% | 已回放: ${i + 1}/${this.probeResults.length} | 预计剩余: ${eta}`);
        lastProgressUpdate = i;
      }
    }

    console.log('\n');

    // 生成统计摘要
    const stats = this.generateStats(startTime);

    return stats;
  }

  /**
   * 处理单条探测结果
   */
  private processProbeResult(result: ProbeResult): void {
    const stateMachine = this.stateMachines.get(result.nodeId);
    if (!stateMachine) return;

    const node = stateMachine.getNode();
    const oldStatus = stateMachine.getCurrentStatus();
    const newStatus = stateMachine.probe(result.success, result.latencyMs, result.errorMessage);

    // 如果状态变化，触发告警引擎
    if (oldStatus !== newStatus) {
      const downDuration = stateMachine.getStatusDuration();
      this.alertEngine.onNodeStatusChange(
        result.nodeId,
        node.name,
        oldStatus,
        newStatus,
        downDuration
      );
    }
  }

  /**
   * 停止回放
   */
  stop(): void {
    this.running = false;
  }

  /**
   * 生成统计摘要
   */
  private generateStats(startTime: number): ReplayStats {
    let successfulProbes = 0;
    let failedProbes = 0;
    let nodesUp = 0;
    let nodesDown = 0;
    let nodesDegraded = 0;

    for (const sm of this.stateMachines.values()) {
      const status = sm.getCurrentStatus();
      switch (status) {
        case DicomNodeStatus.UP: nodesUp++; break;
        case DicomNodeStatus.DOWN: nodesDown++; break;
        case DicomNodeStatus.DEGRADED: nodesDegraded++; break;
      }
    }

    for (const result of this.probeResults) {
      if (result.success) {
        successfulProbes++;
      } else {
        failedProbes++;
      }
    }

    return {
      totalProbes: this.probeResults.length,
      successfulProbes,
      failedProbes,
      nodesUp,
      nodesDown,
      nodesDegraded,
      replayDurationMs: Date.now() - startTime
    };
  }

  /**
   * 估算剩余时间
   */
  private estimateETA(currentIndex: number, elapsedMs: number): string {
    if (currentIndex === 0) return '计算中...';

    const progress = currentIndex / this.probeResults.length;
    const totalEstimated = elapsedMs / progress;
    const remaining = totalEstimated - elapsedMs;

    if (remaining < 1000) return '< 1 秒';
    if (remaining < 60000) return `${Math.round(remaining / 1000)} 秒`;
    return `${Math.round(remaining / 60000)} 分钟`;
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
   * 休眠
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, Math.min(ms, 100)));
  }
}

export default ReplayScheduler;