/**
 * 数据导出器
 * 支持将探测数据和告警历史导出为 CSV 或 JSON 格式
 */

import * as fs from 'fs';
import * as path from 'path';
import { ProbeResult, Alert } from '../types';

/**
 * 导出格式类型
 */
export type ExportFormat = 'csv' | 'json';

/**
 * 导出统计摘要
 */
export interface ExportSummary {
  probes: number;
  alerts: number;
  outputPath: string;
  format: ExportFormat;
}

/**
 * 导出器类
 */
export class Exporter {
  private probeLogPath: string;
  private dataDir: string;

  constructor(dataDir: string = 'data') {
    this.dataDir = dataDir;
    this.probeLogPath = path.resolve(process.cwd(), dataDir, 'probe_log.jsonl');
  }

  /**
   * 导出探测数据
   */
  async exportProbes(format: ExportFormat, outputPath: string): Promise<void> {
    const probes = this.loadProbes();

    if (format === 'csv') {
      await this.exportProbesToCsv(probes, outputPath);
    } else {
      await this.exportProbesToJson(probes, outputPath);
    }
  }

  /**
   * 导出告警历史
   */
  async exportAlerts(alerts: Alert[], format: ExportFormat, outputPath: string): Promise<void> {
    if (format === 'csv') {
      await this.exportAlertsToCsv(alerts, outputPath);
    } else {
      await this.exportAlertsToJson(alerts, outputPath);
    }
  }

  /**
   * 导出探测数据+告警历史组合报告
   */
  async exportCombined(
    alerts: Alert[],
    format: ExportFormat,
    outputPath: string
  ): Promise<ExportSummary> {
    const probes = this.loadProbes();

    const summary = {
      probes: probes.length,
      alerts: alerts.length,
      outputPath,
      format
    };

    if (format === 'csv') {
      // CSV 格式：分别导出两个文件
      const probesCsvPath = outputPath.replace('.csv', '_probes.csv');
      const alertsCsvPath = outputPath.replace('.csv', '_alerts.csv');

      await this.exportProbesToCsv(probes, probesCsvPath);
      await this.exportAlertsToCsv(alerts, alertsCsvPath);

      summary.outputPath = `${probesCsvPath}, ${alertsCsvPath}`;
    } else {
      // JSON 格式：合并为一个文件
      const combined = {
        exportedAt: new Date().toISOString(),
        probes,
        alerts,
        summary: {
          totalProbes: probes.length,
          totalAlerts: alerts.length,
          successfulProbes: probes.filter(p => p.success).length,
          failedProbes: probes.filter(p => !p.success).length,
          criticalAlerts: alerts.filter(a => a.level === 'CRITICAL').length,
          warningAlerts: alerts.filter(a => a.level === 'WARNING').length
        }
      };

      const dir = path.dirname(outputPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      fs.writeFileSync(outputPath, JSON.stringify(combined, null, 2), 'utf-8');
    }

    return summary;
  }

  /**
   * 从 JSONL 文件加载探测数据
   */
  private loadProbes(): ProbeResult[] {
    const probes: ProbeResult[] = [];

    if (!fs.existsSync(this.probeLogPath)) {
      return probes;
    }

    const content = fs.readFileSync(this.probeLogPath, 'utf-8');
    const lines = content.split('\n').filter(line => line.trim());

    for (const line of lines) {
      try {
        const probe = JSON.parse(line) as ProbeResult;
        probes.push(probe);
      } catch {
        // 忽略解析错误的行
      }
    }

    return probes;
  }

  /**
   * 导出探测数据为 CSV
   */
  private async exportProbesToCsv(probes: ProbeResult[], outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const headers = ['timestamp', 'nodeId', 'status', 'latencyMs', 'errorMessage', 'simulated'];
    const rows = probes.map(p => [
      new Date(p.timestamp).toISOString(),
      p.nodeId,
      p.success ? 'SUCCESS' : 'FAILURE',
      p.latencyMs.toString(),
      p.errorMessage || '',
      p.simulated ? 'true' : 'false'
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(','))].join('\n');
    fs.writeFileSync(outputPath, csvContent, 'utf-8');
  }

  /**
   * 导出探测数据为 JSON
   */
  private async exportProbesToJson(probes: ProbeResult[], outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const data = {
      exportedAt: new Date().toISOString(),
      totalCount: probes.length,
      probes
    };

    fs.writeFileSync(outputPath, JSON.stringify(data, null, 2), 'utf-8');
  }

  /**
   * 导出告警为 CSV
   */
  private async exportAlertsToCsv(alerts: Alert[], outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const headers = ['timestamp', 'id', 'nodeId', 'nodeName', 'level', 'message', 'acknowledged', 'acknowledgedBy', 'acknowledgedAt', 'escalated'];
    const rows = alerts.map(a => [
      new Date(a.timestamp).toISOString(),
      a.id,
      a.nodeId,
      a.nodeName,
      a.level,
      a.message.replace(/"/g, '""'),
      a.acknowledged ? 'true' : 'false',
      a.acknowledgedBy || '',
      a.acknowledgedAt ? new Date(a.acknowledgedAt).toISOString() : '',
      a.escalated ? 'true' : 'false'
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(','))].join('\n');
    fs.writeFileSync(outputPath, csvContent, 'utf-8');
  }

  /**
   * 导出告警为 JSON
   */
  private async exportAlertsToJson(alerts: Alert[], outputPath: string): Promise<void> {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const data = {
      exportedAt: new Date().toISOString(),
      totalCount: alerts.length,
      alerts
    };

    fs.writeFileSync(outputPath, JSON.stringify(data, null, 2), 'utf-8');
  }
}

export default Exporter;