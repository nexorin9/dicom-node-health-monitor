# DICOM Node Communication Anomaly Self-Healing and Technician Alert System

Real-time monitoring and automated alerting platform for DICOM node (CT, MR, DR, etc.) communication status.

## Project Overview

In a hospital imaging department environment, the communication status of DICOM nodes (CT/MR/DR) directly affects the smooth progress of patient examinations. This tool monitors DICOM node communication status, automatically triggers a retry mechanism (3 retries, exponential backoff) when a node goes offline, sends immediate alerts to technicians within a specified time frame (terminal color + sound notification), outputs a Rich CLI real-time dashboard displaying device health status and alert history, and supports HTML report export.

## Core Features

- **Real-time Monitoring**: Periodic probing of DICOM nodes (CT/MR/DR)
- **Automatic Retry**: Automatically triggers retry mechanism when a node goes offline (3 retries, exponential backoff: 5s → 10s → 20s)
- **Immediate Alert**: Terminal color + sound notification, CRITICAL alerts trigger urgent beeps
- **Rich CLI Dashboard**: Colorful real-time display of all node health status in a table
- **HTML Report**: Export reports containing node status overview, alert history charts, and fault statistics
- **Historical Replay**: Support loading historical data for replay analysis
- **Node Grouping**: Support filtering by device groups and group-level alert thresholds
- **Webhooks**: Support enterprise WeChat/DingTalk bot alert push

## Tech Stack

- TypeScript / Node.js
- Commander (CLI entry point)
- Chalk (colored output)
- Winston (log rotation)
- Express + prom-client (Prometheus metrics)
- Chart.js (HTML report charts)
- Jest (unit tests)

## Directory Structure

```
dicom-node-health-monitor/
├── config/              # Configuration directory
│   └── nodes.json.example
├── data/                # Data directory
│   └── probes.jsonl     # Probe logs
├── src/
│   ├── cli/             # CLI related modules
│   ├── config/          # Configuration loader
│   ├── models/          # State machine
│   ├── services/        # Core services
│   ├── types/           # Type definitions
│   ├── utils/           # Utility functions
│   └── index.ts         # CLI entry point
├── tests/                # Test files
├── scripts/              # Helper scripts
└── README.md
```

## Quick Start

### Install Dependencies

```bash
npm install
```

### Configure Nodes

Edit `config/nodes.json.example` and add the DICOM nodes to monitor:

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

### Start Monitoring

```bash
# Daemon mode
npx ts-node src/index.ts --config config/nodes.json --daemon

# One-time probe
npx ts-node src/index.ts --config config/nodes.json --probe-once

# Generate HTML report
npx ts-node src/index.ts --config config/nodes.json --html-report
```

### Command Line Arguments

- `--config <path>`: Specify configuration file path
- `--daemon`: Daemon mode for continuous operation
- `--silent`: Silent mode (no sound)
- `--html-report`: Generate HTML report and exit
- `--probe-once`: Probe once and exit
- `--replay <file>`: Replay historical data file
- `--http-port <port>`: Enable HTTP server port

## ASCII Demo Screenshot

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                     DICOM Node Health Monitor Dashboard          2026-05-19 10:30 ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ Node Name │ AE Title │ Status │ Fail │ Last Probe    │ Latency │ Health │ Rating ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ CT_A      │ CT_A      │   ↑   │  0   │ 10:30:05     │  85ms  │  92   │Excellent║
║ CT_B      │ CT_B      │   ↓   │  3   │ 10:29:58     │  ---   │  35   │Danger  ║
║ MR_A      │ MR_A      │   ↑   │  0   │ 10:30:02     │ 120ms  │  88   │Good    ║
║ MR_B      │ MR_B      │   ~   │  1   │ 10:30:03     │ 150ms  │  75   │Fair    ║
║ DR_A      │ DR_A      │   ↑   │  0   │ 10:30:04     │  60ms  │  95   │Excellent║
║ DR_B      │ DR_B      │   ↑   │  0   │ 10:30:01     │  72ms  │  91   │Excellent║
╠══════════════════════════════════════════════════════════════════════════════╣
║ [Alert List]                                               [Statistics]           ║
║ 10:29:55 [CRITICAL] CT_B offline - 3 probe failures        Total Nodes: 6        ║
║ 10:28:30 [WARNING]  MR_B probe degraded                   Online:  4            ║
║                                                          Offline:  1           ║
║                                                          Degraded:  1           ║
║                                                          Success Rate: 83.3%    ║
║                                                          Avg Latency: 97ms     ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ [Latency Trend - CT_A]                  Sort:Health↓ | Filter:All | Q:Quit    ║
║ 100ms ┤        ╭─╮                                                      ║
║  75ms ┤   ╭──╮╯   ╰──╮                                                     ║
║  50ms ┤──╯          ╰──────╮                                               ║
║      └──────────────────────────────────────────────────────────→         ║
║       -10   -8    -6    -4    -2    0 (min ago)                            ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

### Keyboard Shortcuts

| Key | Function |
|-----|----------|
| `T`  | Switch trend chart node |
| `G`  | Switch group filter |
| `S`  | Switch sort order (name/status/health/latency) |
| `A`  | Acknowledge all alerts |
| `H`  | Show help |
| `Q`  | Quit program |

## Troubleshooting FAQ

### Q1: Node keeps showing DOWN but the actual device is fine?

**Possible Causes**:
- Network connectivity issue: Check if firewall is open for DICOM port (default 11112)
- AE Title configuration error: Confirm the AE Title in node config matches the device
- Probe timeout too short: Increase `probeConfig.timeout` value (default 5000ms)

**Solutions**:
```bash
# Test network connectivity
telnet <nodeIP> 11112

# Test individual node with probe-once
npx ts-node src/index.ts --config config/nodes.json --probe-once
```

### Q2: No sound from alerts?

**Possible Causes**:
- System terminal doesn't support beep (Windows WSL or some remote terminals)
- Using `--silent` parameter

**Solutions**:
```bash
# Ensure not in silent mode
npx ts-node src/index.ts --config config/nodes.json --daemon

# Windows: Try enabling terminal beep
# Control Panel → Sound → Enable System Sounds
```

### Q3: How to view detailed logs?

**Possible Causes**:
- Need to investigate probe failure reasons
- Need to analyze alert trigger history

**Solutions**:
```bash
# View probe logs
cat logs/probe.log

# View alert logs
cat logs/alert.log

# View application logs (includes error stack traces)
cat logs/app.log
```

### Q4: Cannot access after Docker container deployment?

**Possible Causes**:
- Port not mapped
- Incorrect network mode

**Solutions**:
```yaml
# Check docker-compose.yml
services:
  dicom-monitor:
    ports:
      - "8080:8080"  # HTTP port mapping
    network_mode: "host"  # Or use bridge and ensure port is open
```

### Q5: Configuration hot-reload not taking effect?

**Possible Causes**:
- Configuration file format error (JSON parse failure)
- File permission issue

**Solutions**:
```bash
# Verify JSON format
cat config/nodes.json | python -m json.tool

# Check file permissions
ls -la config/nodes.json
```

### Q6: How to connect to real DICOM devices?

**Possible Causes**:
- Currently using simulated probing by default

**Solutions**:
```bash
# 1. Install dicom-parser
npm install dicom-parser

# 2. Create .env to configure real connection
echo "USE_REAL_DICOM=true" > .env

# 3. Configure real node information
# Edit config/nodes.json, set simulateMode: "NONE"
```

### Q7: Prometheus metrics not displaying?

**Possible Causes**:
- HTTP server not started
- Firewall blocking port 8080

**Solutions**:
```bash
# Specify HTTP port at startup
npx ts-node src/index.ts --config config/nodes.json --http-port 8080 --daemon

# Verify endpoint
curl http://localhost:8080/metrics
```

## License

MIT

---

## Support the Author

If you find this project helpful, feel free to buy me a coffee! ☕

![Buy Me a Coffee](buymeacoffee.png)

**Buy me a coffee (crypto)**

| Chain | Address |
|-------|---------|
| BTC | `bc1qc0f5tv577z7yt59tw8sqaq3tey98xehy32frzd` |
| ETH / USDT | `0x3b7b6c47491e4778157f0756102f134d05070704` |
| SOL | `6Xuk373zc6x6XWcAAuqvbWW92zabJdCmN3CSwpsVM6sd` |
