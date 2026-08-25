import { CliUsageError, HELP_TEXT, parseArgs } from "./args.js";
import { formatCsv, formatJson, formatTable } from "./format.js";
import { readCodexTurns, resolveCodexHome } from "./logs.js";
import { buildReport } from "./report.js";

const VERSION = "0.1.0";

export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const environment = io.environment ?? process.env;
  const nowMs = io.nowMs ?? Date.now();

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof CliUsageError) {
      stderr.write(`错误：${error.message}\n使用 --help 查看用法。\n`);
      return 2;
    }
    throw error;
  }

  if (options.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (options.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }

  try {
    const codexHome = resolveCodexHome(options.codexHome, environment);
    const { diagnostics, turns } = await readCodexTurns(codexHome, {
      includeTokens: options.tokens,
      nowMs,
    });
    const report = buildReport(turns, options, nowMs);
    report.source = {
      codexHome,
      fileErrors: diagnostics.fileErrors,
      filesScanned: diagnostics.filesScanned,
      invalidLines: diagnostics.invalidLines,
      matchedEvents: diagnostics.matchedEvents,
    };

    const output =
      options.format === "json"
        ? formatJson(report)
        : options.format === "csv"
          ? formatCsv(report)
          : formatTable(report, options.details);
    stdout.write(`${output}\n`);

    if (diagnostics.fileErrors.length > 0 && options.format === "table") {
      stderr.write(`警告：${diagnostics.fileErrors.length} 个会话文件读取失败，结果可能不完整。\n`);
    }
    return 0;
  } catch (error) {
    stderr.write(`错误：${error.message}\n`);
    return 1;
  }
}
