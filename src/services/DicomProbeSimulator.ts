import { DicomNode, ProbeResult } from '../types/dicom';

/**
 * 模拟模式：决定节点的探测成功率
 * - NORMAL: 正常模式，95% 成功率
 * - FLUCTUATING: 波动模式，70% 成功率
 * - DOWN: 故障模式，5% 成功率
 */
export type SimulateModeType = 'NORMAL' | 'FLUCTUATING' | 'DOWN';

/**
 * 模拟成功率映射
 */
const SUCCESS_RATES: Record<SimulateModeType, number> = {
  'NORMAL': 0.95,
  'FLUCTUATING': 0.70,
  'DOWN': 0.05
};

/**
 * 默认延时范围（毫秒）
 */
const MIN_LATENCY_MS = 50;
const MAX_LATENCY_MS = 200;

/**
 * DICOM C-ECHO 探测模拟器
 * 由于真实环境需要 DICOM 设备，这里用模拟方式测试
 * 支持三种模拟模式，后续可扩展真实 DICOM 连接
 */
export class DicomProbeSimulator {
  /**
   * 对指定节点执行 C-ECHO 探测
   * @param node DICOM 节点配置
   * @returns 探测结果
   */
  async probe(node: DicomNode): Promise<ProbeResult> {
    const startTime = Date.now();
    const simulateMode = node.simulateMode || 'NORMAL';
    const successRate = SUCCESS_RATES[simulateMode];

    // 模拟网络延时
    const latencyMs = this.generateLatency();

    // 等待延时完成
    await this.delay(latencyMs);

    // 根据模拟模式判断是否成功
    const success = this.generateSuccess(successRate);

    const result: ProbeResult = {
      nodeId: node.id,
      timestamp: startTime,
      success,
      latencyMs,
      simulated: true
    };

    if (!success) {
      result.errorMessage = this.generateErrorMessage(simulateMode);
    }

    return result;
  }

  /**
   * 生成随机延时
   * @returns 延时毫秒数
   */
  private generateLatency(): number {
    return Math.floor(Math.random() * (MAX_LATENCY_MS - MIN_LATENCY_MS + 1)) + MIN_LATENCY_MS;
  }

  /**
   * 根据成功率生成是否成功
   * @param successRate 成功率（0-1）
   * @returns 是否成功
   */
  private generateSuccess(successRate: number): boolean {
    return Math.random() < successRate;
  }

  /**
   * 生成错误消息
   * @param mode 模拟模式
   * @returns 错误消息
   */
  private generateErrorMessage(mode: SimulateModeType): string {
    const errors: Record<SimulateModeType, string[]> = {
      'NORMAL': [
        'Connection timeout',
        'Association rejected',
        'No response from remote'
      ],
      'FLUCTUATING': [
        'Connection unstable',
        'Service temporarily unavailable',
        'Association aborted',
        'Network packet loss detected',
        'Response timeout after 5000ms'
      ],
      'DOWN': [
        'Host unreachable',
        'Connection refused',
        'DICOM service not available',
        'AE Title not found',
        'Network path error'
      ]
    };

    const modeErrors = errors[mode];
    return modeErrors[Math.floor(Math.random() * modeErrors.length)];
  }

  /**
   * 异步延时
   * @param ms 延时毫秒数
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * 获取模拟模式对应的成功率
   * @param mode 模拟模式
   * @returns 成功率（0-1）
   */
  static getSuccessRate(mode: SimulateModeType): number {
    return SUCCESS_RATES[mode] ?? 0.95;
  }

  /**
   * 获取所有支持的模拟模式
   * @returns 模拟模式列表
   */
  static getSupportedModes(): SimulateModeType[] {
    return ['NORMAL', 'FLUCTUATING', 'DOWN'];
  }
}

export default DicomProbeSimulator;