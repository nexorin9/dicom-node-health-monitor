/**
 * Rich CLI 彩色大屏输出
 * 实时显示所有节点健康状态、告警列表、探测统计
 */

import { DicomNode, DicomNodeStatus, Alert, AlertLevel } from '../types';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { HealthScorer, HealthScore } from '../services/HealthScorer';
import { AsciiTrendChart } from './AsciiTrendChart';
import { TopologyRenderer, TopologyData } from '../utils/TopologyRenderer';

/**
 * 探测统计信息
 */
export interface ProbeStats {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  degradedNodes: number;
  successRate: number;
  avgLatencyMs: number;
}

/**
 * 节点表格行数据
 */
interface NodeRow {
  id: string;
  name: string;
  aeTitle: string;
  status: DicomNodeStatus;
  consecutiveFailures: number;
  lastProbeTime: string;
  avgLatency: string;
  healthScore: number;
  healthGrade: string;
}

/**
 * 告警列表行数据
 */
interface AlertRow {
  time: string;
  nodeName: string;
  level: AlertLevel;
  message: string;
  escalated: boolean;
}

/**
 * Dashboard 配置
 */
export interface DashboardConfig {
  refreshIntervalMs: number;
  showOnlyActive: boolean;
  maxAlertsDisplayed: number;
}

/**
 * 排序方式
 */
export enum SortMode {
  NAME = 'name',
  STATUS = 'status',
  HEALTH_SCORE = 'health_score',
  LATENCY = 'latency'
}

/**
 * ANSI 颜色代码
 */
const Colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m'
};

/**
 * Rich CLI 彩色大屏类
 * 使用 ANSI 转义码实现彩色输出，实时显示节点健康状态
 * 支持分组筛选显示
 */
export class Dashboard {
  private config: DashboardConfig;
  private nodeRows: Map<string, NodeRow> = new Map();
  private alertRows: AlertRow[] = [];
  private stats: ProbeStats = {
    totalNodes: 0,
    onlineNodes: 0,
    offlineNodes: 0,
    degradedNodes: 0,
    successRate: 0,
    avgLatencyMs: 0
  };
  private intervalId: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;
  private lastRenderTime: Date = new Date();
  private selectedGroup: string | null = null; // null 表示显示所有分组
  private availableGroups: string[] = [];
  private selectedGroupIndex: number = 0;
  private healthScorer: HealthScorer = new HealthScorer();
  private healthScores: Map<string, HealthScore> = new Map();
  private sortMode: SortMode = SortMode.NAME;
  private sortAscending: boolean = true;
  private trendChart: AsciiTrendChart = new AsciiTrendChart({ width: 50, height: 8 });
  private topologyRenderer: TopologyRenderer = new TopologyRenderer();
  private currentViewMode: 'dashboard' | 'topology' = 'dashboard';

  constructor(config: Partial<DashboardConfig> = {}) {
    this.config = {
      refreshIntervalMs: config.refreshIntervalMs || 10000,
      showOnlyActive: config.showOnlyActive !== undefined ? config.showOnlyActive : true,
      maxAlertsDisplayed: config.maxAlertsDisplayed || 10
    };
  }

  /**
   * 格式化时间戳为 HH:mm:ss
   */
  private formatTime(timestamp: number): string {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('zh-CN', { hour12: false });
  }

  /**
   * 获取状态对应的颜色
   */
  private getStatusColor(status: DicomNodeStatus): string {
    switch (status) {
      case DicomNodeStatus.UP:
        return Colors.green;
      case DicomNodeStatus.DOWN:
        return Colors.red;
      case DicomNodeStatus.DEGRADED:
        return Colors.yellow;
      case DicomNodeStatus.UNKNOWN:
      default:
        return Colors.gray;
    }
  }

  /**
   * 获取告警级别的颜色
   */
  private getAlertLevelColor(level: AlertLevel): string {
    switch (level) {
      case AlertLevel.CRITICAL:
        return Colors.red + Colors.bright;
      case AlertLevel.WARNING:
        return Colors.yellow;
      case AlertLevel.INFO:
      default:
        return Colors.cyan;
    }
  }

  /**
   * 将状态转换为中文显示
   */
  private getStatusText(status: DicomNodeStatus): string {
    switch (status) {
      case DicomNodeStatus.UP:
        return '在线';
      case DicomNodeStatus.DOWN:
        return '离线';
      case DicomNodeStatus.DEGRADED:
        return '降级';
      case DicomNodeStatus.UNKNOWN:
      default:
        return '未知';
    }
  }

  /**
   * 设置分组筛选
   * @param group 分组名称，null 表示显示所有分组
   */
  public setGroupFilter(group: string | null): void {
    this.selectedGroup = group;
  }

  /**
   * 获取当前分组筛选
   */
  public getGroupFilter(): string | null {
    return this.selectedGroup;
  }

  /**
   * 获取所有可用分组列表
   */
  public getAvailableGroups(): string[] {
    return this.availableGroups;
  }

  /**
   * 切换到下一个分组
   */
  public cycleToNextGroup(): void {
    if (this.availableGroups.length === 0) return;
    this.selectedGroupIndex = (this.selectedGroupIndex + 1) % (this.availableGroups.length + 1);
    // +1 是因为还有一个"全部"选项
    if (this.selectedGroupIndex === 0) {
      this.selectedGroup = null;
    } else {
      this.selectedGroup = this.availableGroups[this.selectedGroupIndex - 1];
    }
  }

  /**
   * 切换到上一个分组
   */
  public cycleToPrevGroup(): void {
    if (this.availableGroups.length === 0) return;
    this.selectedGroupIndex = (this.selectedGroupIndex - 1 + this.availableGroups.length + 1) % (this.availableGroups.length + 1);
    if (this.selectedGroupIndex === 0) {
      this.selectedGroup = null;
    } else {
      this.selectedGroup = this.availableGroups[this.selectedGroupIndex - 1];
    }
  }

  /**
   * 设置排序方式
   */
  public setSortMode(mode: SortMode): void {
    if (this.sortMode === mode) {
      // 如果点击同一排序方式，切换升序/降序
      this.sortAscending = !this.sortAscending;
    } else {
      this.sortMode = mode;
      this.sortAscending = true;
    }
  }

  /**
   * 获取当前排序方式
   */
  public getSortMode(): SortMode {
    return this.sortMode;
  }

  /**
   * 获取排序方向
   */
  public isSortAscending(): boolean {
    return this.sortAscending;
  }

  /**
   * 切换到下一个排序方式
   */
  public cycleToNextSortMode(): void {
    const modes = Object.values(SortMode);
    const currentIndex = modes.indexOf(this.sortMode);
    const nextIndex = (currentIndex + 1) % modes.length;
    this.sortMode = modes[nextIndex];
    this.sortAscending = true;
  }

  /**
   * 更新节点数据
   */
  private updateNodeRows(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>
  ): void {
    this.nodeRows.clear();
    const groupsSet = new Set<string>();

    // 提取所有分组
    for (const node of nodes) {
      if (node.group) {
        groupsSet.add(node.group);
      }
    }
    this.availableGroups = Array.from(groupsSet).sort();

    // 过滤节点（如果设置了分组筛选）
    const filteredNodes = this.selectedGroup
      ? nodes.filter(n => n.group === this.selectedGroup)
      : nodes;

    for (const node of filteredNodes) {
      const stateMachine = stateMachines.get(node.id);
      const status = stateMachine ? stateMachine.getCurrentStatus() : DicomNodeStatus.UNKNOWN;
      const history = stateMachine ? stateMachine.getHistory(60) : [];

      // 计算平均延时
      let avgLatency = 'N/A';
      if (history.length > 0) {
        const latencies = history
          .filter((h: { latencyMs?: number }) => h.latencyMs !== undefined)
          .map((h: { latencyMs: number }) => h.latencyMs);
        if (latencies.length > 0) {
          const avg = latencies.reduce((a: number, b: number) => a + b, 0) / latencies.length;
          avgLatency = `${Math.round(avg)}ms`;
        }
      }

      // 获取最后探测时间
      const lastProbe = history.length > 0 ? history[history.length - 1].timestamp : null;

      // 计算健康评分
      const healthScore = stateMachine
        ? this.healthScorer.calculateScore(stateMachine)
        : { score: 0, nodeId: node.id, nodeName: node.name, factors: { uptimeScore: 0, successRateScore: 0, latencyScore: 0 }, successRate: 0, avgLatencyMs: 0, uptimeHours: 0 };
      this.healthScores.set(node.id, healthScore);

      this.nodeRows.set(node.id, {
        id: node.id,
        name: node.name,
        aeTitle: node.aeTitle,
        status,
        consecutiveFailures: stateMachine ? stateMachine.getConsecutiveFailures() : 0,
        lastProbeTime: lastProbe ? this.formatTime(lastProbe) : 'N/A',
        avgLatency,
        healthScore: healthScore.score,
        healthGrade: this.healthScorer.getScoreGrade(healthScore.score)
      });
    }
  }

  /**
   * 更新告警数据
   */
  private updateAlertRows(alerts: Alert[]): void {
    this.alertRows = alerts
      .filter((a: Alert) => !a.acknowledged || !this.config.showOnlyActive)
      .slice(0, this.config.maxAlertsDisplayed)
      .map((alert: Alert) => ({
        time: this.formatTime(alert.timestamp),
        nodeName: alert.nodeName || alert.nodeId,
        level: alert.level,
        message: alert.message,
        escalated: alert.escalated
      }));
  }

  /**
   * 计算探测统计
   */
  private calculateStats(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>
  ): void {
    this.stats.totalNodes = nodes.length;
    this.stats.onlineNodes = 0;
    this.stats.offlineNodes = 0;
    this.stats.degradedNodes = 0;

    let totalSuccess = 0;
    let totalProbes = 0;
    let totalLatency = 0;
    let latencyCount = 0;

    for (const node of nodes) {
      const stateMachine = stateMachines.get(node.id);
      if (!stateMachine) continue;

      const status = stateMachine.getCurrentStatus();
      if (status === DicomNodeStatus.UP) this.stats.onlineNodes++;
      else if (status === DicomNodeStatus.DOWN) this.stats.offlineNodes++;
      else if (status === DicomNodeStatus.DEGRADED) this.stats.degradedNodes++;

      // 从历史计算成功率
      const history = stateMachine.getHistory(300); // 最近5分钟
      const successes = history.filter((h: { success: boolean }) => h.success).length;
      totalSuccess += successes;
      totalProbes += history.length;

      // 计算延时
      history.forEach((h: { latencyMs?: number }) => {
        if (h.latencyMs !== undefined) {
          totalLatency += h.latencyMs;
          latencyCount++;
        }
      });
    }

    this.stats.successRate = totalProbes > 0 ? (totalSuccess / totalProbes) * 100 : 0;
    this.stats.avgLatencyMs = latencyCount > 0 ? Math.round(totalLatency / latencyCount) : 0;

    // 更新趋势图数据
    const nodeIds = nodes.map(n => n.id);
    this.trendChart.setNodes(nodeIds);

    for (const node of nodes) {
      const stateMachine = stateMachines.get(node.id);
      if (!stateMachine) continue;

      const history = stateMachine.getAllHistory();
      const latencies = history
        .filter(h => h.success && h.latencyMs !== undefined)
        .slice(-30)
        .map(h => h.latencyMs);

      if (latencies.length > 0) {
        this.trendChart.updateData(node.id, latencies);
      }
    }
  }

  /**
   * 更新趋势图数据
   */
  private updateTrendChartData(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>
  ): void {
    const nodeIds = nodes.map(n => n.id);
    this.trendChart.setNodes(nodeIds);

    for (const node of nodes) {
      const stateMachine = stateMachines.get(node.id);
      if (!stateMachine) continue;

      const history = stateMachine.getAllHistory();
      const latencies = history
        .filter(h => h.success && h.latencyMs !== undefined)
        .slice(-30)
        .map(h => h.latencyMs);

      if (latencies.length > 0) {
        this.trendChart.updateData(node.id, latencies);
      }
    }
  }

  /**
   * 渲染延时趋势图
   */
  private renderTrendChart(): string {
    const lines = this.trendChart.render().split('\n');
    return lines.map(line => '  ' + line).join('\n');
  }

  /**
   * 渲染节点状态表格
   */
  private renderNodeTable(): string {
    const rows = Array.from(this.nodeRows.values());
    if (rows.length === 0) {
      return '  无节点数据';
    }

    // 根据排序模式排序
    const sortedRows = this.sortRows(rows);

    const lines: string[] = [];

    // 表头
    const sortIndicator = (mode: SortMode) => {
      if (this.sortMode !== mode) return '  ';
      return this.sortAscending ? ' ▲' : ' ▼';
    };

    const header = [
      '  节点名称',
      'AE Title',
      '状态',
      '健康度',
      '等级',
      '连续失败',
      '延时'
    ].join(' | ');

    const separator = '-'.repeat(header.length);

    lines.push(header);
    lines.push(separator);

    // 数据行
    for (const row of sortedRows) {
      const statusColor = this.getStatusColor(row.status);
      const statusText = this.getStatusText(row.status);
      const scoreColor = this.healthScorer.getScoreColor(row.healthScore);

      const line = [
        `  ${row.name.padEnd(10)}`,
        row.aeTitle.padEnd(12),
        `${statusColor}${statusText}${Colors.reset}`.padEnd(6),
        `${scoreColor}${row.healthScore}${Colors.reset}`.padStart(6),
        row.healthGrade.padEnd(4),
        `${row.consecutiveFailures}`.padStart(6),
        row.avgLatency.padStart(8)
      ].join(' | ');

      lines.push(line);
    }

    return lines.join('\n');
  }

  /**
   * 根据排序模式排序节点行
   */
  private sortRows(rows: NodeRow[]): NodeRow[] {
    const sorted = [...rows];

    switch (this.sortMode) {
      case SortMode.NAME:
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case SortMode.STATUS:
        // 按状态优先级排序：DOWN > DEGRADED > UNKNOWN > UP
        const statusPriority: Record<DicomNodeStatus, number> = {
          [DicomNodeStatus.DOWN]: 0,
          [DicomNodeStatus.DEGRADED]: 1,
          [DicomNodeStatus.UNKNOWN]: 2,
          [DicomNodeStatus.UP]: 3
        };
        sorted.sort((a, b) => statusPriority[a.status] - statusPriority[b.status]);
        break;
      case SortMode.HEALTH_SCORE:
        sorted.sort((a, b) => a.healthScore - b.healthScore);
        break;
      case SortMode.LATENCY:
        sorted.sort((a, b) => {
          const aLat = a.avgLatency === 'N/A' ? Infinity : parseInt(a.avgLatency);
          const bLat = b.avgLatency === 'N/A' ? Infinity : parseInt(b.avgLatency);
          return aLat - bLat;
        });
        break;
    }

    return this.sortAscending ? sorted : sorted.reverse();
  }

  /**
   * 渲染告警列表
   */
  private renderAlertList(): string {
    if (this.alertRows.length === 0) {
      return '  暂无活跃告警';
    }

    const lines: string[] = [];
    for (const row of this.alertRows) {
      const time = row.time.padStart(8);
      const node = row.nodeName.substring(0, 10).padEnd(10);
      const levelColor = this.getAlertLevelColor(row.level);
      const levelStr = `${levelColor}${row.level}${Colors.reset}`.padEnd(8);
      const escalationMark = row.escalated ? Colors.red + '*' + Colors.reset : ' ';
      const msg = row.message.substring(0, 40);
      lines.push(`  ${time} | ${node} | ${levelStr} | ${escalationMark} | ${msg}`);
    }

    return lines.join('\n');
  }

  /**
   * 渲染统计栏
   */
  private renderStatsBar(): string {
    const statusParts: string[] = [];

    // 分组筛选状态
    if (this.selectedGroup) {
      statusParts.push(`${Colors.cyan}分组: ${Colors.yellow}${this.selectedGroup}${Colors.reset}`);
    } else {
      statusParts.push(`${Colors.cyan}分组: ${Colors.white}全部${Colors.reset}`);
    }

    // 排序模式
    const sortModeNames: Record<SortMode, string> = {
      [SortMode.NAME]: '名称',
      [SortMode.STATUS]: '状态',
      [SortMode.HEALTH_SCORE]: '健康度',
      [SortMode.LATENCY]: '延时'
    };
    const sortArrow = this.sortAscending ? '▲' : '▼';
    statusParts.push(`${Colors.cyan}排序: ${Colors.white}${sortModeNames[this.sortMode]}${sortArrow}${Colors.reset}`);

    // 总节点
    statusParts.push(`${Colors.cyan}总节点: ${Colors.white}${this.stats.totalNodes}${Colors.reset}`);

    // 在线节点（绿色）
    statusParts.push(`${Colors.green}在线: ${this.stats.onlineNodes}${Colors.reset}`);

    // 离线节点（红色）
    statusParts.push(`${Colors.red}离线: ${this.stats.offlineNodes}${Colors.reset}`);

    // 降级节点（黄色）
    statusParts.push(`${Colors.yellow}降级: ${this.stats.degradedNodes}${Colors.reset}`);

    // 成功率
    const successColor = this.stats.successRate >= 90 ? Colors.green :
                         this.stats.successRate >= 70 ? Colors.yellow : Colors.red;
    statusParts.push(`${successColor}成功率: ${this.stats.successRate.toFixed(1)}%${Colors.reset}`);

    // 平均延时
    const latencyColor = this.stats.avgLatencyMs <= 100 ? Colors.green :
                         this.stats.avgLatencyMs <= 300 ? Colors.yellow : Colors.red;
    statusParts.push(`${latencyColor}平均延时: ${this.stats.avgLatencyMs}ms${Colors.reset}`);

    return statusParts.join(' | ');
  }

  /**
   * 切换视图模式
   */
  public toggleViewMode(): void {
    this.currentViewMode = this.currentViewMode === 'dashboard' ? 'topology' : 'dashboard';
  }

  /**
   * 获取当前视图模式
   */
  public getViewMode(): 'dashboard' | 'topology' {
    return this.currentViewMode;
  }

  /**
   * 渲染拓扑视图
   */
  private renderTopologyView(nodes: DicomNode[]): string {
    const topologyData = this.topologyRenderer.buildTopologyData(nodes);
    const asciiTopology = this.topologyRenderer.renderAscii(topologyData.nodes, topologyData.edges);

    const lines: string[] = [];
    const border = Colors.cyan + '='.repeat(80) + Colors.reset;
    const title = Colors.bright + Colors.white + '  PACS 设备拓扑关系图' + Colors.reset;

    lines.push('\n');
    lines.push(border + '\n');
    lines.push(title + '\n');
    lines.push(border + '\n');
    lines.push('\n');
    lines.push(asciiTopology);
    lines.push('\n');
    lines.push(border + '\n');
    lines.push('  ' + Colors.dim + '按 Ctrl+C 退出 | V: 切换视图 | G: 切换分组 | S: 切换排序' + Colors.reset + '\n');

    return lines.join('\n');
  }

  /**
   * 清屏并渲染整个仪表盘
   */
  public render(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>,
    alerts: Alert[]
  ): void {
    // 更新数据
    this.updateNodeRows(nodes, stateMachines);
    this.updateAlertRows(alerts);
    this.calculateStats(nodes, stateMachines);

    this.lastRenderTime = new Date();

    // 清屏
    process.stdout.write('\x1b[2J\x1b[H');

    // 根据视图模式渲染
    if (this.currentViewMode === 'topology') {
      const output = this.renderTopologyView(nodes);
      process.stdout.write(output);
      return;
    }

    // 绘制仪表盘
    const border = Colors.cyan + '='.repeat(80) + Colors.reset;
    const title = Colors.bright + Colors.white + '  DICOM 节点健康监控大屏' + Colors.reset;
    const timeStr = `  ${Colors.gray}刷新时间: ${this.lastRenderTime.toLocaleTimeString('zh-CN', { hour12: false })}${Colors.reset}`;

    let output = '\n';
    output += border + '\n';
    output += title + '\n';
    output += timeStr + '\n';
    output += border + '\n';

    // 统计栏
    output += '\n' + Colors.bright + '【统计概览】' + Colors.reset + '\n';
    output += this.renderStatsBar() + '\n';

    // 节点状态表
    output += '\n' + Colors.bright + '【节点状态】' + Colors.reset + '\n';
    output += this.renderNodeTable() + '\n';

    // 告警列表
    output += '\n' + Colors.bright + '【活跃告警】' + Colors.reset + '\n';
    output += this.renderAlertList() + '\n';

    // 延时趋势图
    output += '\n' + Colors.bright + '【延时趋势】' + Colors.reset + '\n';
    output += this.renderTrendChart() + '\n';

    output += '\n' + border + '\n';
    output += '  ' + Colors.dim + '按 Ctrl+C 退出 | V: 切换视图 | T: 切换趋势节点 | G: 切换分组 | S: 切换排序' + Colors.reset + '\n';

    process.stdout.write(output);
  }

  /**
   * 启动自动刷新
   */
  public startAutoRefresh(
    getData: () => { nodes: DicomNode[]; stateMachines: Map<string, NodeStateMachine>; alerts: Alert[] }
  ): void {
    if (this.isRunning) return;

    this.isRunning = true;

    // 立即渲染一次
    const data = getData();
    this.render(data.nodes, data.stateMachines, data.alerts);

    // 设置定时刷新
    this.intervalId = setInterval(() => {
      const data = getData();
      this.render(data.nodes, data.stateMachines, data.alerts);
    }, this.config.refreshIntervalMs);
  }

  /**
   * 停止自动刷新
   */
  public stopAutoRefresh(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
  }

  /**
   * 获取是否正在运行
   */
  public isAutoRefreshRunning(): boolean {
    return this.isRunning;
  }

  /**
   * 获取当前统计
   */
  public getStats(): ProbeStats {
    return { ...this.stats };
  }

  /**
   * 渲染单次（不自动刷新）
   */
  public renderOnce(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>,
    alerts: Alert[]
  ): void {
    this.render(nodes, stateMachines, alerts);
  }
}