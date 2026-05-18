/**
 * 告警规则引擎
 * 监听节点状态变化，触发和管理告警
 * 支持分组级告警阈值
 */

import { Alert, AlertLevel, AlertConfig, DicomNodeStatus } from '../types';
import { WebhookPusher } from './WebhookPusher';
import { logAlert, logInfo, logWarn, logError } from '../utils/logger';

/**
 * 分组级告警规则
 */
export interface GroupAlertRule {
  groupName: string;              // 分组名称
  threshold: number;             // 触发阈值（0-1之间的比例，如0.5表示50%）
  level: AlertLevel;             // 触发的告警级别
  enabled: boolean;              // 是否启用
}

/**
 * 分组状态统计
 */
interface GroupStats {
  groupName: string;
  totalNodes: number;
  downNodes: number;
  degradedNodes: number;
  downRatio: number;
}

/**
 * 告警事件监听器
 */
export type AlertEventListener = (alert: Alert) => void;

/**
 * 状态变化事件监听器
 */
export type StatusChangeListener = (nodeId: string, oldStatus: DicomNodeStatus, newStatus: DicomNodeStatus, alert?: Alert) => void;

/**
 * 告警规则引擎类
 * 负责监听节点状态变化、触发告警、管理告警历史和确认
 */
export class AlertEngine {
  private alerts: Alert[] = [];
  private listeners: AlertEventListener[] = [];
  private statusListeners: StatusChangeListener[] = [];
  private config: AlertConfig;
  private alertIdCounter: number = 0;
  private lastAlertTime: Map<string, number> = new Map(); // 用于告警抑制
  private groupAlertRules: GroupAlertRule[] = []; // 分组级告警规则
  private escalationCheckInterval: NodeJS.Timeout | null = null;
  private webhookPusher: WebhookPusher;
  private webhookUrl: string | null = null; // Webhook URL（可选）

  constructor(config: AlertConfig) {
    this.config = config;
    this.webhookPusher = new WebhookPusher(3, 1000);
  }

  /**
   * 配置 Webhook URL
   */
  public setWebhookUrl(url: string): void {
    this.webhookUrl = url;
  }

  /**
   * 获取 Webhook URL
   */
  public getWebhookUrl(): string | null {
    return this.webhookUrl;
  }

  /**
   * 添加分组级告警规则
   */
  public addGroupAlertRule(rule: GroupAlertRule): void {
    this.groupAlertRules.push(rule);
  }

  /**
   * 移除分组级告警规则
   */
  public removeGroupAlertRule(groupName: string): void {
    this.groupAlertRules = this.groupAlertRules.filter(r => r.groupName !== groupName);
  }

  /**
   * 获取分组级告警规则
   */
  public getGroupAlertRules(): GroupAlertRule[] {
    return [...this.groupAlertRules];
  }

  /**
   * 计算分组状态统计
   */
  public calculateGroupStats(
    nodes: { id: string; group?: string }[],
    stateMachines: Map<string, { getCurrentStatus(): DicomNodeStatus }>
  ): GroupStats[] {
    const groupMap = new Map<string, { total: number; down: number; degraded: number }>();

    // 按分组聚合
    for (const node of nodes) {
      const groupName = node.group || '未分组';
      if (!groupMap.has(groupName)) {
        groupMap.set(groupName, { total: 0, down: 0, degraded: 0 });
      }
      const stats = groupMap.get(groupName)!;
      stats.total++;
      const stateMachine = stateMachines.get(node.id);
      const status = stateMachine?.getCurrentStatus();
      if (status === DicomNodeStatus.DOWN) stats.down++;
      else if (status === DicomNodeStatus.DEGRADED) stats.degraded++;
    }

    // 转换为数组并计算比率
    const result: GroupStats[] = [];
    groupMap.forEach((stats, groupName) => {
      result.push({
        groupName,
        totalNodes: stats.total,
        downNodes: stats.down,
        degradedNodes: stats.degraded,
        downRatio: stats.total > 0 ? stats.down / stats.total : 0
      });
    });

    return result;
  }

  /**
   * 检查分组级告警
   * 当分组内超过阈值的节点DOWN时触发告警
   */
  public checkGroupAlerts(
    nodes: { id: string; group?: string; name: string }[],
    stateMachines: Map<string, { getCurrentStatus(): DicomNodeStatus }>
  ): Alert | undefined {
    const groupStats = this.calculateGroupStats(nodes, stateMachines);
    let triggeredAlert: Alert | undefined;

    for (const stats of groupStats) {
      const rule = this.groupAlertRules.find(r => r.groupName === stats.groupName && r.enabled);
      if (!rule) continue;

      if (stats.downRatio >= rule.threshold) {
        // 检查是否应该抑制（避免重复告警）
        const suppressionKey = `group:${stats.groupName}`;
        if (this.shouldSuppressByKey(suppressionKey, rule.level)) {
          continue;
        }

        const message = `[${rule.level}] ${stats.groupName} 分组内有 ${stats.downNodes}/${stats.totalNodes} 个节点离线（${(stats.downRatio * 100).toFixed(0)}%）`;
        triggeredAlert = this.triggerGroupAlert(stats.groupName, rule.level, message, suppressionKey);
        break; // 一次只触发一个分组告警
      }
    }

    return triggeredAlert;
  }

  /**
   * 触发分组告警（带特殊抑制key）
   */
  private triggerGroupAlert(nodeId: string, level: AlertLevel, message: string, suppressionKey: string): Alert {
    const alert: Alert = {
      id: this.generateAlertId(),
      nodeId,
      nodeName: nodeId, // 分组告警用分组名作为nodeName
      level,
      message,
      timestamp: Date.now(),
      acknowledged: false,
      escalated: false
    };

    this.alerts.push(alert);
    this.lastAlertTime.set(suppressionKey, Date.now());

    // 通知所有监听器
    this.notifyListeners(alert);

    return alert;
  }

  /**
   * 按key检查是否应该抑制（用于分组告警）
   */
  private shouldSuppressByKey(key: string, level: AlertLevel): boolean {
    const lastTime = this.lastAlertTime.get(key);
    if (!lastTime) {
      return false;
    }

    const suppressionWindow = this.config.suppressionWindowMs || 30000;
    const effectiveWindow = level === AlertLevel.CRITICAL
      ? suppressionWindow / 2
      : suppressionWindow;

    return (Date.now() - lastTime) < effectiveWindow;
  }

  /**
   * 生成唯一告警ID
   */
  private generateAlertId(): string {
    return `ALT-${Date.now()}-${++this.alertIdCounter}`;
  }

  /**
   * 注册告警事件监听器
   */
  public onAlert(listener: AlertEventListener): void {
    this.listeners.push(listener);
  }

  /**
   * 注册状态变化监听器
   */
  public onStatusChange(listener: StatusChangeListener): void {
    this.statusListeners.push(listener);
  }

  /**
   * 触发告警
   */
  public triggerAlert(nodeId: string, nodeName: string, level: AlertLevel, message: string): Alert {
    // 检查告警抑制
    if (this.shouldSuppress(nodeId, level)) {
      const suppressedAlert: Alert = {
        id: this.generateAlertId(),
        nodeId,
        nodeName,
        level,
        message: `${message} [已抑制]`,
        timestamp: Date.now(),
        acknowledged: false,
        escalated: false
      };
      return suppressedAlert;
    }

    const alert: Alert = {
      id: this.generateAlertId(),
      nodeId,
      nodeName,
      level,
      message,
      timestamp: Date.now(),
      acknowledged: false,
      escalated: false
    };

    this.alerts.push(alert);
    this.lastAlertTime.set(nodeId, Date.now());

    // 记录告警日志
    logAlert(nodeId, nodeName, level, message, false, false);

    // 通知所有监听器
    this.notifyListeners(alert);

    // 如果配置了 Webhook，发送告警通知
    if (this.webhookUrl && level === AlertLevel.CRITICAL) {
      this.pushWebhook(alert).catch(err => {
        logError('[WEBHOOK] 推送失败', err);
      });
    }

    return alert;
  }

  /**
   * 检查是否应该抑制告警
   * 在抑制窗口内，同一节点的同名告警不重复触发
   */
  public shouldSuppress(nodeId: string, level: AlertLevel): boolean {
    const lastTime = this.lastAlertTime.get(nodeId);
    if (!lastTime) {
      return false;
    }

    const suppressionWindow = this.config.suppressionWindowMs || 30000;
    const now = Date.now();

    // 不同级别有不同的抑制策略
    // CRITICAL 告警抑制窗口减半
    const effectiveWindow = level === AlertLevel.CRITICAL
      ? suppressionWindow / 2
      : suppressionWindow;

    return (now - lastTime) < effectiveWindow;
  }

  /**
   * 处理节点状态变化
   */
  public onNodeStatusChange(
    nodeId: string,
    nodeName: string,
    oldStatus: DicomNodeStatus,
    newStatus: DicomNodeStatus,
    downDurationMs?: number
  ): Alert | undefined {
    // 通知状态变化监听器
    let alert: Alert | undefined;

    if (newStatus === DicomNodeStatus.DOWN) {
      // 节点 DOWN，触发告警
      const threshold = this.config.downDurationThresholdMs || 15000;
      const duration = downDurationMs || 0;

      let level = AlertLevel.WARNING;
      let message = `${nodeName} (${nodeId}) 节点离线`;

      if (duration >= threshold) {
        level = AlertLevel.CRITICAL;
        message = `[严重] ${nodeName} (${nodeId}) 节点离线超过 ${Math.floor(duration / 1000)} 秒`;
      } else if (duration >= threshold / 2) {
        level = AlertLevel.WARNING;
        message = `[警告] ${nodeName} (${nodeId}) 节点离线 ${Math.floor(duration / 1000)} 秒`;
      } else {
        level = AlertLevel.INFO;
        message = `${nodeName} (${nodeId}) 节点连接中断`;
      }

      alert = this.triggerAlert(nodeId, nodeName, level, message);
    } else if (newStatus === DicomNodeStatus.UP && oldStatus === DicomNodeStatus.DOWN) {
      // 节点从 DOWN 恢复
      alert = this.triggerAlert(nodeId, nodeName, AlertLevel.INFO, `${nodeName} (${nodeId}) 节点已恢复`);
    } else if (newStatus === DicomNodeStatus.DEGRADED) {
      // 节点降级
      alert = this.triggerAlert(nodeId, nodeName, AlertLevel.WARNING, `${nodeName} (${nodeId}) 节点降级运行`);
    }

    // 通知状态变化监听器
    this.statusListeners.forEach(listener => {
      listener(nodeId, oldStatus, newStatus, alert);
    });

    return alert;
  }

  /**
   * 确认告警
   */
  public acknowledgeAlert(alertId: string, acknowledgedBy?: string): boolean {
    const alert = this.alerts.find(a => a.id === alertId);
    if (!alert) {
      return false;
    }

    alert.acknowledged = true;
    alert.acknowledgedBy = acknowledgedBy;
    alert.acknowledgedAt = Date.now();
    return true;
  }

  /**
   * 根据节点ID确认所有告警
   */
  public acknowledgeAlertsByNodeId(nodeId: string, acknowledgedBy?: string): number {
    let count = 0;
    this.alerts.forEach(alert => {
      if (alert.nodeId === nodeId && !alert.acknowledged) {
        alert.acknowledged = true;
        alert.acknowledgedBy = acknowledgedBy;
        alert.acknowledgedAt = Date.now();
        count++;
      }
    });
    return count;
  }

  /**
   * 获取未确认的告警
   */
  public getActiveAlerts(): Alert[] {
    return this.alerts.filter(a => !a.acknowledged);
  }

  /**
   * 获取指定节点的有效告警
   */
  public getActiveAlertsByNodeId(nodeId: string): Alert[] {
    return this.alerts.filter(a => a.nodeId === nodeId && !a.acknowledged);
  }

  /**
   * 获取告警历史
   * @param minutes 最近N分钟的告警，默认60分钟
   */
  public getAlertHistory(minutes: number = 60): Alert[] {
    const cutoff = Date.now() - minutes * 60 * 1000;
    return this.alerts.filter(a => a.timestamp >= cutoff);
  }

  /**
   * 获取所有告警（不分时间）
   */
  public getAllAlerts(): Alert[] {
    return [...this.alerts];
  }

  /**
   * 获取指定节点的告警历史
   */
  public getAlertsByNodeId(nodeId: string): Alert[] {
    return this.alerts.filter(a => a.nodeId === nodeId);
  }

  /**
   * 升级告警
   */
  public escalateAlert(alertId: string, escalationMessage: string): boolean {
    const alert = this.alerts.find(a => a.id === alertId);
    if (!alert || alert.escalated) {
      return false;
    }

    alert.escalated = true;
    alert.escalatedAt = Date.now();
    alert.message = `${alert.message} | [升级] ${escalationMessage}`;
    return true;
  }

  /**
   * 清空已确认的旧告警（保留最近N条）
   */
  public cleanupOldAlerts(keepCount: number = 1000): void {
    if (this.alerts.length > keepCount) {
      // 按时间排序，保留最近的
      const sorted = [...this.alerts].sort((a, b) => b.timestamp - a.timestamp);
      this.alerts = sorted.slice(0, keepCount);
    }
  }

  /**
   * 清空指定时间之前的告警
   */
  public clearAlertsBefore(timestamp: number): number {
    const before = this.alerts.length;
    this.alerts = this.alerts.filter(a => a.timestamp >= timestamp);
    return before - this.alerts.length;
  }

  /**
   * 获取统计信息
   */
  public getStats(): {
    total: number;
    active: number;
    byLevel: Record<AlertLevel, number>;
    byNodeId: Record<string, number>;
  } {
    const active = this.getActiveAlerts();
    const byLevel: Record<AlertLevel, number> = {
      [AlertLevel.INFO]: 0,
      [AlertLevel.WARNING]: 0,
      [AlertLevel.CRITICAL]: 0
    };
    const byNodeId: Record<string, number> = {};

    this.alerts.forEach(alert => {
      byLevel[alert.level]++;
      byNodeId[alert.nodeId] = (byNodeId[alert.nodeId] || 0) + 1;
    });

    return {
      total: this.alerts.length,
      active: active.length,
      byLevel,
      byNodeId
    };
  }

  /**
   * 通知监听器
   */
  private notifyListeners(alert: Alert): void {
    this.listeners.forEach(listener => {
      try {
        listener(alert);
      } catch (error) {
        console.error('Alert listener error:', error);
      }
    });
  }

  /**
   * 推送告警到 Webhook
   */
  private async pushWebhook(alert: Alert): Promise<void> {
    if (!this.webhookUrl) return;

    const result = await this.webhookPusher.pushAlert(alert, this.webhookUrl);
    if (result.success) {
      logInfo(`[WEBHOOK] 告警推送成功: ${alert.nodeName} - ${alert.level}`);
    } else {
      logWarn(`[WEBHOOK] 告警推送失败: ${result.errorMessage}`);
    }
  }

  /**
   * 检查需要升级的告警
   * 根据配置的升级规则，检查未确认的告警是否超时并需要升级
   */
  public checkEscalations(): Alert[] {
    const escalatedAlerts: Alert[] = [];
    const rules = this.config.escalationRules || [];

    for (const alert of this.alerts) {
      // 只检查未确认且未升级的告警
      if (alert.acknowledged || alert.escalated) continue;

      // 查找匹配的升级规则
      const rule = rules.find(r => r.alertLevel === alert.level);
      if (!rule) continue;

      // 检查是否超时
      const elapsedMinutes = (Date.now() - alert.timestamp) / 60000;
      if (elapsedMinutes >= rule.timeoutMinutes) {
        // 执行升级
        const escalationMessage = rule.messageTemplate
          ? rule.messageTemplate.replace('{nodeName}', alert.nodeName)
          : `请注意，${alert.nodeName} 告警已超时未确认，已升级通知${rule.escalateTo}`;
        this.escalateAlert(alert.id, escalationMessage);
        escalatedAlerts.push(alert);
      }
    }

    return escalatedAlerts;
  }

  /**
   * 启动自动升级检查（定期检查未确认告警是否需要升级）
   * @param intervalMs 检查间隔（默认60秒）
   */
  public startEscalationChecker(intervalMs: number = 60000): void {
    if (this.escalationCheckInterval) {
      return; // 已经在运行
    }

    this.escalationCheckInterval = setInterval(() => {
      const escalated = this.checkEscalations();
      if (escalated.length > 0) {
        console.log(`[ESCALATION] ${escalated.length} 个告警已升级`);
      }
    }, intervalMs);

    // 确保不会阻止进程退出
    this.escalationCheckInterval.unref();
  }

  /**
   * 停止自动升级检查
   */
  public stopEscalationChecker(): void {
    if (this.escalationCheckInterval) {
      clearInterval(this.escalationCheckInterval);
      this.escalationCheckInterval = null;
    }
  }

  /**
   * 获取告警配置
   */
  public getConfig(): AlertConfig {
    return { ...this.config };
  }
}