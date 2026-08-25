function displayWidth(value) {
  return [...String(value)].reduce(
    (width, character) => width + (/[^\u0000-\u00ff]/.test(character) ? 2 : 1),
    0,
  );
}

function pad(value, width) {
  const text = String(value);
  return text + " ".repeat(Math.max(0, width - displayWidth(text)));
}

function table(headers, rows) {
  const widths = headers.map((header, index) =>
    Math.max(displayWidth(header), ...rows.map((row) => displayWidth(row[index] ?? ""))),
  );
  const render = (row) => row.map((value, index) => pad(value ?? "", widths[index])).join("  ").trimEnd();
  return [render(headers), render(widths.map((width) => "-".repeat(width))), ...rows.map(render)].join("\n");
}

export function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "0s";
  if (milliseconds < 1000) return `${Math.round(milliseconds)}ms`;
  let seconds = Math.round(milliseconds / 1000);
  const hours = Math.floor(seconds / 3600);
  seconds -= hours * 3600;
  const minutes = Math.floor(seconds / 60);
  seconds -= minutes * 60;
  const parts = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0) parts.push(`${String(minutes).padStart(hours > 0 ? 2 : 1, "0")}m`);
  parts.push(`${String(seconds).padStart(hours > 0 || minutes > 0 ? 2 : 1, "0")}s`);
  return parts.join(" ");
}

export function formatTokens(value) {
  const tokens = Math.max(0, Math.round(Number(value) || 0));
  if (tokens >= 100_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M（${(tokens / 100_000_000).toFixed(2)}亿）`;
  }
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  return tokens.toLocaleString("en-US");
}

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function formatCsv(report) {
  const fields = [
    "date",
    "wait_ms",
    "turns",
    "started",
    "completed",
    "active",
    "average_ms",
    "longest_ms",
    "first_response_average_ms",
    ...(report.tokensEnabled
      ? [
          "input_tokens",
          "cached_input_tokens",
          "output_tokens",
          "reasoning_output_tokens",
          "total_tokens",
        ]
      : []),
  ];
  const rows = report.days.map((day) => [
    day.date,
    Math.round(day.waitMs),
    day.turns,
    day.started,
    day.completed,
    day.active,
    Math.round(day.averageMs),
    Math.round(day.longestMs),
    day.firstResponseAverageMs === null ? "" : Math.round(day.firstResponseAverageMs),
    ...(report.tokensEnabled
      ? [
          day.tokens.inputTokens,
          day.tokens.cachedInputTokens,
          day.tokens.outputTokens,
          day.tokens.reasoningOutputTokens,
          day.tokens.totalTokens,
        ]
      : []),
  ]);
  return [fields, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

export function formatJson(report) {
  return JSON.stringify(report, null, 2);
}

export function formatTable(report, includeDetails = false) {
  const range = report.range.since
    ? `${report.range.since} 至 ${report.range.until ?? "现在"}`
    : "无数据";
  const lines = [
    `Codex 每日等待时间（${range}，${report.timeZone}）`,
    "",
  ];

  const rows = report.days.map((day) => [
    day.date,
    formatDuration(day.waitMs),
    day.turns,
    day.completed,
    formatDuration(day.averageMs),
    formatDuration(day.longestMs),
    day.firstResponseAverageMs === null ? "-" : formatDuration(day.firstResponseAverageMs),
  ]);
  lines.push(
    table(
      ["日期", "等待总时长", "涉及轮次", "已完成", "平均等待", "最长连续", "平均首响"],
      rows,
    ),
  );
  if (report.tokensEnabled) {
    const tokenRows = report.days.map((day) => [
      day.date,
      formatTokens(day.tokens.inputTokens),
      formatTokens(day.tokens.cachedInputTokens),
      formatTokens(day.tokens.outputTokens),
      formatTokens(day.tokens.reasoningOutputTokens),
      formatTokens(day.tokens.totalTokens),
    ]);
    lines.push("", "Token 用量（可选实验统计；M=百万，1亿=100M）");
    lines.push(table(["日期", "输入", "缓存输入", "输出", "推理输出", "总计"], tokenRows));
  }
  lines.push("");
  lines.push(
    `合计 ${formatDuration(report.summary.totalWaitMs)} · ${report.summary.totalTurns} 轮 · ` +
      `平均 ${formatDuration(report.summary.averageMs)} · P95 ${formatDuration(report.summary.p95Ms)} · ` +
      `最长 ${formatDuration(report.summary.longestMs)}`,
  );
  if (report.tokensEnabled) {
    lines.push(
      `Token 合计：输入 ${formatTokens(report.summary.tokens.inputTokens)} · ` +
        `缓存输入 ${formatTokens(report.summary.tokens.cachedInputTokens)} · ` +
        `输出 ${formatTokens(report.summary.tokens.outputTokens)} · ` +
        `推理输出 ${formatTokens(report.summary.tokens.reasoningOutputTokens)} · ` +
        `总计 ${formatTokens(report.summary.tokens.totalTokens)}`,
    );
    lines.push("注意：归档会话的 Token 事件可能不完整，此结果仅供参考。");
  }
  if (report.summary.automationExcluded > 0) {
    lines.push(`默认已排除 ${report.summary.automationExcluded} 个定时任务；使用 --include-automations 可计入。`);
  }
  if (report.summary.activeExcluded > 0) {
    lines.push(
      report.tokensEnabled
        ? `另有 ${report.summary.activeExcluded} 个进行中任务的等待时长未计入；其已发生的 Token 已计入，` +
            `使用 --include-active 可计入等待时长。`
        : `另有 ${report.summary.activeExcluded} 个进行中任务未计入；使用 --include-active 可计到当前时刻。`,
    );
  } else if (report.summary.activeIncluded > 0) {
    lines.push(`已计入 ${report.summary.activeIncluded} 个进行中任务，结束时间按当前时刻计算。`);
  }
  if (report.summary.incompleteExcluded > 0) {
    lines.push(`已忽略 ${report.summary.incompleteExcluded} 个没有完成事件的历史中断任务。`);
  }
  if (!report.tokensEnabled) {
    lines.push("Token 用量默认隐藏；使用 --token 可显示（归档历史可能不完整）。");
  }

  if (includeDetails && report.details.length > 0) {
    lines.push("", "任务明细");
    const detailRows = report.details.map((turn) => [
      turn.start.replace("T", " ").replace(".000Z", "Z"),
      turn.status === "active" ? "进行中" : "已完成",
      formatDuration(turn.includedMs),
      turn.firstResponseMs === null ? "-" : formatDuration(turn.firstResponseMs),
      ...(report.tokensEnabled ? [formatTokens(turn.tokens.totalTokens)] : []),
      turn.isAutomation ? "定时任务" : "普通任务",
      turn.turnId,
    ]);
    const headers = [
      "开始时间(UTC)",
      "状态",
      "计入时长",
      "首响",
      ...(report.tokensEnabled ? ["Token"] : []),
      "类型",
      "Turn ID",
    ];
    lines.push(table(headers, detailRows));
  }

  return lines.join("\n");
}
