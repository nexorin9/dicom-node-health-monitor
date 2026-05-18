/**
 * ASCII 趋势图组件
 * 使用 ASCII 字符绘制折线图，显示探测延时趋势
 */

import { DicomNodeStatus } from '../types/dicom';

/**
 * 趋势图配置
 */
export interface AsciiTrendChartConfig {
  width: number;      // 图表宽度（字符数）
  height: number;     // 图表高度（行数）
  showGrid: boolean;  // 是否显示网格
  showLabels: boolean; // 是否显示轴标签
}

/**
 * 默认配置
 */
const DEFAULT_CONFIG: AsciiTrendChartConfig = {
  width: 60,
  height: 10,
  showGrid: true,
  showLabels: true
};

/**
 * ASCII 趋势图类
 * 使用 ANSI 颜色码绘制带颜色的趋势折线图
 */
export class AsciiTrendChart {
  private config: AsciiTrendChartConfig;
  private selectedNodeIndex: number = 0;
  private nodeIds: string[] = [];
  private latencyData: Map<string, number[]> = new Map();
  private maxDataPoints: number = 30; // 最多显示30个数据点

  constructor(config: Partial<AsciiTrendChartConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * 设置节点列表（用于多节点切换）
   */
  setNodes(nodeIds: string[]): void {
    this.nodeIds = nodeIds;
    if (this.selectedNodeIndex >= nodeIds.length) {
      this.selectedNodeIndex = 0;
    }
  }

  /**
   * 选择上一个节点
   */
  selectPrevNode(): void {
    if (this.nodeIds.length === 0) return;
    this.selectedNodeIndex = (this.selectedNodeIndex - 1 + this.nodeIds.length) % this.nodeIds.length;
  }

  /**
   * 选择下一个节点
   */
  selectNextNode(): void {
    if (this.nodeIds.length === 0) return;
    this.selectedNodeIndex = (this.selectedNodeIndex + 1) % this.nodeIds.length;
  }

  /**
   * 获取当前选中的节点ID
   */
  getSelectedNodeId(): string | null {
    if (this.nodeIds.length === 0) return null;
    return this.nodeIds[this.selectedNodeIndex];
  }

  /**
   * 获取当前选中的节点索引
   */
  getSelectedNodeIndex(): number {
    return this.selectedNodeIndex;
  }

  /**
   * 更新节点的延时数据
   * @param nodeId 节点ID
   * @param latencies 延时数组（最新数据在最后）
   */
  updateData(nodeId: string, latencies: number[]): void {
    // 限制数据点数量
    const limitedLatencies = latencies.slice(-this.maxDataPoints);
    this.latencyData.set(nodeId, limitedLatencies);
  }

  /**
   * 添加单个延时数据点
   * @param nodeId 节点ID
   * @param latency 延时值（毫秒）
   */
  addDataPoint(nodeId: string, latency: number): void {
    let latencies = this.latencyData.get(nodeId) || [];
    latencies.push(latency);
    if (latencies.length > this.maxDataPoints) {
      latencies = latencies.slice(-this.maxDataPoints);
    }
    this.latencyData.set(nodeId, latencies);
  }

  /**
   * 渲染趋势图
   * @param nodeId 可选，指定节点ID，默认使用选中节点
   * @returns ASCII 趋势图字符串
   */
  render(nodeId?: string): string {
    const targetNodeId = nodeId || this.getSelectedNodeId();
    if (!targetNodeId) {
      return this.renderNoData('无可用节点');
    }

    const latencies = this.latencyData.get(targetNodeId);
    if (!latencies || latencies.length < 2) {
      return this.renderNoData('数据收集中...');
    }

    return this.renderChart(latencies, targetNodeId);
  }

  /**
   * 居中字符串
   */
  private centerString(str: string, width: number): string {
    const padSize = Math.max(0, width - str.length);
    const leftPad = Math.floor(padSize / 2);
    const rightPad = padSize - leftPad;
    return ' '.repeat(leftPad) + str + ' '.repeat(rightPad);
  }

  /**
   * 渲染无数据状态的提示
   */
  private renderNoData(message: string): string {
    const lines: string[] = [];
    const { width, height } = this.config;

    // 标题行
    lines.push(`  ${'─'.repeat(width)}`);
    lines.push(`  │${this.centerString(message, width)}│`);
    lines.push(`  ${'─'.repeat(width)}`);

    return lines.join('\n');
  }

  /**
   * 渲染实际图表
   */
  private renderChart(latencies: number[], nodeId: string): string {
    const { width, height, showGrid, showLabels } = this.config;
    const lines: string[] = [];

    // 计算数据范围
    const minLatency = Math.min(...latencies);
    const maxLatency = Math.max(...latencies);
    const range = maxLatency - minLatency || 1;

    // 计算归一化值（0-height）
    const normalize = (val: number): number => {
      return Math.floor(((val - minLatency) / range) * (height - 1));
    };

    // 构建字符矩阵
    const matrix: string[][] = [];
    for (let i = 0; i < height; i++) {
      matrix.push(new Array(width).fill(' '));
    }

    // 计算x轴每个点对应的列数
    const step = Math.max(1, Math.floor(latencies.length / width));

    // 绘制折线
    for (let i = 0; i < latencies.length - 1; i++) {
      const x1 = Math.floor(i / step);
      const x2 = Math.floor((i + 1) / step);
      const y1 = height - 1 - normalize(latencies[i]);
      const y2 = height - 1 - normalize(latencies[i + 1]);

      // 绘制线段（考虑斜率）
      if (x1 === x2) {
        // 垂直线
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);
        for (let y = minY; y <= maxY; y++) {
          if (y >= 0 && y < height) matrix[y][x1] = '●';
        }
      } else {
        // 对角线或水平线
        const slope = (y2 - y1) / (x2 - x1);
        for (let x = x1; x <= x2; x++) {
          const y = Math.round(y1 + slope * (x - x1));
          if (x >= 0 && x < width && y >= 0 && y < height) {
            matrix[y][x] = '●';
          }
        }
      }
    }

    // 最后一个点
    const lastX = Math.floor((latencies.length - 1) / step);
    const lastY = height - 1 - normalize(latencies[latencies.length - 1]);
    if (lastX >= 0 && lastX < width && lastY >= 0 && lastY < height) {
      matrix[lastY][lastX] = '◆';
    }

    // 添加边框和标签
    const borderChar = '─';
    const verticalChar = '│';

    // 顶部边框
    if (showLabels) {
      const title = ` ${nodeId} 延时趋势 `;
      lines.push(`  ┌${title}${borderChar.repeat(Math.max(0, width - title.length - 2))}┐`);
    } else {
      lines.push(`  ┌${borderChar.repeat(width)}┐`);
    }

    // Y轴标签和图表内容
    const yLabels = this.generateYLabels(minLatency, maxLatency);
    for (let row = 0; row < height; row++) {
      const yLabel = yLabels[row] || '';
      const rowData = matrix[row].join('');
      lines.push(`  ${verticalChar}${rowData}${verticalChar} ${yLabel}`);
    }

    // 底部边框
    lines.push(`  └${borderChar.repeat(width)}┘`);

    // X轴标签
    if (showLabels) {
      const xLabelLeft = '最早';
      const xLabelRight = '最新';
      const padding = Math.max(0, Math.floor((width - xLabelLeft.length - xLabelRight.length) / 2));
      lines.push(`    ${xLabelLeft}${' '.repeat(padding)}${' '.repeat(width - padding * 2 - xLabelLeft.length - xLabelRight.length)}${xLabelRight}`);
    }

    // 节点切换提示
    if (this.nodeIds.length > 1) {
      const nodeIndicator = this.nodeIds.map((id, idx) =>
        idx === this.selectedNodeIndex ? `[${id}]` : id
      ).join(' ');
      lines.push(`  ${nodeIndicator}`);
    }

    return lines.join('\n');
  }

  /**
   * 生成Y轴标签
   */
  private generateYLabels(min: number, max: number): string[] {
    const { height } = this.config;
    const labels: string[] = [];
    const range = max - min || 1;

    for (let i = 0; i < height; i++) {
      const value = max - (i / (height - 1)) * range;
      labels.push(`${Math.round(value)}ms`.padStart(8));
    }

    return labels;
  }

  /**
   * 获取颜色代码（根据延时值）
   */
  private getLatencyColor(latency: number): string {
    if (latency <= 100) return '\x1b[32m';  // 绿色
    if (latency <= 300) return '\x1b[33m';  // 黄色
    if (latency <= 500) return '\x1b[35m';  // 洋红色
    return '\x1b[31m';  // 红色
  }

  /**
   * 获取趋势统计信息
   */
  getTrendStats(nodeId?: string): { min: number; max: number; avg: number; trend: 'up' | 'down' | 'stable' } | null {
    const targetNodeId = nodeId || this.getSelectedNodeId();
    if (!targetNodeId) return null;

    const latencies = this.latencyData.get(targetNodeId);
    if (!latencies || latencies.length === 0) return null;

    const min = Math.min(...latencies);
    const max = Math.max(...latencies);
    const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

    // 判断趋势（比较前25%和后25%的平均值）
    const quarter = Math.floor(latencies.length / 4);
    const firstQuarter = latencies.slice(0, quarter);
    const lastQuarter = latencies.slice(-quarter);

    const firstAvg = firstQuarter.reduce((a, b) => a + b, 0) / firstQuarter.length;
    const lastAvg = lastQuarter.reduce((a, b) => a + b, 0) / lastQuarter.length;

    let trend: 'up' | 'down' | 'stable';
    const diff = lastAvg - firstAvg;
    if (diff > avg * 0.1) trend = 'up';
    else if (diff < -avg * 0.1) trend = 'down';
    else trend = 'stable';

    return { min, max, avg, trend };
  }

  /**
   * 清除所有数据
   */
  clear(): void {
    this.latencyData.clear();
    this.nodeIds = [];
    this.selectedNodeIndex = 0;
  }

  /**
   * 清除指定节点的数据
   */
  clearNode(nodeId: string): void {
    this.latencyData.delete(nodeId);
  }
}

export default AsciiTrendChart;