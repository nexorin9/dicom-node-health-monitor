/**
 * Prometheus Metrics HTTP Server
 * 暴露 /metrics、/health、/status 端点
 */

import express, { Request, Response } from 'express';
import * as client from 'prom-client';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { AlertEngine } from './AlertEngine';

// 初始化 Prometheus registry
const register = new client.Registry();

// 添加默认指标（process、nodejs 等）
client.collectDefaultMetrics({ register });

// DICOM 节点相关指标
const dicomNodesTotal = new client.Gauge({
  name: 'dicom_nodes_total',
  help: 'Total number of monitored DICOM nodes',
  registers: [register]
});

const dicomNodesUp = new client.Gauge({
  name: 'dicom_nodes_up',
  help: 'Number of DICOM nodes that are UP',
  registers: [register]
});

const dicomNodesDown = new client.Gauge({
  name: 'dicom_nodes_down',
  help: 'Number of DICOM nodes that are DOWN',
  registers: [register]
});

const dicomProbeLatencyMs = new client.Histogram({
  name: 'dicom_probe_latency_ms',
  help: 'DICOM probe latency in milliseconds',
  labelNames: ['node_id', 'node_name'],
  buckets: [50, 100, 200, 500, 1000, 2000],
  registers: [register]
});

const dicomAlertsActive = new client.Gauge({
  name: 'dicom_alerts_active',
  help: 'Number of active (unacknowledged) alerts',
  registers: [register]
});

const dicomProbeSuccessRate = new client.Gauge({
  name: 'dicom_probe_success_rate',
  help: 'DICOM probe success rate (0-1)',
  registers: [register]
});

export class MetricsServer {
  private app: express.Application;
  private port: number;
  private stateMachines: Map<string, NodeStateMachine> = new Map();
  private alertEngine: AlertEngine | null = null;
  private server: ReturnType<express.Application['listen']> | null = null;

  constructor(port: number = 8080) {
    this.port = port;
    this.app = express();
    this.setupRoutes();
  }

  /**
   * 设置路由
   */
  private setupRoutes(): void {
    // Prometheus metrics 端点
    this.app.get('/metrics', async (req: Request, res: Response) => {
      try {
        this.updateMetrics();
        res.set('Content-Type', register.contentType);
        res.end(await register.metrics());
      } catch (error) {
        res.status(500).end();
      }
    });

    // 健康检查端点
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
      });
    });

    // 状态概览端点（JSON 格式）
    this.app.get('/status', (req: Request, res: Response) => {
      this.updateMetrics();
      res.json({
        nodes: {
          total: this.getNodeCount(),
          up: this.getUpCount(),
          down: this.getDownCount(),
          degraded: this.getDegradedCount()
        },
        alerts: this.alertEngine ? {
          active: this.alertEngine.getActiveAlerts().length,
          total: this.alertEngine.getAllAlerts().length
        } : { active: 0, total: 0 },
        timestamp: new Date().toISOString()
      });
    });
  }

  /**
   * 更新 Prometheus 指标
   */
  private updateMetrics(): void {
    if (!this.alertEngine) return;

    // 获取统计
    const stats = this.alertEngine.getStats();
    const activeAlerts = this.alertEngine.getActiveAlerts();

    // 更新指标
    dicomNodesTotal.set(this.getNodeCount());
    dicomNodesUp.set(this.getUpCount());
    dicomNodesDown.set(this.getDownCount());
    dicomAlertsActive.set(activeAlerts.length);
    dicomProbeSuccessRate.set(this.getOverallSuccessRate());

    // 更新每个节点的延时直方图
    for (const [nodeId, machine] of this.stateMachines) {
      const avgLat = machine.getAverageLatency();
      if (avgLat > 0) {
        const nodeName = machine.getNodeName();
        dicomProbeLatencyMs.labels(nodeId, nodeName).observe(avgLat);
      }
    }
  }

  /**
   * 获取节点总数
   */
  private getNodeCount(): number {
    return this.stateMachines.size;
  }

  /**
   * 获取在线节点数
   */
  private getUpCount(): number {
    let count = 0;
    for (const sm of this.stateMachines.values()) {
      if (sm.getCurrentStatus() === 'UP') count++;
    }
    return count;
  }

  /**
   * 获取离线节点数
   */
  private getDownCount(): number {
    let count = 0;
    for (const sm of this.stateMachines.values()) {
      if (sm.getCurrentStatus() === 'DOWN') count++;
    }
    return count;
  }

  /**
   * 获取降级节点数
   */
  private getDegradedCount(): number {
    let count = 0;
    for (const sm of this.stateMachines.values()) {
      if (sm.getCurrentStatus() === 'DEGRADED') count++;
    }
    return count;
  }

  /**
   * 计算整体成功率
   */
  private getOverallSuccessRate(): number {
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
   * 绑定状态机映射
   */
  public setStateMachines(machines: Map<string, NodeStateMachine>): void {
    this.stateMachines = machines;
  }

  /**
   * 绑定告警引擎
   */
  public setAlertEngine(engine: AlertEngine): void {
    this.alertEngine = engine;
  }

  /**
   * 启动 HTTP 服务器
   */
  public start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = this.app.listen(this.port, () => {
        console.log(`[HTTP] Metrics server listening on port ${this.port}`);
        console.log(`[HTTP] - /metrics (Prometheus)`);
        console.log(`[HTTP] - /health (health check)`);
        console.log(`[HTTP] - /status (JSON status)`);
        resolve();
      });
    });
  }

  /**
   * 停止 HTTP 服务器
   */
  public stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}

export default MetricsServer;