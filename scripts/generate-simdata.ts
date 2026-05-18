/**
 * 模拟数据生成器
 * 用于生成模拟探测数据：模拟连续7天的节点探测记录
 * 包含正常、波动、故障三种模式，支持注入特定故障场景
 *
 * 使用方法：
 *   npx ts-node scripts/generate-simdata.ts --days 7 --output data/probes.jsonl
 *   npx ts-node scripts/generate-simdata.ts --days 7 --inject-fault "CT_A:2024-01-03T09:00:00:2024-01-03T11:00:00"
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseArgs } from 'util';

// DICOM 节点配置
interface DicomNodeConfig {
  id: string;
  name: string;
  simulateMode: 'NORMAL' | 'FLUCTUATING' | 'DOWN';
}

// 故障注入配置
interface FaultInjection {
  nodeId: string;
  startTime: Date;
  endTime: Date;
}

// 模拟节点列表
const DEFAULT_NODES: DicomNodeConfig[] = [
  { id: 'CT_A', name: 'CT扫描仪A', simulateMode: 'NORMAL' },
  { id: 'CT_B', name: 'CT扫描仪B', simulateMode: 'FLUCTUATING' },
  { id: 'MR_A', name: '磁共振A', simulateMode: 'NORMAL' },
  { id: 'MR_B', name: '磁共振B', simulateMode: 'FLUCTUATING' },
  { id: 'DR_A', name: 'DR设备A', simulateMode: 'NORMAL' },
  { id: 'DR_B', name: 'DR设备B', simulateMode: 'DOWN' },
];

// 成功率映射
const SUCCESS_RATES: Record<string, number> = {
  'NORMAL': 0.95,
  'FLUCTUATING': 0.70,
  'DOWN': 0.05,
};

// 延时范围（毫秒）
const MIN_LATENCY_MS = 50;
const MAX_LATENCY_MS = 200;

/**
 * 解析命令行参数
 */
function parseArguments() {
  const { values } = parseArgs({
    options: {
      days: { type: 'string', default: '7' },
      output: { type: 'string', default: 'data/simulated_probes.jsonl' },
      'inject-fault': { type: 'string' },
      'probe-interval': { type: 'string', default: '30000' },
      help: { type: 'boolean', default: false },
    },
  });

  return {
    days: parseInt(values.days as string, 10),
    output: values.output as string,
    injectFaults: parseInjectFaults(values['inject-fault'] as string | undefined),
    probeIntervalMs: parseInt(values['probe-interval'] as string, 10),
    help: values.help as boolean,
  };
}

/**
 * 解析故障注入参数
 * 格式：nodeId:startTime:endTime,nodeId:startTime:endTime
 * 例如：CT_A:2024-01-03T09:00:00:2024-01-03T11:00:00
 */
function parseInjectFaults(faultString?: string): FaultInjection[] {
  if (!faultString) return [];

  const faults: FaultInjection[] = [];
  const entries = faultString.split(',');

  for (const entry of entries) {
    const parts = entry.trim().split(':');
    if (parts.length !== 4) {
      console.warn(`Invalid fault injection format: ${entry}, expected nodeId:startTime:endTime:endTime`);
      continue;
    }

    const [nodeId, startTime, , endTime] = parts;
    faults.push({
      nodeId,
      startTime: new Date(startTime),
      endTime: new Date(endTime),
    });
  }

  return faults;
}

/**
 * 检查指定时间是否在故障注入期间
 */
function isInFaultPeriod(nodeId: string, timestamp: Date, faults: FaultInjection[]): boolean {
  for (const fault of faults) {
    if (fault.nodeId === nodeId && timestamp >= fault.startTime && timestamp <= fault.endTime) {
      return true;
    }
  }
  return false;
}

/**
 * 生成随机延时
 */
function generateLatency(): number {
  return Math.floor(Math.random() * (MAX_LATENCY_MS - MIN_LATENCY_MS + 1)) + MIN_LATENCY_MS;
}

/**
 * 根据成功率生成是否成功
 */
function generateSuccess(successRate: number): boolean {
  return Math.random() < successRate;
}

/**
 * 生成探测结果
 */
function generateProbeResult(
  node: DicomNodeConfig,
  timestamp: Date,
  faults: FaultInjection[]
): object {
  // 检查是否在故障注入期间
  let effectiveMode = node.simulateMode;
  if (isInFaultPeriod(node.id, timestamp, faults)) {
    effectiveMode = 'DOWN';
  }

  const successRate = SUCCESS_RATES[effectiveMode];
  const latencyMs = generateLatency();
  const success = generateSuccess(successRate);

  const result: Record<string, unknown> = {
    nodeId: node.id,
    nodeName: node.name,
    timestamp: timestamp.getTime(),
    dateTime: timestamp.toISOString(),
    success,
    latencyMs,
    simulated: true,
    mode: effectiveMode,
  };

  if (!success) {
    result.errorMessage = generateErrorMessage(effectiveMode);
  }

  return result;
}

/**
 * 生成错误消息
 */
function generateErrorMessage(mode: string): string {
  const errors: Record<string, string[]> = {
    'NORMAL': ['Connection timeout', 'Association rejected', 'No response from remote'],
    'FLUCTUATING': ['Connection unstable', 'Service temporarily unavailable', 'Association aborted'],
    'DOWN': ['Host unreachable', 'Connection refused', 'DICOM service not available'],
  };

  const modeErrors = errors[mode] || errors['NORMAL'];
  return modeErrors[Math.floor(Math.random() * modeErrors.length)];
}

/**
 * 生成模拟数据
 */
function generateSimulatedData(
  nodes: DicomNodeConfig[],
  days: number,
  probeIntervalMs: number,
  faults: FaultInjection[]
): object[] {
  const results: object[] = [];
  const now = new Date();
  const startTime = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const probeIntervalSec = probeIntervalMs / 1000;

  console.log(`Generating simulated data from ${startTime.toISOString()} to ${now.toISOString()}`);
  console.log(`Probe interval: ${probeIntervalMs}ms (${probeIntervalSec}s)`);
  console.log(`Nodes: ${nodes.map(n => n.id).join(', ')}`);

  if (faults.length > 0) {
    console.log('Fault injections:');
    for (const fault of faults) {
      console.log(`  ${fault.nodeId}: ${fault.startTime.toISOString()} - ${fault.endTime.toISOString()}`);
    }
  }

  let currentTime = startTime.getTime();
  const endTime = now.getTime();
  let probeCount = 0;

  while (currentTime <= endTime) {
    const timestamp = new Date(currentTime);

    for (const node of nodes) {
      const result = generateProbeResult(node, timestamp, faults);
      results.push(result);
      probeCount++;
    }

    currentTime += probeIntervalMs;
  }

  console.log(`Generated ${probeCount} probe results (${nodes.length} nodes x ${Math.ceil((endTime - startTime.getTime()) / probeIntervalMs)} probes)`);

  return results;
}

/**
 * 写入 JSONL 文件
 */
function writeJsonlFile(filePath: string, data: object[]): void {
  // 确保目录存在
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const stream = fs.createWriteStream(filePath);
  for (const item of data) {
    stream.write(JSON.stringify(item) + '\n');
  }
  stream.end();

  console.log(`Written ${data.length} records to ${filePath}`);
}

/**
 * 打印使用说明
 */
function printUsage() {
  console.log(`
模拟数据生成器 - DICOM 节点健康监控

用法:
  npx ts-node scripts/generate-simdata.ts [选项]

选项:
  --days <number>              生成模拟数据的天数 (默认: 7)
  --output <path>              输出文件路径 (默认: data/simulated_probes.jsonl)
  --inject-fault <faultspec>   故障注入规格 (格式: nodeId:startTime:endTime)
  --probe-interval <ms>        探测间隔毫秒数 (默认: 30000)
  --help                       显示此帮助信息

故障注入格式:
  --inject-fault "CT_A:2024-01-03T09:00:00:2024-01-03T11:00:00"
  多个故障用逗号分隔:
  --inject-fault "CT_A:2024-01-03T09:00:00:2024-01-03T11:00:00,MR_B:2024-01-05T14:00:00:2024-01-05T16:00:00"

示例:
  # 生成7天模拟数据
  npx ts-node scripts/generate-simdata.ts

  # 生成3天数据，输出到 custom 目录
  npx ts-node scripts/generate-simdata.ts --days 3 --output data/probes-3d.jsonl

  # 注入故障：CT_A 在指定时间段内模拟 DOWN
  npx ts-node scripts/generate-simdata.ts --inject-fault "CT_A:2024-01-03T09:00:00:2024-01-03T11:00:00"

  # 缩短探测间隔到10秒（用于测试）
  npx ts-node scripts/generate-simdata.ts --days 1 --probe-interval 10000
`);
}

/**
 * 主函数
 */
function main() {
  const args = parseArguments();

  if (args.help) {
    printUsage();
    return;
  }

  if (args.days < 1 || args.days > 365) {
    console.error('Error: days must be between 1 and 365');
    process.exit(1);
  }

  if (args.probeIntervalMs < 1000) {
    console.error('Error: probe-interval must be at least 1000ms');
    process.exit(1);
  }

  console.log('=== DICOM 节点模拟数据生成器 ===\n');

  // 生成模拟数据
  const data = generateSimulatedData(
    DEFAULT_NODES,
    args.days,
    args.probeIntervalMs,
    args.injectFaults
  );

  // 写入文件
  writeJsonlFile(args.output, data);

  console.log('\nDone!');
}

main();