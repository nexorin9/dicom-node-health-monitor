/**
 * Webhook 告警推送服务
 * 支持企业微信/钉钉机器人格式
 */

import { Alert, AlertLevel } from '../types';

export interface WebhookMessage {
  msgtype: string;
  text?: {
    content: string;
  };
  markdown?: {
    content: string;
  };
}

export interface WebhookResult {
  success: boolean;
  statusCode?: number;
  errorMessage?: string;
}

export class WebhookPusher {
  private retryAttempts: number;
  private retryDelayMs: number;

  constructor(retryAttempts: number = 3, retryDelayMs: number = 1000) {
    this.retryAttempts = retryAttempts;
    this.retryDelayMs = retryDelayMs;
  }

  /**
   * 推送告警到 Webhook URL
   * 支持企业微信和钉钉机器人格式
   */
  async pushAlert(alert: Alert, webhookUrl: string): Promise<WebhookResult> {
    const message = this.formatWeChatMessage(alert);

    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        const result = await this.sendRequest(webhookUrl, message);
        if (result.success) {
          return result;
        }
      } catch (error) {
        console.error(`[WEBHOOK] 推送失败 (第 ${attempt}/${this.retryAttempts} 次):`, (error as Error).message);
      }

      if (attempt < this.retryAttempts) {
        await this.delay(this.retryDelayMs * attempt); // 指数退避
      }
    }

    return {
      success: false,
      errorMessage: `推送失败，已重试 ${this.retryAttempts} 次`
    };
  }

  /**
   * 发送 HTTP 请求
   */
  private async sendRequest(url: string, message: WebhookMessage): Promise<WebhookResult> {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(message)
    });

    if (response.ok) {
      return {
        success: true,
        statusCode: response.status
      };
    } else {
      const responseText = await response.text().catch(() => '');
      return {
        success: false,
        statusCode: response.status,
        errorMessage: `HTTP ${response.status}: ${responseText}`
      };
    }
  }

  /**
   * 格式化企业微信机器人消息
   */
  private formatWeChatMessage(alert: Alert): WebhookMessage {
    const levelEmoji = this.getLevelEmoji(alert.level);
    const timestamp = new Date(alert.timestamp).toLocaleString('zh-CN', { hour12: false });

    const content = `${levelEmoji} [${alert.level}] DICOM节点告警

节点: ${alert.nodeName}
时间: ${timestamp}
消息: ${alert.message}
${alert.escalated ? '⚠️ 已升级' : ''}
${alert.acknowledged ? '✓ 已确认' : '❗ 未确认'}`;

    return {
      msgtype: 'markdown',
      markdown: {
        content
      }
    };
  }

  /**
   * 格式化钉钉机器人消息
   */
  public formatDingTalkMessage(alert: Alert): WebhookMessage {
    const levelEmoji = this.getLevelEmoji(alert.level);
    const timestamp = new Date(alert.timestamp).toLocaleString('zh-CN', { hour12: false });

    const content = `${levelEmoji} [${alert.level}] DICOM节点告警

> **节点:** ${alert.nodeName}
> **时间:** ${timestamp}
> **消息:** ${alert.message}
> ${alert.escalated ? '> ⚠️ **已升级**' : ''}
> ${alert.acknowledged ? '> ✓ **已确认**' : '> ❗ **未确认**'}`;

    return {
      msgtype: 'markdown',
      markdown: {
        content
      }
    };
  }

  /**
   * 获取告警级别对应的表情
   */
  private getLevelEmoji(level: AlertLevel): string {
    switch (level) {
      case AlertLevel.CRITICAL:
        return '🔴';
      case AlertLevel.WARNING:
        return '🟡';
      case AlertLevel.INFO:
        return '🔵';
      default:
        return '⚪';
    }
  }

  /**
   * 延迟函数
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default WebhookPusher;