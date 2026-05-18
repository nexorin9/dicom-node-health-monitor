/**
 * DICOM 节点状态枚举
 */
export enum DicomNodeStatus {
  UP = 'UP',           // 节点在线，正常响应
  DOWN = 'DOWN',       // 节点离线，无响应
  DEGRADED = 'DEGRADED', // 节点降级，部分功能异常
  UNKNOWN = 'UNKNOWN'  // 状态未知，未知节点
}

/**
 * 重试策略配置
 */
export interface RetryStrategy {
  maxAttempts: number;      // 最大重试次数，默认3次
  backoffMs: number[];      // 指数退避时间数组 [5000, 10000, 20000]
  enabled: boolean;         // 是否启用重试
}

/**
 * DICOM 节点配置
 */
export interface DicomNode {
  id: string;               // 节点唯一标识
  name: string;              // 节点显示名称（如：CT_A）
  hostname: string;         // 主机名或IP地址
  port: number;              // DICOM 端口号，默认104
  aeTitle: string;          // DICOM AE Title
  probeIntervalMs: number;   // 探测间隔（毫秒），默认30000
  retryStrategy: RetryStrategy; // 重试策略
  group?: string;           // 节点分组（如：影像科/PACS组）
  dependencies?: string[];   // 依赖的其他节点ID
  simulateMode?: 'NORMAL' | 'FLUCTUATING' | 'DOWN'; // 模拟模式，用于测试
  enabled: boolean;         // 是否启用探测
}

/**
 * 探测结果
 */
export interface ProbeResult {
  nodeId: string;           // 节点ID
  timestamp: number;        // 探测时间戳
  success: boolean;         // 是否成功
  latencyMs: number;        // 响应延时（毫秒）
  errorMessage?: string;    // 错误信息（如果失败）
  simulated?: boolean;      // 是否为模拟数据
}

/**
 * 探测配置
 */
export interface ProbeConfig {
  timeout: number;          // 探测超时时间（毫秒），默认5000
  retries: number;          // 重试次数，默认3
  backoffMs: number;        // 基础退避时间（毫秒），默认5000
  downThreshold: number;     // 判断为DOWN的连续失败次数，默认3
  upThreshold: number;       // 判断为UP的连续成功次数，默认3
}

/**
 * 告警级别
 */
export enum AlertLevel {
  INFO = 'INFO',           // 信息
  WARNING = 'WARNING',     // 警告
  CRITICAL = 'CRITICAL'    // 严重
}

/**
 * 告警配置
 */
export interface AlertConfig {
  downDurationThresholdMs: number;  // DOWN状态持续多少毫秒触发告警
  suppressionWindowMs: number;       // 告警抑制窗口（毫秒），默认30000
  escalationRules?: EscalationRule[];
}

/**
 * 告警升级规则
 */
export interface EscalationRule {
  alertLevel: AlertLevel;         // 告警级别
  timeoutMinutes: number;           // 超时分钟数
  escalateTo: string;              // 升级目标（如：护士长）
  messageTemplate?: string;         // 升级消息模板
}

/**
 * 告警信息
 */
export interface Alert {
  id: string;               // 告警唯一标识
  nodeId: string;           // 节点ID
  nodeName: string;         // 节点名称
  level: AlertLevel;        // 告警级别
  message: string;          // 告警消息
  timestamp: number;       // 告警发生时间
  acknowledged: boolean;   // 是否已确认
  acknowledgedBy?: string; // 确认人
  acknowledgedAt?: number; // 确认时间
  escalated: boolean;      // 是否已升级
  escalatedAt?: number;   // 升级时间
}

/**
 * Webhook 配置
 */
export interface WebhookConfig {
  enabled: boolean;
  url: string;
  retryAttempts: number;    // 重试次数，默认3
  retryDelayMs: number;     // 重试延迟（毫秒），默认1000
}

/**
 * 完整 DICOM 配置
 */
export interface DicomConfig {
  nodes: DicomNode[];          // DICOM 节点列表
  probeConfig: ProbeConfig;    // 探测配置
  alertConfig: AlertConfig;    // 告警配置
  webhook?: WebhookConfig;      // Webhook 配置（可选）
  healthCheckPort?: number;    // HTTP 健康检查端口，默认8080
}