/**
 * 告警声音提示
 * 使用终端蜂鸣实现声音告警
 */

export type AlertSoundPattern = 'critical' | 'warning' | 'normal' | 'escalated';

/**
 * 声音告警配置
 */
export interface SoundAlertConfig {
  enabled: boolean;
  volume?: number;
}

/**
 * 声音告警类
 * 使用 console.log('\u0007') 或 process.stdout.write('\u0007') 触发终端蜂鸣
 */
export class SoundAlert {
  private config: SoundAlertConfig;
  private silentMode: boolean = false;

  constructor(config: SoundAlertConfig = { enabled: true }) {
    this.config = config;
  }

  /**
   * 设置静音模式
   */
  public setSilentMode(silent: boolean): void {
    this.silentMode = silent;
  }

  /**
   * 获取静音模式状态
   */
  public isSilentMode(): boolean {
    return this.silentMode;
  }

  /**
   * 触发蜂鸣
   * \u0007 是终端的 BEL 字符，用于触发蜂鸣
   */
  private beep(): void {
    if (!this.config.enabled || this.silentMode) {
      return;
    }
    try {
      process.stdout.write('\u0007');
    } catch (error) {
      // 某些环境不支持蜂鸣，静默忽略
    }
  }

  /**
   * 根据告警模式播放声音
   * - critical: 3短声急促beep（紧急告警）
   * - warning: 1次beep（普通警告）
   * - normal: 无声音
   */
  public beepPattern(pattern: AlertSoundPattern): void {
    if (!this.config.enabled || this.silentMode) {
      return;
    }

    switch (pattern) {
      case 'critical':
        // 3短声急促beep
        this.beep();
        setTimeout(() => this.beep(), 150);
        setTimeout(() => this.beep(), 300);
        break;

      case 'escalated':
        // 2长声（升级告警）
        this.beep();
        setTimeout(() => this.beep(), 200);
        break;

      case 'warning':
        // 1次beep
        this.beep();
        break;

      case 'normal':
      default:
        // 无声音
        break;
    }
  }

  /**
   * 播放紧急告警声音（3短声）
   */
  public playCriticalAlert(): void {
    this.beepPattern('critical');
  }

  /**
   * 播放普通警告声音（1次）
   */
  public playWarningAlert(): void {
    this.beepPattern('warning');
  }

  /**
   * 播放通知声音
   */
  public playNotification(): void {
    this.beep();
  }

  /**
   * 播放升级告警声音（2长声，用于护士长/科主任升级通知）
   */
  public playEscalatedAlert(): void {
    this.beepPattern('escalated');
  }

  /**
   * 测试声音功能
   */
  public testSound(): void {
    console.log('Testing sound...');
    console.log('Critical alert (3 beeps):');
    this.beepPattern('critical');

    setTimeout(() => {
      console.log('Warning alert (1 beep):');
      this.beepPattern('warning');
    }, 1000);

    setTimeout(() => {
      console.log('Notification (1 beep):');
      this.beep();
    }, 2000);
  }

  /**
   * 获取配置
   */
  public getConfig(): SoundAlertConfig {
    return { ...this.config };
  }

  /**
   * 更新配置
   */
  public updateConfig(config: Partial<SoundAlertConfig>): void {
    this.config = { ...this.config, ...config };
  }
}

// 导出单例（可选，便于全局使用）
let globalSoundAlert: SoundAlert | null = null;

export function getSoundAlert(config?: SoundAlertConfig): SoundAlert {
  if (!globalSoundAlert) {
    globalSoundAlert = new SoundAlert(config || { enabled: true });
  }
  return globalSoundAlert;
}

export function setGlobalSoundAlert(soundAlert: SoundAlert): void {
  globalSoundAlert = soundAlert;
}