/**
 * HTML 报告导出模块
 * 生成包含节点健康状态概览、告警历史图表、故障统计的 HTML 报告
 */

import { DicomNode, Alert, DicomNodeStatus, AlertLevel } from '../types';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { TopologyRenderer } from '../utils/TopologyRenderer';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 报告生成器配置
 */
export interface HtmlReporterConfig {
  outputDir: string;
  title?: string;
  includeCharts?: boolean;
}

/**
 * 报告统计数据
 */
interface ReportStats {
  totalNodes: number;
  upNodes: number;
  downNodes: number;
  degradedNodes: number;
  totalAlerts: number;
  criticalAlerts: number;
  avgSuccessRate: number;
  avgLatency: number;
  downtimeMinutes: number;
}

/**
 * 节点报告数据
 */
interface NodeReportData {
  id: string;
  name: string;
  aeTitle: string;
  status: DicomNodeStatus;
  statusText: string;
  uptimePercent: number;
  avgLatency: number;
  totalProbes: number;
  successRate: number;
  lastProbeTime: string;
}

/**
 * 告警报告数据
 */
interface AlertReportData {
  id: string;
  nodeName: string;
  level: AlertLevel;
  levelText: string;
  message: string;
  timestamp: string;
  acknowledged: boolean;
}

/**
 * HTML 报告生成器类
 */
export class HtmlReporter {
  private config: HtmlReporterConfig;

  constructor(config: Partial<HtmlReporterConfig> = {}) {
    this.config = {
      outputDir: config.outputDir || 'data/reports',
      title: config.title || 'DICOM 节点健康监控报告',
      includeCharts: config.includeCharts !== false
    };
  }

  /**
   * 生成 HTML 报告
   */
  async generateReport(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>,
    alerts: Alert[]
  ): Promise<string> {
    // 确保输出目录存在
    const outputDir = path.resolve(this.config.outputDir);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    // 生成文件名
    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `report_${timestamp}.html`;
    const outputPath = path.join(outputDir, filename);

    // 收集数据
    const stats = this.collectStats(nodes, stateMachines, alerts);
    const nodeData = this.collectNodeData(nodes, stateMachines);
    const alertData = this.collectAlertData(alerts);

    // 生成 HTML
    const html = this.buildHtml(stats, nodeData, alertData, nodes, now);

    // 写入文件
    fs.writeFileSync(outputPath, html, 'utf-8');

    console.log(`报告已生成: ${outputPath}`);
    return outputPath;
  }

  /**
   * 收集统计数据
   */
  private collectStats(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>,
    alerts: Alert[]
  ): ReportStats {
    let upNodes = 0, downNodes = 0, degradedNodes = 0;
    let totalSuccess = 0;
    let totalProbes = 0;
    let totalLatency = 0;
    let latencyCount = 0;
    let downtimeMinutes = 0;

    for (const node of nodes) {
      const sm = stateMachines.get(node.id);
      if (!sm) continue;

      const status = sm.getCurrentStatus();
      if (status === DicomNodeStatus.UP) upNodes++;
      else if (status === DicomNodeStatus.DOWN) downNodes++;
      else if (status === DicomNodeStatus.DEGRADED) degradedNodes++;

      const history = sm.getAllHistory();
      totalProbes += history.length;
      totalSuccess += history.filter(h => h.success).length;

      history.forEach(h => {
        if (h.latencyMs !== undefined) {
          totalLatency += h.latencyMs;
          latencyCount++;
        }
      });

      // 计算 downtime
      const downHistory = history.filter(h => !h.success);
      downtimeMinutes += Math.round(downHistory.length * 0.5); // 假设每次探测间隔 30 秒
    }

    const criticalAlerts = alerts.filter(a => a.level === AlertLevel.CRITICAL).length;

    return {
      totalNodes: nodes.length,
      upNodes,
      downNodes,
      degradedNodes,
      totalAlerts: alerts.length,
      criticalAlerts,
      avgSuccessRate: totalProbes > 0 ? (totalSuccess / totalProbes) * 100 : 100,
      avgLatency: latencyCount > 0 ? Math.round(totalLatency / latencyCount) : 0,
      downtimeMinutes
    };
  }

  /**
   * 收集节点数据
   */
  private collectNodeData(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>
  ): NodeReportData[] {
    return nodes.map(node => {
      const sm = stateMachines.get(node.id);
      const history = sm ? sm.getAllHistory() : [];

      const totalProbes = history.length;
      const successes = history.filter(h => h.success).length;
      const successRate = totalProbes > 0 ? (successes / totalProbes) * 100 : 100;

      // 计算 uptime 百分比（假设观察周期为 24 小时）
      const uptimePercent = Math.min(100, (successRate * 0.9 + 10));

      let avgLatency = 0;
      if (history.length > 0) {
        const latencies = history.filter(h => h.latencyMs !== undefined).map(h => h.latencyMs);
        if (latencies.length > 0) {
          avgLatency = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
        }
      }

      const status = sm ? sm.getCurrentStatus() : DicomNodeStatus.UNKNOWN;
      const lastProbe = history.length > 0 ? history[history.length - 1] : null;

      return {
        id: node.id,
        name: node.name,
        aeTitle: node.aeTitle,
        status,
        statusText: this.getStatusText(status),
        uptimePercent: Math.round(uptimePercent),
        avgLatency,
        totalProbes,
        successRate: Math.round(successRate * 10) / 10,
        lastProbeTime: lastProbe
          ? new Date(lastProbe.timestamp).toLocaleString('zh-CN')
          : 'N/A'
      };
    });
  }

  /**
   * 收集告警数据
   */
  private collectAlertData(alerts: Alert[]): AlertReportData[] {
    return alerts.map(alert => ({
      id: alert.id,
      nodeName: alert.nodeName || alert.nodeId,
      level: alert.level,
      levelText: this.getAlertLevelText(alert.level),
      message: alert.message,
      timestamp: new Date(alert.timestamp).toLocaleString('zh-CN'),
      acknowledged: alert.acknowledged
    }));
  }

  /**
   * 获取状态文本
   */
  private getStatusText(status: DicomNodeStatus): string {
    switch (status) {
      case DicomNodeStatus.UP: return '在线';
      case DicomNodeStatus.DOWN: return '离线';
      case DicomNodeStatus.DEGRADED: return '降级';
      default: return '未知';
    }
  }

  /**
   * 获取告警级别文本
   */
  private getAlertLevelText(level: AlertLevel): string {
    switch (level) {
      case AlertLevel.CRITICAL: return '严重';
      case AlertLevel.WARNING: return '警告';
      case AlertLevel.INFO: return '信息';
      default: return '未知';
    }
  }

  /**
   * 获取状态对应的颜色
   */
  private getStatusColor(status: DicomNodeStatus): string {
    switch (status) {
      case DicomNodeStatus.UP: return '#28a745';
      case DicomNodeStatus.DOWN: return '#dc3545';
      case DicomNodeStatus.DEGRADED: return '#ffc107';
      default: return '#6c757d';
    }
  }

  /**
   * 获取告警级别对应的颜色
   */
  private getAlertLevelColor(level: AlertLevel): string {
    switch (level) {
      case AlertLevel.CRITICAL: return '#dc3545';
      case AlertLevel.WARNING: return '#ffc107';
      case AlertLevel.INFO: return '#17a2b8';
      default: return '#6c757d';
    }
  }

  /**
   * 构建 HTML 内容
   */
  private buildHtml(
    stats: ReportStats,
    nodeData: NodeReportData[],
    alertData: AlertReportData[],
    nodes: DicomNode[],
    generatedAt: Date
  ): string {
    const chartsSection = this.config.includeCharts
      ? this.buildChartsSection(stats)
      : '';

    const nodeRowsHtml = nodeData.map(n => `
      <tr>
        <td>${this.escapeHtml(n.name)}</td>
        <td>${this.escapeHtml(n.aeTitle)}</td>
        <td><span class="status-badge" style="background-color: ${this.getStatusColor(n.status)}">${n.statusText}</span></td>
        <td>${n.uptimePercent}%</td>
        <td>${n.avgLatency}ms</td>
        <td>${n.successRate}%</td>
        <td>${n.totalProbes}</td>
        <td>${n.lastProbeTime}</td>
      </tr>
    `).join('');

    const alertRowsHtml = alertData.slice(0, 100).map(a => `
      <tr class="${a.acknowledged ? 'alert-acknowledged' : ''}">
        <td>${this.escapeHtml(a.nodeName)}</td>
        <td><span class="alert-badge" style="background-color: ${this.getAlertLevelColor(a.level)}">${a.levelText}</span></td>
        <td>${this.escapeHtml(a.message)}</td>
        <td>${a.timestamp}</td>
        <td>${a.acknowledged ? '✓' : '✗'}</td>
      </tr>
    `).join('');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${this.escapeHtml(this.config.title || 'DICOM 节点健康监控报告')}</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background: #f5f5f5; padding: 20px; }
    .container { max-width: 1200px; margin: 0 auto; }
    .card { background: white; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); margin-bottom: 20px; padding: 20px; }
    h1 { color: #333; margin-bottom: 10px; }
    .subtitle { color: #666; margin-bottom: 20px; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 15px; margin-bottom: 20px; }
    .stat-card { background: #f8f9fa; border-radius: 6px; padding: 15px; text-align: center; }
    .stat-value { font-size: 2em; font-weight: bold; color: #333; }
    .stat-label { color: #666; font-size: 0.9em; margin-top: 5px; }
    .stat-card.up .stat-value { color: #28a745; }
    .stat-card.down .stat-value { color: #dc3545; }
    .stat-card.warning .stat-value { color: #ffc107; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 10px; text-align: left; border-bottom: 1px solid #eee; }
    th { background: #f8f9fa; font-weight: 600; }
    tr:hover { background: #f8f9fa; }
    .status-badge, .alert-badge { display: inline-block; padding: 4px 8px; border-radius: 4px; color: white; font-size: 0.85em; }
    .alert-acknowledged { opacity: 0.6; }
    .chart-container { position: relative; height: 300px; margin: 20px 0; }
    .footer { text-align: center; color: #666; font-size: 0.85em; margin-top: 20px; padding-top: 20px; border-top: 1px solid #eee; }
    @media print {
      body { background: white; padding: 0; }
      .card { box-shadow: none; border: 1px solid #ddd; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <h1>DICOM 节点健康监控报告</h1>
      <p class="subtitle">生成时间: ${generatedAt.toLocaleString('zh-CN')}</p>
    </div>

    <div class="card">
      <h2>统计概览</h2>
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-value">${stats.totalNodes}</div>
          <div class="stat-label">总节点数</div>
        </div>
        <div class="stat-card up">
          <div class="stat-value">${stats.upNodes}</div>
          <div class="stat-label">在线</div>
        </div>
        <div class="stat-card down">
          <div class="stat-value">${stats.downNodes}</div>
          <div class="stat-label">离线</div>
        </div>
        <div class="stat-card warning">
          <div class="stat-value">${stats.degradedNodes}</div>
          <div class="stat-label">降级</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${stats.avgSuccessRate.toFixed(1)}%</div>
          <div class="stat-label">平均成功率</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${stats.avgLatency}ms</div>
          <div class="stat-label">平均延时</div>
        </div>
      </div>
    </div>

    ${chartsSection}

    <div class="card">
      <h2>节点状态详情</h2>
      <table>
        <thead>
          <tr>
            <th>节点名称</th>
            <th>AE Title</th>
            <th>状态</th>
            <th>健康度</th>
            <th>平均延时</th>
            <th>成功率</th>
            <th>探测次数</th>
            <th>最后探测</th>
          </tr>
        </thead>
        <tbody>
          ${nodeRowsHtml}
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2>告警历史 (共 ${stats.totalAlerts} 条, ${stats.criticalAlerts} 条严重)</h2>
      <table>
        <thead>
          <tr>
            <th>节点</th>
            <th>级别</th>
            <th>消息</th>
            <th>时间</th>
            <th>已确认</th>
          </tr>
        </thead>
        <tbody>
          ${alertRowsHtml || '<tr><td colspan="5" style="text-align:center;">暂无告警记录</td></tr>'}
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2>设备拓扑关系图</h2>
      <div class="topology-container">
        ${this.buildTopologySection(nodes)}
      </div>
      <style>
        .topology-container { text-align: center; padding: 20px; }
        .topology-svg { max-width: 100%; height: auto; }
      </style>
    </div>

    <div class="footer">
      <p>本报告由 DICOM 节点健康监控系统自动生成</p>
      <p>如有问题，请联系系统管理员</p>
    </div>
  </div>
</body>
</html>`;
  }

  /**
   * 构建图表区域
   */
  private buildChartsSection(stats: ReportStats): string {
    return `
    <div class="card">
      <h2>可视化统计</h2>
      <div class="chart-container">
        <canvas id="statusChart"></canvas>
      </div>
      <div class="chart-container">
        <canvas id="successRateChart"></canvas>
      </div>
      <script>
        // 节点状态饼图
        const statusCtx = document.getElementById('statusChart').getContext('2d');
        new Chart(statusCtx, {
          type: 'doughnut',
          data: {
            labels: ['在线', '离线', '降级'],
            datasets: [{
              data: [${stats.upNodes}, ${stats.downNodes}, ${stats.degradedNodes}],
              backgroundColor: ['#28a745', '#dc3545', '#ffc107']
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            title: { display: true, text: '节点状态分布' }
          }
        });

        // 告警级别柱状图
        const alertCtx = document.getElementById('successRateChart').getContext('2d');
        new Chart(alertCtx, {
          type: 'bar',
          data: {
            labels: ['成功率', '延时评分'],
            datasets: [{
              label: '百分比',
              data: [${stats.avgSuccessRate.toFixed(1)}, ${Math.max(0, 100 - stats.avgLatency / 10).toFixed(1)}],
              backgroundColor: ['#17a2b8', '#6c757d']
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { y: { beginAtZero: true, max: 100 } },
            title: { display: true, text: '探测质量指标' }
          }
        });
      </script>
    </div>`;
  }

  /**
   * 构建拓扑图区域
   */
  private buildTopologySection(nodes: DicomNode[]): string {
    const topologyRenderer = new TopologyRenderer();
    const topologyData = topologyRenderer.buildTopologyData(nodes);
    const svgContent = topologyRenderer.renderSVG(topologyData.nodes, topologyData.edges);

    return `<div class="topology-svg">${svgContent}</div>
    <div style="margin-top: 20px; text-align: left; font-size: 0.9em; color: #666;">
      <details>
        <summary style="cursor: pointer; margin-bottom: 10px;">ASCII 拓扑图（可展开）</summary>
        <pre style="background: #f8f9fa; padding: 15px; border-radius: 6px; overflow-x: auto; font-size: 12px;">${this.escapeHtml(topologyRenderer.renderAscii(topologyData.nodes, topologyData.edges))}</pre>
      </details>
    </div>`;
  }

  /**
   * HTML 转义
   */
  private escapeHtml(text: string): string {
    const escapeMap: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return text.replace(/[&<>"']/g, char => escapeMap[char] || char);
  }
}

export default HtmlReporter;