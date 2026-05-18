/**
 * 配置文件热加载器
 * 监控配置文件变化，自动重新加载配置
 */

import * as fs from 'fs';
import * as path from 'path';
import { DicomConfig, DicomNode } from '../types/dicom';
import { loadConfig } from './loader';

export interface HotReloaderCallback {
  (newConfig: DicomConfig, addedNodes: DicomNode[], removedNodeIds: string[]): void;
}

/**
 * 配置文件热加载器类
 */
export class HotReloader {
  private watcher: fs.FSWatcher | null = null;
  private configPath: string;
  private callback: HotReloaderCallback | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private debounceMs: number = 500; // 防抖延迟（毫秒）
  private lastConfig: DicomConfig | null = null;

  constructor(configPath: string) {
    this.configPath = path.resolve(process.cwd(), configPath);
  }

  /**
   * 开始监控配置文件变化
   * @param callback 配置变化时的回调函数
   */
  watch(callback: HotReloaderCallback): void {
    if (this.watcher) {
      console.log('[HotReloader] 已在监控中，先停止...');
      this.stop();
    }

    this.callback = callback;

    // 确保配置文件存在
    if (!fs.existsSync(this.configPath)) {
      console.error(`[HotReloader] 配置文件不存在：${this.configPath}`);
      return;
    }

    console.log(`[HotReloader] 开始监控配置文件：${this.configPath}`);

    // 读取初始配置
    try {
      this.lastConfig = loadConfig(this.configPath);
    } catch (error) {
      console.error('[HotReloader] 初始配置加载失败：', (error as Error).message);
      return;
    }

    // 使用 fs.watch 监控文件变化
    this.watcher = fs.watch(this.configPath, (eventType: string, filename: string | null) => {
      if (eventType === 'change' || (eventType === 'rename' && filename)) {
        this.handleConfigChange();
      }
    });

    // 处理文件系统可能延迟的情况（有些文件系统在快速连续变化时会产生多个事件）
    this.watcher.on('error', (error) => {
      console.error('[HotReloader] 文件监控错误：', (error as Error).message);
    });
  }

  /**
   * 处理配置文件变化
   */
  private handleConfigChange(): void {
    // 清除之前的防抖定时器
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    // 设置新的防抖定时器
    this.debounceTimer = setTimeout(() => {
      this.reloadConfig();
    }, this.debounceMs);
  }

  /**
   * 重新加载配置
   */
  private reloadConfig(): void {
    if (!this.callback) {
      console.warn('[HotReloader] 没有设置回调函数，跳过重载');
      return;
    }

    console.log('[HotReloader] 检测到配置文件变化，重新加载中...');

    let newConfig: DicomConfig;
    try {
      newConfig = loadConfig(this.configPath);
    } catch (error) {
      console.error('[HotReloader] 配置重载失败：', (error as Error).message);
      return;
    }

    // 计算新增和删除的节点
    const addedNodes: DicomNode[] = [];
    const removedNodeIds: string[] = [];

    if (this.lastConfig) {
      const oldNodeIds = new Set(this.lastConfig.nodes.map(n => n.id));
      const newNodeIds = new Set(newConfig.nodes.map(n => n.id));

      // 新增节点：在新配置中但不在旧配置中
      for (const node of newConfig.nodes) {
        if (!oldNodeIds.has(node.id)) {
          addedNodes.push(node);
        }
      }

      // 删除节点：在旧配置中但不在新配置中
      for (const nodeId of oldNodeIds) {
        if (!newNodeIds.has(nodeId)) {
          removedNodeIds.push(nodeId);
        }
      }
    }

    // 更新最后配置
    this.lastConfig = newConfig;

    // 调用回调函数
    console.log(`[HotReloader] 配置重载完成：新增 ${addedNodes.length} 个节点，移除 ${removedNodeIds.length} 个节点`);
    this.callback(newConfig, addedNodes, removedNodeIds);
  }

  /**
   * 停止监控
   */
  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    console.log('[HotReloader] 已停止监控');
  }

  /**
   * 获取当前监控的配置文件路径
   */
  getConfigPath(): string {
    return this.configPath;
  }

  /**
   * 检查是否正在监控
   */
  isWatching(): boolean {
    return this.watcher !== null;
  }
}

export default HotReloader;