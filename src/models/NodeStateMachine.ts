import { DicomNode, DicomNodeStatus, ProbeResult } from '../types/dicom';

/**
 * 节点状态机
 * 负责管理单个 DICOM 节点的状态，包括状态转移、去抖动逻辑和状态历史
 */
export class NodeStateMachine {
  private node: DicomNode;
  private consecutiveFailures: number = 0;
  private consecutiveSuccesses: number = 0;
  private currentStatus: DicomNodeStatus = DicomNodeStatus.UNKNOWN;
  private history: ProbeResult[] = [];
  private lastProbeTime: number = 0;
  private lastStatusChangeTime: number = Date.now();

  // 配置：连续失败/成功多少次才判定状态变化
  private readonly downThreshold: number;
  private readonly upThreshold: number;

  constructor(node: DicomNode, downThreshold = 3, upThreshold = 3) {
    this.node = node;
    this.downThreshold = downThreshold;
    this.upThreshold = upThreshold;
  }

  /**
   * 获取节点所属分组
   */
  getGroup(): string | undefined {
    return this.node.group;
  }

  /**
   * 获取节点配置
   */
  getNode(): DicomNode {
    return this.node;
  }

  /**
   * 获取节点名称
   */
  getNodeName(): string {
    return this.node.name;
  }

  /**
   * 获取当前状态
   */
  getCurrentStatus(): DicomNodeStatus {
    return this.currentStatus;
  }

  /**
   * 获取最后探测时间
   */
  getLastProbeTime(): number {
    return this.lastProbeTime;
  }

  /**
   * 获取连续失败次数
   */
  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  /**
   * 获取连续成功次数
   */
  getConsecutiveSuccesses(): number {
    return this.consecutiveSuccesses;
  }

  /**
   * 获取状态持续时间（毫秒）
   */
  getStatusDuration(): number {
    return Date.now() - this.lastStatusChangeTime;
  }

  /**
   * 根据探测结果更新状态
   * @param success 探测是否成功
   * @param latencyMs 探测延时
   * @param errorMessage 错误信息（如果失败）
   * @returns 更新后的状态
   */
  probe(success: boolean, latencyMs: number, errorMessage?: string): DicomNodeStatus {
    const result: ProbeResult = {
      nodeId: this.node.id,
      timestamp: Date.now(),
      success,
      latencyMs,
      errorMessage,
      simulated: this.node.simulateMode !== undefined
    };

    // 添加到历史记录（环形缓冲区，限制100条）
    this.addToHistory(result);

    this.lastProbeTime = Date.now();

    if (success) {
      this.consecutiveSuccesses++;
      this.consecutiveFailures = 0;

      // 去抖动：连续N次成功才判定为UP
      if (this.consecutiveSuccesses >= this.upThreshold && this.currentStatus !== DicomNodeStatus.UP) {
        this.currentStatus = DicomNodeStatus.UP;
        this.lastStatusChangeTime = Date.now();
      }
    } else {
      this.consecutiveFailures++;
      this.consecutiveSuccesses = 0;

      // 去抖动：连续N次失败才判定为DOWN
      if (this.consecutiveFailures >= this.downThreshold && this.currentStatus !== DicomNodeStatus.DOWN) {
        this.currentStatus = DicomNodeStatus.DOWN;
        this.lastStatusChangeTime = Date.now();
      } else if (this.consecutiveFailures > 0 && this.currentStatus === DicomNodeStatus.UP) {
        // 有失败但还未达到阈值，标记为DEGRADED
        this.currentStatus = DicomNodeStatus.DEGRADED;
        this.lastStatusChangeTime = Date.now();
      }
    }

    // 如果状态未知，设置为DEGRADED（已有失败但未达阈值）
    if (this.currentStatus === DicomNodeStatus.UNKNOWN && this.consecutiveFailures > 0) {
      this.currentStatus = DicomNodeStatus.DEGRADED;
      this.lastStatusChangeTime = Date.now();
    }

    return this.currentStatus;
  }

  /**
   * 判断是否需要触发重试
   * 当状态为DOWN且还有重试机会时返回true
   */
  shouldRetry(): boolean {
    return this.currentStatus === DicomNodeStatus.DOWN &&
           this.consecutiveFailures <= this.node.retryStrategy.maxAttempts;
  }

  /**
   * 判断节点是否在线
   */
  isUp(): boolean {
    return this.currentStatus === DicomNodeStatus.UP;
  }

  /**
   * 判断节点是否离线
   */
  isDown(): boolean {
    return this.currentStatus === DicomNodeStatus.DOWN;
  }

  /**
   * 判断节点是否降级
   */
  isDegraded(): boolean {
    return this.currentStatus === DicomNodeStatus.DEGRADED;
  }

  /**
   * 重置失败计数
   * 通常在重试成功后调用
   */
  reset(): void {
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
  }

  /**
   * 重置状态到UNKNOWN
   */
  resetToUnknown(): void {
    this.currentStatus = DicomNodeStatus.UNKNOWN;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.lastStatusChangeTime = Date.now();
  }

  /**
   * 获取最近N秒的探测历史
   * @param seconds 时间范围（秒）
   */
  getHistory(seconds: number): ProbeResult[] {
    const cutoff = Date.now() - seconds * 1000;
    return this.history.filter(r => r.timestamp >= cutoff);
  }

  /**
   * 获取所有探测历史
   */
  getAllHistory(): ProbeResult[] {
    return [...this.history];
  }

  /**
   * 获取探测成功率（最近N秒）
   * @param seconds 时间范围（秒），默认300秒（5分钟）
   */
  getSuccessRate(seconds: number = 300): number {
    const recent = this.getHistory(seconds);
    if (recent.length === 0) return 1.0; // 无历史数据假设为正常
    const successCount = recent.filter(r => r.success).length;
    return successCount / recent.length;
  }

  /**
   * 获取平均延时（最近N秒）
   * @param seconds 时间范围（秒），默认300秒（5分钟）
   */
  getAverageLatency(seconds: number = 300): number {
    const recent = this.getHistory(seconds).filter(r => r.success);
    if (recent.length === 0) return 0;
    const sum = recent.reduce((acc, r) => acc + r.latencyMs, 0);
    return sum / recent.length;
  }

  /**
   * 添加到历史记录（环形缓冲区）
   */
  private addToHistory(result: ProbeResult): void {
    if (this.history.length >= 100) {
      // 环形缓冲区：移除最老的记录
      this.history.shift();
    }
    this.history.push(result);
  }

  /**
   * 获取节点摘要信息
   */
  getSummary(): {
    nodeId: string;
    status: DicomNodeStatus;
    consecutiveFailures: number;
    consecutiveSuccesses: number;
    lastProbeTime: number;
    uptimeSeconds: number;
    successRate: number;
    averageLatency: number;
  } {
    return {
      nodeId: this.node.id,
      status: this.currentStatus,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      lastProbeTime: this.lastProbeTime,
      uptimeSeconds: Math.floor(this.getStatusDuration() / 1000),
      successRate: this.getSuccessRate(),
      averageLatency: this.getAverageLatency()
    };
  }
}