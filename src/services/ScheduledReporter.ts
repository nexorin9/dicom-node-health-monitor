/**
 * 定时报告生成器
 * 使用 node-cron 调度每日/每周报告生成
 */

import * as cron from 'node-cron';
import * as path from 'path';
import * as fs from 'fs';
import { DicomNode } from '../types/dicom';
import { NodeStateMachine } from '../models/NodeStateMachine';
import { AlertEngine } from './AlertEngine';
import { HtmlReporter } from '../cli/HtmlReporter';

export interface ScheduledReporterConfig {
  outputDir: string;
}

export class ScheduledReporter {
  private config: ScheduledReporterConfig;
  private htmlReporter: HtmlReporter;
  private dailyTask?: cron.ScheduledTask;
  private weeklyTask?: cron.ScheduledTask;
  private isRunning: boolean = false;

  constructor(
    private nodes: DicomNode[],
    private getStateMachines: () => Map<string, NodeStateMachine>,
    private alertEngine: AlertEngine,
    config: ScheduledReporterConfig
  ) {
    this.config = config;
    this.htmlReporter = new HtmlReporter({ outputDir: config.outputDir });
  }

  /**
   * 调度每日报告生成
   * 每天 00:00 执行
   */
  scheduleDailyReport(): void {
    // Cron: 秒 分 时 日 月 周
    // 0 0 0 * * * = 每天午夜
    this.dailyTask = cron.schedule('0 0 0 * * *', async () => {
      if (!this.isRunning) return;

      console.log('[定时任务] 开始生成每日报告...');
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      yesterday.setHours(0, 0, 0, 0);

      try {
        const reportPath = await this.generateDailySummary(yesterday);
        console.log(`[定时任务] 每日报告已生成: ${reportPath}`);
      } catch (error) {
        console.error(`[定时任务] 每日报告生成失败: ${(error as Error).message}`);
      }
    }, {
      timezone: 'Asia/Shanghai'
    });

    console.log('[定时报告] 已注册每日报告调度 (每天 00:00)');
  }

  /**
   * 调度每周报告生成
   * 每周一 00:00 执行
   */
  scheduleWeeklyReport(): void {
    // Cron: 0 0 0 * * 1 = 每周一午夜
    this.weeklyTask = cron.schedule('0 0 0 * * 1', async () => {
      if (!this.isRunning) return;

      console.log('[定时任务] 开始生成每周报告...');

      // 获取上周的起始日期（周一）
      const now = new Date();
      const dayOfWeek = now.getDay(); // 0 = 周日, 1 = 周一
      const daysToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const lastMonday = new Date(now);
      lastMonday.setDate(now.getDate() - daysToMonday - 7);
      lastMonday.setHours(0, 0, 0, 0);

      try {
        const reportPath = await this.generateWeeklySummary(lastMonday);
        console.log(`[定时任务] 每周报告已生成: ${reportPath}`);
      } catch (error) {
        console.error(`[定时任务] 每周报告生成失败: ${(error as Error).message}`);
      }
    }, {
      timezone: 'Asia/Shanghai'
    });

    console.log('[定时报告] 已注册每周报告调度 (每周一 00:00)');
  }

  /**
   * 生成日报
   * @param date 日期（通常为昨天的日期）
   */
  async generateDailySummary(date: Date): Promise<string> {
    const dateStr = this.formatDate(date);
    console.log(`[日报] 生成 ${dateStr} 的报告...`);

    const reportPath = path.join(
      this.config.outputDir,
      `daily_${dateStr.replace(/-/g, '')}.html`
    );

    // 确保输出目录存在
    const outputDir = path.dirname(reportPath);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const stateMachines = this.getStateMachines();
    const alertHistory = this.alertEngine.getAlertHistory(60 * 24); // 最近 24 小时内所有告警

    // 生成 HTML 报告
    const html = this.generateReportHtml(
      this.nodes,
      stateMachines,
      alertHistory,
      `每日报告 - ${dateStr}`,
      `生成时间: ${new Date().toLocaleString('zh-CN')}`
    );

    fs.writeFileSync(reportPath, html, 'utf-8');

    return reportPath;
  }

  /**
   * 生成周报
   * @param weekStart 周起始日期（周一）
   */
  async generateWeeklySummary(weekStart: Date): Promise<string> {
    const weekStartStr = this.formatDate(weekStart);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);

    console.log(`[周报] 生成 ${weekStartStr} - ${this.formatDate(weekEnd)} 的报告...`);

    // 计算周数 (ISO week number)
    const weekNumber = this.getISOWeekNumber(weekStart);

    const reportPath = path.join(
      this.config.outputDir,
      `weekly_${weekStartStr.replace(/-/g, '')}_W${weekNumber}.html`
    );

    // 确保输出目录存在
    const outputDir = path.dirname(reportPath);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const stateMachines = this.getStateMachines();
    // 获取一周内的所有告警 (7天 = 7 * 24 * 60 分钟)
    const alertHistory = this.alertEngine.getAlertHistory(60 * 24 * 7);

    const html = this.generateReportHtml(
      this.nodes,
      stateMachines,
      alertHistory,
      `每周报告 - ${weekStartStr} 至 ${this.formatDate(weekEnd)} (第${weekNumber}周)`,
      `生成时间: ${new Date().toLocaleString('zh-CN')}`
    );

    fs.writeFileSync(reportPath, html, 'utf-8');

    return reportPath;
  }

  /**
   * 生成报告 HTML
   */
  private generateReportHtml(
    nodes: DicomNode[],
    stateMachines: Map<string, NodeStateMachine>,
    alerts: any[],
    title: string,
    subtitle: string
  ): string {
    // 统计数据
    let totalNodes = nodes.length;
    let upNodes = 0;
    let downNodes = 0;
    let degradedNodes = 0;
    let totalProbes = 0;
    let successfulProbes = 0;
    let totalLatency = 0;

    const nodeStats: { node: DicomNode; uptime: number; successRate: number; avgLatency: number }[] = [];

    for (const node of nodes) {
      const sm = stateMachines.get(node.id);
      if (sm) {
        const summary = sm.getSummary();
        const totalProbesForNode = summary.successRate > 0 ? Math.round(summary.successRate * 100) : 0;
        const successfulProbesForNode = Math.round(totalProbesForNode * summary.successRate);

        totalProbes += totalProbesForNode;
        successfulProbes += successfulProbesForNode;
        totalLatency += summary.averageLatency * totalProbesForNode;

        if (sm.getCurrentStatus() === 'UP') upNodes++;
        else if (sm.getCurrentStatus() === 'DOWN') downNodes++;
        else if (sm.getCurrentStatus() === 'DEGRADED') degradedNodes++;

        nodeStats.push({
          node,
          uptime: summary.uptimeSeconds / 3600, // 转换为小时
          successRate: summary.successRate,
          avgLatency: summary.averageLatency
        });
      }
    }

    const avgLatency = totalProbes > 0 ? totalLatency / totalProbes : 0;
    const successRate = totalProbes > 0 ? (successfulProbes / totalProbes * 100) : 0;

    // 生成节点表格 HTML
    const nodeRows = nodeStats.map(stat => {
      const sm = stateMachines.get(stat.node.id);
      const status = sm?.getCurrentStatus() || 'UNKNOWN';
      let statusColor = 'gray';
      if (status === 'UP') statusColor = 'green';
      else if (status === 'DOWN') statusColor = 'red';
      else if (status === 'DEGRADED') statusColor = 'orange';
      return `
      <tr>
        <td>${stat.node.name}</td>
        <td>${stat.node.aeTitle}</td>
        <td style="color: ${statusColor}">${status}</td>
        <td>${(stat.uptime).toFixed(1)}h</td>
        <td>${(stat.successRate * 100).toFixed(1)}%</td>
        <td>${Math.round(stat.avgLatency)}ms</td>
      </tr>
    `}).join('');

    // 生成告警表格 HTML
    const alertRows = alerts.slice(0, 100).map(alert => `
      <tr>
        <td>${new Date(alert.timestamp).toLocaleString('zh-CN')}</td>
        <td>${alert.nodeId}</td>
        <td style="color: ${alert.level === 'CRITICAL' ? 'red' : alert.level === 'WARNING' ? 'orange' : 'blue'}">
          ${alert.level}
        </td>
        <td>${alert.message}</td>
        <td>${alert.acknowledged ? '是' : '否'}</td>
      </tr>
    `).join('');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; padding: 20px; background: #f5f5f5; }
    .container { max-width: 1200px; margin: 0 auto; background: white; border-radius: 8px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); padding: 30px; }
    h1 { color: #333; border-bottom: 2px solid #4CAF50; padding-bottom: 15px; margin-bottom: 10px; }
    .subtitle { color: #666; font-size: 14px; margin-bottom: 30px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; margin-bottom: 30px; }
    .stat-card { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 20px; border-radius: 8px; text-align: center; }
    .stat-card.up { background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); }
    .stat-card.down { background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%); }
    .stat-card.degraded { background: linear-gradient(135deg, #f2994a 0%, #f2c94c 100%); color: #333; }
    .stat-value { font-size: 32px; font-weight: bold; }
    .stat-label { font-size: 14px; opacity: 0.9; }
    h2 { color: #333; margin: 30px 0 15px; border-left: 4px solid #4CAF50; padding-left: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th { background: #4CAF50; color: white; padding: 12px; text-align: left; }
    td { padding: 10px; border-bottom: 1px solid #ddd; }
    tr:hover { background: #f5f5f5; }
    .footer { text-align: center; color: #999; font-size: 12px; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee; }
    @media print { body { background: white; } .container { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="container">
    <h1>${title}</h1>
    <p class="subtitle">${subtitle}</p>

    <div class="stats">
      <div class="stat-card">
        <div class="stat-value">${totalNodes}</div>
        <div class="stat-label">总节点数</div>
      </div>
      <div class="stat-card up">
        <div class="stat-value">${upNodes}</div>
        <div class="stat-label">在线</div>
      </div>
      <div class="stat-card down">
        <div class="stat-value">${downNodes}</div>
        <div class="stat-label">离线</div>
      </div>
      <div class="stat-card degraded">
        <div class="stat-value">${degradedNodes}</div>
        <div class="stat-label">降级</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${successRate.toFixed(1)}%</div>
        <div class="stat-label">探测成功率</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${Math.round(avgLatency)}ms</div>
        <div class="stat-label">平均延时</div>
      </div>
    </div>

    <h2>节点状态</h2>
    <table>
      <thead>
        <tr>
          <th>节点名称</th>
          <th>AE Title</th>
          <th>状态</th>
          <th>在线时长</th>
          <th>成功率</th>
          <th>平均延时</th>
        </tr>
      </thead>
      <tbody>
        ${nodeRows || '<tr><td colspan="6" style="text-align:center;">暂无数据</td></tr>'}
      </tbody>
    </table>

    <h2>告警历史</h2>
    <table>
      <thead>
        <tr>
          <th>时间</th>
          <th>节点</th>
          <th>级别</th>
          <th>消息</th>
          <th>已确认</th>
        </tr>
      </thead>
      <tbody>
        ${alertRows || '<tr><td colspan="5" style="text-align:center;">暂无告警</td></tr>'}
      </tbody>
    </table>

    <div class="footer">
      <p>由 DICOM Node Health Monitor 自动生成</p>
    </div>
  </div>
</body>
</html>`;
  }

  /**
   * 启动定时调度器
   */
  start(): void {
    this.isRunning = true;
    this.dailyTask?.start();
    this.weeklyTask?.start();
    console.log('[定时报告] 调度器已启动');
  }

  /**
   * 停止定时调度器
   */
  stop(): void {
    this.isRunning = false;
    this.dailyTask?.stop();
    this.weeklyTask?.stop();
    console.log('[定时报告] 调度器已停止');
  }

  /**
   * 格式化日期为 YYYY-MM-DD
   */
  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * 获取 ISO 周数
   */
  private getISOWeekNumber(date: Date): number {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  }
}