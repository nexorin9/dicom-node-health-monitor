/**
 * PACS 拓扑渲染器
 * 生成节点依赖关系图的 ASCII 和 SVG 表示
 */

import { DicomNode } from '../types';

export interface TopologyNode {
  id: string;
  name: string;
  group?: string;
}

export interface TopologyEdge {
  from: string;
  to: string;
  label?: string;
}

export interface TopologyData {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

/**
 * 拓扑渲染器类
 */
export class TopologyRenderer {
  /**
   * 将 DicomNode 数组转换为拓扑数据
   */
  public buildTopologyData(nodes: DicomNode[]): TopologyData {
    const topologyNodes: TopologyNode[] = nodes.map(node => ({
      id: node.id,
      name: node.name,
      group: node.group
    }));

    // 解析节点依赖关系
    const topologyEdges: TopologyEdge[] = [];
    for (const node of nodes) {
      if (node.dependencies && node.dependencies.length > 0) {
        for (const depId of node.dependencies) {
          // 检查目标节点是否存在
          const targetExists = nodes.some(n => n.id === depId);
          if (targetExists) {
            topologyEdges.push({
              from: node.id,
              to: depId,
              label: '依赖'
            });
          }
        }
      }
    }

    return { nodes: topologyNodes, edges: topologyEdges };
  }

  /**
   * 渲染 ASCII 拓扑图
   */
  public renderAscii(nodes: TopologyNode[], edges: TopologyEdge[]): string {
    if (nodes.length === 0) {
      return '  无节点数据';
    }

    const lines: string[] = [];
    const nodeMap = new Map<string, TopologyNode>();
    nodes.forEach(n => nodeMap.set(n.id, n));

    // 按分组组织节点
    const groups = new Map<string, TopologyNode[]>();
    for (const node of nodes) {
      const group = node.group || '默认';
      if (!groups.has(group)) {
        groups.set(group, []);
      }
      groups.get(group)!.push(node);
    }

    // 生成ASCII图形
    lines.push('  ╔═══════════════════════════════════════════════════════════════╗');
    lines.push('  ║                    PACS 设备拓扑结构图                          ║');
    lines.push('  ╚═══════════════════════════════════════════════════════════════╝');
    lines.push('');

    // 按分组显示
    let groupIndex = 0;
    for (const [groupName, groupNodes] of groups) {
      lines.push(`  ┌─ ${this.escapeAscii(groupName)} ─${'─'.repeat(Math.max(0, 50 - groupName.length))}┐`);

      for (const node of groupNodes) {
        const hasDep = edges.some(e => e.from === node.id || e.to === node.id);
        const depMark = hasDep ? ' ◄──► ' : ' ──── ';
        const depInfo = this.getNodeDependencies(node.id, edges, nodeMap);
        lines.push(`  │    ${this.escapeAscii(node.name)}${depMark}${this.escapeAscii(depInfo)}`);
      }

      lines.push('  └' + '─'.repeat(58) + '┘');
      lines.push('');

      groupIndex++;
    }

    // 图例
    lines.push('  ┌─ 图例 ──────────────────────────────────────────────────────────┐');
    lines.push('  │  ◄──► 存在依赖关系                                              │');
    lines.push('  │  ──── 无依赖关系                                                │');
    lines.push('  └' + '─'.repeat(58) + '┘');

    return lines.join('\n');
  }

  /**
   * 获取节点的依赖信息字符串
   */
  private getNodeDependencies(
    nodeId: string,
    edges: TopologyEdge[],
    nodeMap: Map<string, TopologyNode>
  ): string {
    const incoming = edges.filter(e => e.to === nodeId).map(e => nodeMap.get(e.from)?.name || e.from);
    const outgoing = edges.filter(e => e.from === nodeId).map(e => nodeMap.get(e.to)?.name || e.to);

    const parts: string[] = [];
    if (incoming.length > 0) {
      parts.push(`←${incoming.join(',')}`);
    }
    if (outgoing.length > 0) {
      parts.push(`→${outgoing.join(',')}`);
    }
    return parts.length > 0 ? parts.join(' ') : '独立节点';
  }

  /**
   * 渲染 SVG 拓扑图
   */
  public renderSVG(nodes: TopologyNode[], edges: TopologyEdge[]): string {
    if (nodes.length === 0) {
      return '<svg viewBox="0 0 400 200" xmlns="http://www.w3.org/2000/svg"><text x="200" y="100" text-anchor="middle" fill="#666">无节点数据</text></svg>';
    }

    // 计算布局
    const padding = 60;
    const nodeWidth = 120;
    const nodeHeight = 50;
    const groupGap = 30;
    const nodeGap = 20;

    // 按分组组织
    const groups = new Map<string, TopologyNode[]>();
    for (const node of nodes) {
      const group = node.group || '默认';
      if (!groups.has(group)) {
        groups.set(group, []);
      }
      groups.get(group)!.push(node);
    }

    const groupNames = Array.from(groups.keys());
    const groupWidth = (400 - padding * 2) / Math.max(groupNames.length, 1);

    // 计算SVG高度
    let maxNodesInGroup = 0;
    for (const groupNodes of groups.values()) {
      maxNodesInGroup = Math.max(maxNodesInGroup, groupNodes.length);
    }
    const svgHeight = padding * 2 + maxNodesInGroup * (nodeHeight + nodeGap) + 40;

    const nodePositions = new Map<string, { x: number; y: number }>();

    // 布局节点
    let groupX = padding;
    for (const groupName of groupNames) {
      const groupNodes = groups.get(groupName)!;
      let nodeY = padding + 30;

      for (const node of groupNodes) {
        nodePositions.set(node.id, { x: groupX, y: nodeY });
        nodeY += nodeHeight + nodeGap;
      }
      groupX += groupWidth;
    }

    // 生成SVG
    let svg = `<svg viewBox="0 0 400 ${svgHeight}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#666"/>
    </marker>
    <style>
      .node-rect { fill: #f8f9fa; stroke: #007bff; stroke-width: 2; rx: 8; }
      .node-text { fill: #333; font-size: 12px; font-family: Arial, sans-serif; text-anchor: middle; }
      .group-text { fill: #666; font-size: 11px; font-family: Arial, sans-serif; text-anchor: middle; }
      .edge-line { stroke: #666; stroke-width: 1.5; fill: none; }
      .edge-arrow { fill: #666; }
    </style>
  </defs>
  <text x="200" y="20" text-anchor="middle" fill="#333" font-size="14" font-weight="bold">PACS 设备拓扑图</text>
`;

    // 绘制分组标签
    groupX = padding;
    for (const groupName of groupNames) {
      svg += `  <text x="${groupX + groupWidth / 2}" y="${padding - 10}" class="group-text">${this.escapeHtml(groupName)}</text>\n`;
      groupX += groupWidth;
    }

    // 绘制边
    for (const edge of edges) {
      const fromPos = nodePositions.get(edge.from);
      const toPos = nodePositions.get(edge.to);
      if (fromPos && toPos) {
        const x1 = fromPos.x + nodeWidth;
        const y1 = fromPos.y + nodeHeight / 2;
        const x2 = toPos.x;
        const y2 = toPos.y + nodeHeight / 2;

        // 绘制线
        svg += `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="edge-line" marker-end="url(#arrowhead)"/>\n`;

        // 绘制标签
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2 - 5;
        if (edge.label) {
          svg += `  <text x="${midX}" y="${midY}" class="group-text" text-anchor="middle">${this.escapeHtml(edge.label)}</text>\n`;
        }
      }
    }

    // 绘制节点
    for (const [nodeId, pos] of nodePositions) {
      const node = nodes.find(n => n.id === nodeId);
      if (!node) continue;

      svg += `  <g transform="translate(${pos.x}, ${pos.y})">
    <rect width="${nodeWidth}" height="${nodeHeight}" class="node-rect"/>
    <text x="${nodeWidth / 2}" y="${nodeHeight / 2 - 5}" class="node-text">${this.escapeHtml(node.name)}</text>
    <text x="${nodeWidth / 2}" y="${nodeHeight / 2 + 12}" class="group-text" fill="#888">${this.escapeHtml(node.id)}</text>
  </g>\n`;
    }

    svg += '</svg>';
    return svg;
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

  /**
   * ASCII 转义（去除不可见字符）
   */
  private escapeAscii(text: string): string {
    return text.replace(/[^\x20-\x7E]/g, '?').substring(0, 20);
  }
}

export default TopologyRenderer;