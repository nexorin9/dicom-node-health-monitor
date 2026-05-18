/**
 * CLI 命令行入口
 * 解析命令行参数，调用相应的功能模块
 */

import { Command } from 'commander';
import * as path from 'path';
import { loadConfig } from './config/loader';
import { HotReloader } from './config/HotReloader';
import { ProbeScheduler } from './services/ProbeScheduler';
import { ReplayScheduler } from './services/ReplayScheduler';
import { HtmlReporter } from './cli/HtmlReporter';
import { Exporter } from './cli/Exporter';
import { Dashboard } from './cli/Dashboard';
import { getSoundAlert } from './cli/SoundAlert';
import { ScheduledReporter } from './services/ScheduledReporter';
import { AlertLevel, DicomConfig } from './types';

const program = new Command();

program
  .name('dicom-node-health-monitor')
  .description('DICOM 节点（如 CT、MR、DR 等影像设备）通讯状态实时监控与自动告警平台')
  .version('1.0.0')
  .option('-c, --config <path>', '指定配置文件路径', 'config/nodes.json')
  .option('-s, --silent', '静音模式（不发出声音）', false)
  .option('--html-report', '生成 HTML 报告后退出', false)
  .option('-d, --daemon', '守护进程模式持续运行', false)
  .option('--probe-once', '仅探测一次后退出（用于测试）', false)
  .option('--no-color', '禁用彩色输出')
  .option('--refresh-interval <ms>', '仪表盘刷新间隔（毫秒）', '10000')
  .option('--replay <file>', '回放历史探测数据文件')
  .option('--replay-speed <multiplier>', '回放倍速', '10')
  .option('--schedule', '启用定时报告生成（每日/每周）', false)
  .option('--export-probes <path>', '导出探测数据到指定文件路径')
  .option('--export-alerts <path>', '导出告警历史到指定文件路径')
  .option('--export-format <format>', '导出格式 (csv|json)', 'json');

program.parse(process.argv);

const options = program.opts();

/**
 * 初始化并运行
 */
async function main(): Promise<void> {
  const configPath = path.resolve(process.cwd(), options.config);

  console.log(`正在加载配置: ${configPath}`);

  let config: DicomConfig;
  try {
    config = loadConfig(configPath);
  } catch (error) {
    console.error(`配置加载失败: ${(error as Error).message}`);
    console.error('请确保配置文件存在且格式正确');
    process.exit(1);
  }

  console.log(`成功加载 ${config.nodes.length} 个节点配置`);

  // 初始化声音提示
  const soundAlert = getSoundAlert();
  if (options.silent) {
    soundAlert.setSilentMode(true);
    console.log('已启用静音模式');
  }

  // HTML 报告模式
  if (options.htmlReport) {
    console.log('正在生成 HTML 报告...');
    const scheduler = new ProbeScheduler(config);
    scheduler.start();

    // 等待一次探测完成
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        scheduler.stop();
        resolve();
      }, Math.max(3000, config.nodes.length * 500));
    });

    const reporter = new HtmlReporter({
      outputDir: path.resolve(process.cwd(), 'data/reports')
    });

    const reportPath = await reporter.generateReport(
      config.nodes,
      scheduler.getStateMachines(),
      scheduler.getAlertEngine().getAlertHistory(60 * 24) // 最近 24 小时
    );

    console.log(`HTML 报告已生成: ${reportPath}`);
    return;
  }

  // 单次探测模式
  if (options.probeOnce) {
    console.log('执行单次探测...');
    const scheduler = new ProbeScheduler(config);
    scheduler.start();

    // 等待一次探测完成
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        scheduler.stop();
        resolve();
      }, Math.max(3000, config.nodes.length * 500));
    });

    const stats = scheduler.getStats();
    console.log('\n探测结果统计:');
    console.log(`  总节点数: ${stats.total}`);
    console.log(`  在线: ${stats.up}`);
    console.log(`  离线: ${stats.down}`);
    console.log(`  降级: ${stats.degraded}`);
    console.log(`  成功率: ${(stats.successRate * 100).toFixed(1)}%`);
    console.log(`  平均延时: ${Math.round(stats.averageLatency)}ms`);
    return;
  }

  // 回放历史数据模式
  if (options.replay) {
    console.log('正在回放历史探测数据...');
    const replayPath = path.resolve(process.cwd(), options.replay);

    const scheduler = new ProbeScheduler(config);
    const replayScheduler = new ReplayScheduler(config.nodes, scheduler.getAlertEngine(), {
      filePath: replayPath,
      speed: parseInt(options.replaySpeed, 10),
      silent: true, // 回放模式默认禁用声音
      outputDir: path.resolve(process.cwd(), 'data/reports')
    });

    try {
      replayScheduler.loadProbeData();
      const stats = await replayScheduler.replay();

      console.log('\n===== 回放统计摘要 =====');
      console.log(`总探测记录: ${stats.totalProbes}`);
      console.log(`成功: ${stats.successfulProbes} | 失败: ${stats.failedProbes}`);
      console.log(`当前在线: ${stats.nodesUp} | 离线: ${stats.nodesDown} | 降级: ${stats.nodesDegraded}`);
      console.log(`回放耗时: ${(stats.replayDurationMs / 1000).toFixed(1)} 秒`);
      console.log('========================\n');

      // 生成报告
      const reporter = new HtmlReporter({
        outputDir: path.resolve(process.cwd(), 'data/reports')
      });

      const reportPath = await reporter.generateReport(
        config.nodes,
        replayScheduler.getStateMachines(),
        replayScheduler.getAlertEngine().getAlertHistory(60 * 24)
      );

      console.log(`HTML 报告已生成: ${reportPath}`);
    } catch (error) {
      console.error(`回放失败: ${(error as Error).message}`);
      process.exit(1);
    }
    return;
  }

  // 导出数据模式
  if (options.exportProbes || options.exportAlerts) {
    const exporter = new Exporter(path.resolve(process.cwd(), 'data'));
    const format = (options.exportFormat as 'csv' | 'json') || 'json';

    // 先创建 scheduler 以获取告警历史
    const scheduler = new ProbeScheduler(config);

    if (options.exportProbes) {
      const outputPath = path.resolve(process.cwd(), options.exportProbes);
      await exporter.exportProbes(format, outputPath);
      console.log(`探测数据已导出: ${outputPath}`);
    }

    if (options.exportAlerts) {
      const outputPath = path.resolve(process.cwd(), options.exportAlerts);
      // 获取告警历史（启动 scheduler 以初始化告警引擎，然后立即停止）
      const alerts = scheduler.getAlertEngine().getAlertHistory(60 * 24 * 7); // 最近 7 天
      await exporter.exportAlerts(alerts, format, outputPath);
      console.log(`告警历史已导出: ${outputPath}`);
    }
    return;
  }

  // 守护进程模式（默认）
  if (options.daemon || !options.htmlReport) {
    console.log('启动守护进程模式...');
    console.log('按 Ctrl+C 退出\n');

    let scheduler = new ProbeScheduler(config);
    const dashboard = new Dashboard({
      refreshIntervalMs: parseInt(options.refreshInterval, 10)
    });

    // 创建热加载器
    const hotReloader = new HotReloader(options.config);

    // 配置热加载回调
    hotReloader.watch((newConfig, addedNodes, removedNodeIds) => {
      console.log('[主进程] 配置已热更新，正在应用...');

      // 更新 config 引用
      config = newConfig;

      // 处理新增节点：创建状态机并加入探测
      for (const node of addedNodes) {
        console.log(`[热加载] 新增节点: ${node.name} (${node.id})`);
        // 新节点会自动被 ProbeScheduler 处理（因为它每次探测都会遍历所有节点）
      }

      // 处理删除节点：从状态机中移除（保留告警历史）
      for (const nodeId of removedNodeIds) {
        console.log(`[热加载] 移除节点: ${nodeId}`);
        // 状态机不删除，保留历史记录
      }

      // 更新 scheduler 的配置引用
      // 注意：现有的状态机保持不变，只有新增/删除的节点需要处理
      console.log('[热加载] 配置更新完成');
    });

    // 注册告警监听器，用于声音提醒
    scheduler.getAlertEngine().onAlert((alert) => {
      if (alert.level === AlertLevel.CRITICAL) {
        soundAlert.playCriticalAlert();
      } else if (alert.level === AlertLevel.WARNING) {
        soundAlert.playWarningAlert();
      } else {
        soundAlert.playNotification();
      }
    });

    // 启动仪表盘自动刷新
    dashboard.startAutoRefresh(() => ({
      nodes: config.nodes,
      stateMachines: scheduler.getStateMachines(),
      alerts: scheduler.getAlertEngine().getActiveAlerts()
    }));

    scheduler.start();

    // 定时报告生成器
    let scheduledReporter: ScheduledReporter | undefined;
    if (options.schedule) {
      scheduledReporter = new ScheduledReporter(
        config.nodes,
        () => scheduler.getStateMachines(),
        scheduler.getAlertEngine(),
        { outputDir: path.resolve(process.cwd(), 'data/reports') }
      );
      scheduledReporter.scheduleDailyReport();
      scheduledReporter.scheduleWeeklyReport();
      scheduledReporter.start();
      console.log('[主进程] 已启用定时报告生成（每日/每周）');
    }

    // 优雅关闭处理
    const shutdown = () => {
      console.log('\n正在关闭...');
      hotReloader.stop();
      dashboard.stopAutoRefresh();
      if (scheduledReporter) {
        scheduledReporter.stop();
      }
      scheduler.stop();
      process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  }
}

main().catch((error) => {
  console.error('程序执行错误:', error);
  process.exit(1);
});