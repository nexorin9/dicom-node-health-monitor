/**
 * 结构化日志工具
 * 使用 winston 实现日志轮转和分级输出
 */

import winston from 'winston';
import * as path from 'path';

// 日志目录
const logDir = path.resolve(process.cwd(), 'logs');

// 确保日志目录存在
import * as fs from 'fs';
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// 自定义格式：JSON 包含时间戳、级别、节点ID、消息
const jsonFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.json()
);

// 创建不同的 logger 实例用于不同用途
export const appLogger = winston.createLogger({
  level: 'info',
  format: jsonFormat,
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'app.log'),
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
      tailable: true
    }),
    new winston.transports.File({
      level: 'error',
      filename: path.join(logDir, 'error.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    })
  ]
});

export const probeLogger = winston.createLogger({
  level: 'info',
  format: jsonFormat,
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'probe.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    })
  ]
});

export const alertLogger = winston.createLogger({
  level: 'info',
  format: jsonFormat,
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'alert.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    })
  ]
});

/**
 * 探测日志记录
 */
export function logProbe(nodeId: string, success: boolean, latencyMs: number, errorMessage?: string): void {
  probeLogger.info('Probe result', {
    nodeId,
    success,
    latencyMs,
    errorMessage,
    type: 'probe'
  });
}

/**
 * 告警日志记录
 */
export function logAlert(nodeId: string, nodeName: string, level: string, message: string, acknowledged: boolean = false, escalated: boolean = false): void {
  alertLogger.info('Alert', {
    nodeId,
    nodeName,
    level,
    message,
    acknowledged,
    escalated,
    type: 'alert'
  });
}

/**
 * 应用日志记录
 */
export function logInfo(message: string, meta?: Record<string, unknown>): void {
  appLogger.info(message, { type: 'app', ...meta });
}

export function logWarn(message: string, meta?: Record<string, unknown>): void {
  appLogger.warn(message, { type: 'app', ...meta });
}

export function logError(message: string, error?: Error, meta?: Record<string, unknown>): void {
  appLogger.error(message, {
    type: 'app',
    error: error?.message,
    stack: error?.stack,
    ...meta
  });
}

/**
 * 状态变化日志
 */
export function logStatusChange(nodeId: string, nodeName: string, oldStatus: string, newStatus: string): void {
  appLogger.info('Status change', {
    nodeId,
    nodeName,
    oldStatus,
    newStatus,
    type: 'status_change'
  });
}

// 导出 winston 实例供高级用法
export { appLogger as logger };

export default {
  logProbe,
  logAlert,
  logInfo,
  logWarn,
  logError,
  logStatusChange,
  logger: appLogger
};