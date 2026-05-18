# 影像设备通讯异常自愈与技师预警系统

DICOM 节点（如 CT、MR、DR 等影像设备）通讯状态实时监控与自动告警平台。

## 项目概述

在医院影像科环境中，DICOM 节点（CT/MR/DR）的通讯状态直接关系到患者检查的顺畅进行。本工具监控 DICOM 节点通讯状态，在检测到节点脱机时自动触发重试机制（3次，指数退避），并在指定时间内向技师发送即时告警（终端颜色+声音提示），输出 Rich CLI 实时大屏显示设备健康状态和告警历史，支持 HTML 报告导出。

## 核心功能

- **实时监控**：对 DICOM 节点（CT/MR/DR）进行周期性探测
- **自动重试**：节点脱机时自动触发重试机制（3次，指数退避：5s → 10s → 20s）
- **即时告警**：终端颜色+声音提示，CRITICAL 告警急促蜂鸣
- **Rich CLI 大屏**：彩色实时显示所有节点健康状态表格
- **HTML 报告**：导出包含节点状态概览、告警历史图表、故障统计的报告
- **历史回放**：支持加载历史数据进行回放分析
- **节点分组**：支持按设备群组筛选和分组级告警阈值
- **Webhooks**：支持企业微信/钉钉机器人告警推送

## 技术栈

- TypeScript / Node.js
- Commander（CLI 入口）
- Chalk（彩色输出）
- Winston（日志轮转）
- Express + prom-client（Prometheus metrics）
- Chart.js（HTML 报告图表）
- Jest（单元测试）

## 目录结构

```
dicom-node-health-monitor/
├── config/              # 配置文件目录
│   └── nodes.json.example
├── data/                # 数据目录
│   └── probes.jsonl     # 探测日志
├── src/
│   ├── cli/             # CLI 相关模块
│   ├── config/          # 配置加载器
│   ├── models/          # 状态机
│   ├── services/        # 核心服务
│   ├── types/           # 类型定义
│   ├── utils/           # 工具函数
│   └── index.ts         # CLI 入口
├── tests/                # 测试文件
├── scripts/              # 辅助脚本
└── README.md
```

## 快速开始

### 安装依赖

```bash
npm install
```

### 配置节点

编辑 `config/nodes.json.example`，添加需要监控的 DICOM 节点：

```json
{
  "nodes": [
    {
      "id": "ct_a",
      "name": "CT_A",
      "hostname": "192.168.1.101",
      "port": 11112,
      "aeTitle": "CT_A",
      "probeIntervalMs": 30000,
      "simulateMode": "NORMAL"
    }
  ],
  "probeConfig": {
    "timeout": 5000,
    "retries": 3,
    "backoffMs": 5000
  }
}
```

### 启动监控

```bash
# 守护进程模式
npx ts-node src/index.ts --config config/nodes.json --daemon

# 一次性探测
npx ts-node src/index.ts --config config/nodes.json --probe-once

# 生成 HTML 报告
npx ts-node src/index.ts --config config/nodes.json --html-report
```

### 命令行参数

- `--config <path>`：指定配置文件路径
- `--daemon`：守护进程模式持续运行
- `--silent`：静音模式（不发出声音）
- `--html-report`：生成 HTML 报告后退出
- `--probe-once`：仅探测一次后退出
- `--replay <file>`：回放历史数据文件
- `--http-port <port>`：启用 HTTP 服务器端口

## ASCII 演示截图

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                     DICOM 节点健康监控大屏                    2026-05-19 10:30 ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 节点名    │ AE Title  │ 状态  │ 失败 │ 最后探测      │ 延时   │ 健康度 │     ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ CT_A      │ CT_A      │   ↑   │  0   │ 10:30:05     │  85ms  │  92   │优秀  ║
║ CT_B      │ CT_B      │   ↓   │  3   │ 10:29:58     │  ---   │  35   │危险  ║
║ MR_A      │ MR_A      │   ↑   │  0   │ 10:30:02     │ 120ms  │  88   │良好  ║
║ MR_B      │ MR_B      │   ~   │  1   │ 10:30:03     │ 150ms  │  75   │一般  ║
║ DR_A      │ DR_A      │   ↑   │  0   │ 10:30:04     │  60ms  │  95   │优秀  ║
║ DR_B      │ DR_B      │   ↑   │  0   │ 10:30:01     │  72ms  │  91   │优秀  ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ [告警列表]                                                [统计]              ║
║ 10:29:55 [CRITICAL] CT_B 已离线 3 次探测失败              总节点: 6          ║
║ 10:28:30 [WARNING]  MR_B 探测降级                         在线:  4          ║
║                                                          离线:  1          ║
║                                                          降级:  1          ║
║                                                          成功率: 83.3%     ║
║                                                          平均延时: 97ms    ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ [延时趋势 - CT_A]                     排序:健康度↓ | 筛选:全部 | Q:退出      ║
║ 100ms ┤        ╭─╮                                                      ║
║  75ms ┤   ╭──╮╯   ╰──╮                                                     ║
║  50ms ┤──╯          ╰──────╮                                               ║
║      └──────────────────────────────────────────────────────────→         ║
║       -10   -8    -6    -4    -2    0 (min ago)                            ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

### 快捷键说明

| 键   | 功能 |
|------|------|
| `T`  | 切换趋势图节点 |
| `G`  | 切换分组筛选 |
| `S`  | 切换排序方式（名称/状态/健康度/延时） |
| `A`  | 确认所有告警 |
| `H`  | 显示帮助 |
| `Q`  | 退出程序 |

## 故障排查 FAQ

### Q1: 节点一直显示 DOWN 但实际设备正常？

**可能原因**：
- 网络不通：检查防火墙是否开放 DICOM 端口（默认 11112）
- AE Title 配置错误：确认节点配置的 AE Title 与设备一致
- 探测超时过短：增加 `probeConfig.timeout` 值（默认 5000ms）

**解决方法**：
```bash
# 测试网络连通性
telnet <节点IP> 11112

# 使用 probe-once 单独测试节点
npx ts-node src/index.ts --config config/nodes.json --probe-once
```

### Q2: 告警没有声音？

**可能原因**：
- 系统终端不支持蜂鸣（Windows WSL 或某些远程终端）
- 使用了 `--silent` 参数

**解决方法**：
```bash
# 确保未使用静音模式
npx ts-node src/index.ts --config config/nodes.json --daemon

# Windows 可尝试启用终端蜂鸣
# 控制面板 → 声音 → 启用系统提示音
```

### Q3: 如何查看详细日志？

**可能原因**：
- 需要排查探测失败原因
- 需要分析告警触发历史

**解决方法**：
```bash
# 查看探测日志
cat logs/probe.log

# 查看告警日志
cat logs/alert.log

# 查看应用日志（包含错误堆栈）
cat logs/app.log
```

### Q4: Docker 容器部署后无法访问？

**可能原因**：
- 端口未映射
- 网络模式不正确

**解决方法**：
```yaml
# docker-compose.yml 检查
services:
  dicom-monitor:
    ports:
      - "8080:8080"  # HTTP 端口映射
    network_mode: "host"  # 或使用 bridge 并确保端口开放
```

### Q5: 配置文件热加载不生效？

**可能原因**：
- 配置文件格式错误（JSON 解析失败）
- 文件权限问题

**解决方法**：
```bash
# 验证 JSON 格式
cat config/nodes.json | python -m json.tool

# 检查文件权限
ls -la config/nodes.json
```

### Q6: 如何连接真实 DICOM 设备？

**可能原因**：
- 当前默认使用模拟探测

**解决方法**：
```bash
# 1. 安装 dicom-parser
npm install dicom-parser

# 2. 创建 .env 配置真实连接
echo "USE_REAL_DICOM=true" > .env

# 3. 配置真实节点信息
# 编辑 config/nodes.json，设置 simulateMode: "NONE"
```

### Q7: Prometheus 指标不显示？

**可能原因**：
- HTTP 服务器未启动
- 防火墙阻止 8080 端口

**解决方法**：
```bash
# 启动时指定 HTTP 端口
npx ts-node src/index.ts --config config/nodes.json --http-port 8080 --daemon

# 验证端点
curl http://localhost:8080/metrics
```

## License

MIT

---

## 支持作者

如果您觉得这个项目对您有帮助，欢迎打赏支持！
Wechat:gdgdmp
![Buy Me a Coffee](buymeacoffee.png)

**Buy me a coffee (crypto)**

| 币种 | 地址 |
|------|------|
| BTC | `bc1qc0f5tv577z7yt59tw8sqaq3tey98xehy32frzd` |
| ETH / USDT | `0x3b7b6c47491e4778157f0756102f134d05070704` |
| SOL | `6Xuk373zc6x6XWcAAuqvbWW92zabJdCmN3CSwpsVM6sd` |