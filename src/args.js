const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FORMATS = new Set(["table", "json", "csv"]);

export class CliUsageError extends Error {}

function takeValue(argv, index, option) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new CliUsageError(`${option} 需要一个值`);
  }
  return value;
}

export function isDateKey(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function validateTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
    return timeZone;
  } catch {
    throw new CliUsageError(`无效时区：${timeZone}`);
  }
}

export function parseArgs(argv) {
  const result = {
    all: false,
    codexHome: undefined,
    days: undefined,
    details: false,
    format: "table",
    help: false,
    includeActive: false,
    includeAutomations: false,
    since: undefined,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    today: false,
    tokens: false,
    until: undefined,
    version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--all":
        result.all = true;
        break;
      case "--codex-home":
        result.codexHome = takeValue(argv, index, argument);
        index += 1;
        break;
      case "--days": {
        const raw = takeValue(argv, index, argument);
        const days = Number(raw);
        if (!Number.isInteger(days) || days < 1 || days > 10000) {
          throw new CliUsageError("--days 必须是 1 到 10000 之间的整数");
        }
        result.days = days;
        index += 1;
        break;
      }
      case "--details":
        result.details = true;
        break;
      case "--format":
        result.format = takeValue(argv, index, argument);
        index += 1;
        break;
      case "--help":
      case "-h":
        result.help = true;
        break;
      case "--include-active":
        result.includeActive = true;
        break;
      case "--include-automations":
        result.includeAutomations = true;
        break;
      case "--json":
        result.format = "json";
        break;
      case "--csv":
        result.format = "csv";
        break;
      case "--since":
        result.since = takeValue(argv, index, argument);
        index += 1;
        break;
      case "--timezone":
        result.timeZone = takeValue(argv, index, argument);
        index += 1;
        break;
      case "--today":
        result.today = true;
        break;
      case "--token":
      case "--tokens":
        result.tokens = true;
        break;
      case "--until":
        result.until = takeValue(argv, index, argument);
        index += 1;
        break;
      case "--version":
      case "-V":
        result.version = true;
        break;
      default:
        throw new CliUsageError(`未知参数：${argument}`);
    }
  }

  if (!FORMATS.has(result.format)) {
    throw new CliUsageError("--format 只能是 table、json 或 csv");
  }
  if (result.since && !isDateKey(result.since)) {
    throw new CliUsageError(`无效开始日期：${result.since}`);
  }
  if (result.until && !isDateKey(result.until)) {
    throw new CliUsageError(`无效结束日期：${result.until}`);
  }
  validateTimeZone(result.timeZone);

  const selectors = [
    result.all,
    result.today,
    result.days !== undefined,
    result.since !== undefined || result.until !== undefined,
  ].filter(Boolean).length;
  if (selectors > 1) {
    throw new CliUsageError("--all、--today、--days 与日期范围不能组合使用");
  }
  if (result.since && result.until && result.since > result.until) {
    throw new CliUsageError("--since 不能晚于 --until");
  }

  if (selectors === 0) result.days = 7;
  return result;
}

export const HELP_TEXT = `codex-wait 0.1.0

按自然日统计你等待 Codex 完成任务的墙钟时间。

用法:
  codex-wait [选项]

日期范围:
  --today                 只统计今天
  --days <天数>           统计最近 N 个自然日（默认 7）
  --since <YYYY-MM-DD>    从指定日期开始
  --until <YYYY-MM-DD>    截止到指定日期（含当天）
  --all                   统计全部本地历史

输出与数据:
  --format <格式>         table、json 或 csv（默认 table）
  --json                  等同于 --format json
  --csv                   等同于 --format csv
  --details               表格模式下列出逐任务明细
  --include-active        把尚未完成的任务统计到当前时刻
  --include-automations   把定时任务计入统计（默认排除）
  --token                 显示 Token 用量（归档历史可能不完整）
  --timezone <IANA 时区>  统计时区（默认系统时区）
  --codex-home <路径>     Codex 数据目录（默认 CODEX_HOME 或 ~/.codex）

其他:
  -h, --help              显示帮助
  -V, --version           显示版本

示例:
  codex-wait --today
  codex-wait --days 30
  codex-wait --days 30 --token
  codex-wait --days 30 --include-automations
  codex-wait --since 2026-08-01 --until 2026-08-31 --csv
  codex-wait --all --json > codex-wait.json

日期口径:
  日期按 --timezone 的自然日计算；--days 包含今天。
  --since 和 --until 均含边界；只传 --since 时默认截止今天。
  等待时长跨午夜拆分，Token 按用量事件发生日期归属。
`;
