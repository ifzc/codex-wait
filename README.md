# codex-wait

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

每天有多少时间在等 Codex？`codex-wait` 从本机会话日志统计各天的任务耗时、完成轮次和平均首响，还能按需显示 Token 用量，或导出 CSV 和 JSON。使用 Node.js 18 及以上版本，无需安装运行时依赖。

[下载与校验文件](https://github.com/ifzc/codex-wait/releases) · [统计实现](./src/report.js) · [测试样例](./test/fixtures/codex-home)

## 快速开始

从 GitHub Release 安装，然后查看最近 7 个自然日的统计。

```sh
npm install -g https://github.com/ifzc/codex-wait/releases/latest/download/codex-wait.tgz
codex-wait --help
codex-wait --days 7
```

默认从 `~/.codex` 读取，设置 `CODEX_HOME` 可更换位置。命令行参数 `--codex-home` 优先级最高。目录下应有 `sessions` 或 `archived_sessions` 子目录。

### 先用示例数据试跑

在仓库根目录执行下面的命令即可，无需全局安装，也不会扫描个人会话目录。

```sh
node ./bin/codex-wait.js --codex-home ./test/fixtures/codex-home --all --timezone Asia/Shanghai
```

| 日期 | 等待总时长 | 涉及轮次 | 已完成 |
| --- | ---: | ---: | ---: |
| 2026-08-24 | 30 秒 | 1 | 0 |
| 2026-08-25 | 3 分钟 | 2 | 2 |

样例中有一轮跨越午夜，因此两天都计入了该轮的等待时间。汇总时按轮次去重，合计 **2 轮，3 分 30 秒**。多个任务并行时会分别累计耗时，例如同时运行两个 10 分钟的任务会计入 20 分钟。

## 常用命令

```powershell
# 最近 7 天（默认）
codex-wait

# 今天，包含当前仍在执行的任务
codex-wait --today --include-active

# 最近 30 天
codex-wait --days 30

# 可选显示 Token（归档历史可能不完整）
codex-wait --days 30 --token

# 包含 Codex 定时任务
codex-wait --days 30 --include-automations

# 指定自然日范围和时区
codex-wait --since 2026-08-01 --until 2026-08-31 --timezone Asia/Shanghai

# 逐任务明细（不会显示对话正文）
codex-wait --days 7 --details

# 机器可读格式
codex-wait --all --json > codex-wait.json
codex-wait --days 30 --csv > codex-wait.csv

# 使用其他 Codex 数据目录
codex-wait --codex-home D:\path\to\.codex
```

JSON 输出包含毫秒级原始数值、逐日汇总、逐任务元数据和扫描诊断信息。CSV 输出一行对应一个自然日。

导出的 JSON 包含文件路径、会话和轮次标识等元数据。公开分享前请检查这些字段，反馈统计问题时建议使用脱敏后的最小样例。

## 统计口径

- 一轮等待从 `task_started` 开始，到 `task_complete` 结束。
- 优先使用完成事件的 `duration_ms`，缺失时根据可用的起止时间计算。
- 默认排除 `thread_source=automation` 的 Codex 定时任务；使用 `--include-automations` 可计入。
- 跨午夜任务会按指定时区切分到各自然日。
- 默认不计入尚未完成的任务；传入 `--include-active` 后会计到命令运行时刻。
- 启用 `--token` 时，进行中或中断任务已经产生的 Token 仍会计入；`--include-active` 只控制等待时长。
- 只有未归档且最近 30 分钟仍有事件的未完成任务才判定为“进行中”；历史未闭合记录会被忽略。
- 工具在本地逐行筛选事件，报表不展示提示词、回复正文或工具输入输出。
- Token 默认不解析、不显示。显式传入 `--token` 后，才会根据相邻 `token_count.total_token_usage` 累计快照的增量，按事件实际发生的自然日统计输入、缓存输入、输出、推理输出和总量；累计值缺失时才回退到 `last_token_usage`。原有 `--tokens` 仍作为兼容别名可用。

缓存输入 Token 是输入 Token 的子集，推理输出 Token 是输出 Token 的子集，不能把这些字段再次加到总量中。
Token 是可选实验统计，归档会话的用量事件可能不完整，结果仅供参考。表格中百万级 Token 使用 `M`，达到一亿时同时显示两种单位，例如 `350.04M（3.50亿）`；启用 Token 后，JSON 和 CSV 保留原始整数。

这里的“等待”是墙钟时间，不是模型纯推理时间。若任务执行期间 Codex 等待用户确认或用户追加输入，这段时间也会包含在内。

## 日期口径

- 所有日期都按 `--timezone` 指定的 IANA 时区计算，默认使用系统时区。
- `--today` 是所选时区的今天。
- `--days N` 包含今天，例如 `--days 7` 是今天及之前 6 个自然日。
- `--since` 和 `--until` 都包含指定当天；`--since` 单独使用时默认截止今天。
- `--until` 单独使用时从本地最早记录统计到指定日期。
- `--all` 统计本地保存的全部会话历史。
- 等待时长跨午夜时会切分到两个自然日；启用 Token 后，按每条用量事件实际发生的日期归属。

## 开发与验证

```sh
npm test
node ./bin/codex-wait.js --help
```

[日志解析器](./src/logs.js) 逐行扫描 JSONL 文件，[统计模块](./src/report.js) 负责日期切分与聚合，[输出模块](./src/format.js) 生成展示结果。修改时间或 Token 统计时，请在 [test](./test) 中补上对应的边界样例。

发布维护者可以参考 [Release 工作流](./.github/workflows/release.yml)。推送 `v*` 标签时，工作流先核对标签与 `package.json` 版本，再执行测试并生成 GitHub Release 安装包和校验文件。

## 开源协议

采用 [MIT 许可证](./LICENSE)。
