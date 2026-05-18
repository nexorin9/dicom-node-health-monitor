/**
 * 配置文件加载器
 * 从 config/nodes.json 加载节点配置，支持环境变量覆盖
 */

import * as fs from 'fs';
import * as path from 'path';
import { DicomConfig, DicomNode, ProbeConfig, AlertConfig } from '../types/dicom';

/**
 * 加载配置文件
 * @param configPath - 配置文件路径，默认从环境变量 DICOM_CONFIG_PATH 读取
 * @returns DicomConfig 配置对象
 */
export function loadConfig(configPath?: string): DicomConfig {
  // 确定配置文件路径
  const filePath = configPath || process.env.DICOM_CONFIG_PATH;

  if (!filePath) {
    throw new Error('配置文件路径未指定：请通过参数传入或设置环境变量 DICOM_CONFIG_PATH');
  }

  // 解析绝对路径或相对路径
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);

  // 检查文件是否存在
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`配置文件不存在：${absolutePath}`);
  }

  // 读取并解析 JSON
  let rawContent: string;
  try {
    rawContent = fs.readFileSync(absolutePath, 'utf-8');
  } catch (error) {
    throw new Error(`无法读取配置文件 ${absolutePath}：${(error as Error).message}`);
  }

  let config: DicomConfig;
  try {
    config = JSON.parse(rawContent) as DicomConfig;
  } catch (error) {
    throw new Error(`配置文件 JSON 解析失败 ${absolutePath}：${(error as Error).message}`);
  }

  // 应用环境变量覆盖
  config = applyEnvOverrides(config);

  // 验证配置
  if (!validateConfig(config)) {
    throw new Error('配置文件验证失败：缺少必填字段或字段类型错误');
  }

  return config;
}

/**
 * 应用环境变量覆盖配置
 */
function applyEnvOverrides(config: DicomConfig): DicomConfig {
  // 可以通过环境变量覆盖的配置项
  const envOverrides: string[] = [
    'DICOM_PROBE_TIMEOUT',
    'DICOM_PROBE_RETRIES',
    'DICOM_PROBE_BACKOFF_MS',
    'DICOM_DOWN_THRESHOLD',
    'DICOM_UP_THRESHOLD',
    'DICOM_ALERT_SUPPRESSION_MS',
    'DICOM_HEALTH_CHECK_PORT'
  ];

  // 探测配置覆盖
  if (config.probeConfig) {
    if (process.env.DICOM_PROBE_TIMEOUT) {
      config.probeConfig.timeout = parseInt(process.env.DICOM_PROBE_TIMEOUT, 10);
    }
    if (process.env.DICOM_PROBE_RETRIES) {
      config.probeConfig.retries = parseInt(process.env.DICOM_PROBE_RETRIES, 10);
    }
    if (process.env.DICOM_PROBE_BACKOFF_MS) {
      config.probeConfig.backoffMs = parseInt(process.env.DICOM_PROBE_BACKOFF_MS, 10);
    }
    if (process.env.DICOM_DOWN_THRESHOLD) {
      config.probeConfig.downThreshold = parseInt(process.env.DICOM_DOWN_THRESHOLD, 10);
    }
    if (process.env.DICOM_UP_THRESHOLD) {
      config.probeConfig.upThreshold = parseInt(process.env.DICOM_UP_THRESHOLD, 10);
    }
  }

  // 告警配置覆盖
  if (config.alertConfig) {
    if (process.env.DICOM_ALERT_SUPPRESSION_MS) {
      config.alertConfig.suppressionWindowMs = parseInt(process.env.DICOM_ALERT_SUPPRESSION_MS, 10);
    }
  }

  // 健康检查端口覆盖
  if (process.env.DICOM_HEALTH_CHECK_PORT) {
    config.healthCheckPort = parseInt(process.env.DICOM_HEALTH_CHECK_PORT, 10);
  }

  return config;
}

/**
 * 验证配置对象
 * @param config - 待验证的配置
 * @returns 验证是否通过
 */
export function validateConfig(config: DicomConfig): boolean {
  if (!config) {
    return false;
  }

  // 验证节点列表
  if (!Array.isArray(config.nodes) || config.nodes.length === 0) {
    console.error('验证失败：节点列表为空或不存在');
    return false;
  }

  // 验证每个节点
  for (const node of config.nodes) {
    if (!isValidNode(node)) {
      return false;
    }
  }

  // 验证探测配置
  if (config.probeConfig) {
    if (typeof config.probeConfig.timeout !== 'number' || config.probeConfig.timeout <= 0) {
      console.error('验证失败：probeConfig.timeout 必须为正数');
      return false;
    }
    if (typeof config.probeConfig.retries !== 'number' || config.probeConfig.retries < 0) {
      console.error('验证失败：probeConfig.retries 必须为非负数');
      return false;
    }
  }

  return true;
}

/**
 * 验证单个节点配置
 */
function isValidNode(node: DicomNode): boolean {
  const requiredFields: (keyof DicomNode)[] = ['id', 'name', 'aeTitle'];

  for (const field of requiredFields) {
    if (!node[field]) {
      console.error(`验证失败：节点缺少必填字段 ${field}：${JSON.stringify(node)}`);
      return false;
    }
  }

  // 端口应该是正数
  if (node.port !== undefined && (typeof node.port !== 'number' || node.port <= 0)) {
    console.error(`验证失败：节点端口必须为正数 ${node.id}`);
    return false;
  }

  // 探测间隔应该是正数
  if (node.probeIntervalMs !== undefined && (typeof node.probeIntervalMs !== 'number' || node.probeIntervalMs <= 0)) {
    console.error(`验证失败：节点探测间隔必须为正数 ${node.id}`);
    return false;
  }

  return true;
}

/**
 * 获取默认配置（用于生成示例配置）
 */
export function getDefaultConfig(): DicomConfig {
  const defaultProbeConfig: ProbeConfig = {
    timeout: 5000,
    retries: 3,
    backoffMs: 5000,
    downThreshold: 3,
    upThreshold: 3
  };

  const defaultAlertConfig: AlertConfig = {
    downDurationThresholdMs: 30000,
    suppressionWindowMs: 30000
  };

  return {
    nodes: [],
    probeConfig: defaultProbeConfig,
    alertConfig: defaultAlertConfig
  };
}