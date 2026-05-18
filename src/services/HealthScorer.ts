/**
 * 节点健康度评分服务
 * 基于连续在线时长、探测成功率、平均延时计算综合评分（0-100）
 */

import { DicomNodeStatus, ProbeResult } from '../types/dicom';
import { NodeStateMachine } from '../models/NodeStateMachine';

/**
 * 健康评分因素
 */
export interface HealthScoreFactors {
  uptimeScore: number;      // 在线时长得分（0-30）
  successRateScore: number; // 成功率得分（0-40）
  latencyScore: number;     // 延时得分（0-30）
}

/**
 * 节点健康评分
 */
export interface HealthScore {
  nodeId: string;           // 节点ID
  nodeName: string;         // 节点名称
  score: number;            // 综合评分（0-100）
  factors: HealthScoreFactors; // 各因素得分
  successRate: number;     // 探测成功率
  avgLatencyMs: number;     // 平均延时
  uptimeHours: number;      // 连续在线小时数
}

/**
 * 健康评分配置
 */
export interface HealthScoreConfig {
  successRateWeight: number;   // 成功率权重，默认40
  latencyWeight: number;        // 延时权重，默认30
  uptimeWeight: number;         // 在线时长权重，默认30
  latencyThresholdMs: number;   // 延时基准阈值（ms），超过此值延时得分为0，默认1000
  uptimeHoursMax: number;       // 在线时长基准（小时），默认72（3天）
}

/**
 * 默认配置
 */
const DEFAULT_CONFIG: HealthScoreConfig = {
  successRateWeight: 40,
  latencyWeight: 30,
  uptimeWeight: 30,
  latencyThresholdMs: 1000,
  uptimeHoursMax: 72
};

/**
 * 健康度评分引擎
 */
export class HealthScorer {
  private config: HealthScoreConfig;

  constructor(config: Partial<HealthScoreConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * 计算单个节点的健康评分
   * @param stateMachine 节点状态机
   * @param recentProbes 最近探测结果列表（可选，用于计算实时指标）
   * @returns 健康评分
   */
  calculateScore(stateMachine: NodeStateMachine, recentProbes?: ProbeResult[]): HealthScore {
    const node = stateMachine.getNode();

    // 计算成功率（最近5分钟）
    const successRate = stateMachine.getSuccessRate(300);
    const successRateScore = successRate * this.config.successRateWeight;

    // 计算平均延时
    const avgLatencyMs = recentProbes
      ? this.calculateAvgLatency(recentProbes)
      : stateMachine.getAverageLatency(300);
    const latencyScore = Math.max(0, (1 - avgLatencyMs / this.config.latencyThresholdMs)) * this.config.latencyWeight;

    // 计算在线时长得分
    const uptimeSeconds = stateMachine.getStatusDuration();
    const uptimeHours = uptimeSeconds / (1000 * 60 * 60);
    const uptimeScore = Math.min(uptimeHours / this.config.uptimeHoursMax, 1) * this.config.uptimeWeight;

    // 综合评分
    const score = Math.round(successRateScore + latencyScore + uptimeScore);

    return {
      nodeId: node.id,
      nodeName: node.name,
      score,
      factors: {
        uptimeScore: Math.round(uptimeScore * 10) / 10,
        successRateScore: Math.round(successRateScore * 10) / 10,
        latencyScore: Math.round(latencyScore * 10) / 10
      },
      successRate: Math.round(successRate * 1000) / 10, // 保留1位小数
      avgLatencyMs: Math.round(avgLatencyMs),
      uptimeHours: Math.round(uptimeHours * 10) / 10 // 保留1位小数
    };
  }

  /**
   * 从探测结果列表计算平均延时
   */
  private calculateAvgLatency(probes: ProbeResult[]): number {
    const successfulProbes = probes.filter(p => p.success && p.latencyMs > 0);
    if (successfulProbes.length === 0) return 0;
    const sum = successfulProbes.reduce((acc, p) => acc + p.latencyMs, 0);
    return sum / successfulProbes.length;
  }

  /**
   * 计算所有节点的健康评分
   * @param stateMachines 节点状态机映射
   * @returns 健康评分列表
   */
  calculateAllScores(stateMachines: Map<string, NodeStateMachine>): HealthScore[] {
    const scores: HealthScore[] = [];

    for (const stateMachine of stateMachines.values()) {
      scores.push(this.calculateScore(stateMachine));
    }

    return scores;
  }

  /**
   * 获取健康评分排名（从高到低）
   * @param stateMachines 节点状态机映射
   * @returns 排序后的健康评分列表
   */
  getRanking(stateMachines: Map<string, NodeStateMachine>): HealthScore[] {
    return this.calculateAllScores(stateMachines)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * 获取评分等级描述
   * @param score 综合评分
   * @returns 等级描述
   */
  getScoreGrade(score: number): string {
    if (score >= 90) return '优秀';
    if (score >= 75) return '良好';
    if (score >= 60) return '一般';
    if (score >= 40) return '较差';
    return '危险';
  }

  /**
   * 获取评分对应的颜色代码
   * @param score 综合评分
   * @returns ANSI 颜色代码
   */
  getScoreColor(score: number): string {
    if (score >= 90) return '\x1b[32m'; // 绿色
    if (score >= 75) return '\x1b[36m'; // 青色
    if (score >= 60) return '\x1b[33m'; // 黄色
    if (score >= 40) return '\x1b[35m'; // 洋红色
    return '\x1b[31m'; // 红色
  }
}

export default HealthScorer;