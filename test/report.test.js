import assert from "node:assert/strict";
import test from "node:test";

import { buildReport } from "../src/report.js";

const turns = [
  {
    endMs: Date.parse("2026-08-24T16:01:00.000Z"),
    startMs: Date.parse("2026-08-24T15:59:30.000Z"),
    status: "completed",
    timeToFirstTokenMs: 1200,
    tokenEvents: [
      {
        timestampMs: Date.parse("2026-08-24T15:59:50.000Z"),
        usage: { cachedInputTokens: 40, inputTokens: 100, outputTokens: 20, reasoningOutputTokens: 5, totalTokens: 120 },
      },
    ],
    turnId: "cross",
  },
  {
    endMs: Date.parse("2026-08-25T02:02:00.000Z"),
    startMs: Date.parse("2026-08-25T02:00:00.000Z"),
    status: "completed",
    timeToFirstTokenMs: 1800,
    tokenEvents: [
      {
        timestampMs: Date.parse("2026-08-25T02:01:00.000Z"),
        usage: { cachedInputTokens: 150, inputTokens: 200, outputTokens: 30, reasoningOutputTokens: 10, totalTokens: 230 },
      },
    ],
    turnId: "normal",
  },
  {
    startMs: Date.parse("2026-08-25T03:00:00.000Z"),
    status: "active",
    tokenEvents: [
      {
        timestampMs: Date.parse("2026-08-25T03:00:30.000Z"),
        usage: { cachedInputTokens: 0, inputTokens: 50, outputTokens: 10, reasoningOutputTokens: 2, totalTokens: 60 },
      },
    ],
    turnId: "active",
  },
];

const baseOptions = {
  all: false,
  days: undefined,
  includeActive: false,
  includeAutomations: false,
  since: "2026-08-24",
  timeZone: "Asia/Shanghai",
  today: false,
  tokens: false,
  until: "2026-08-25",
};

test("跨午夜等待时间按统计时区切分", () => {
  const report = buildReport(turns, baseOptions, Date.parse("2026-08-25T03:01:00.000Z"));
  assert.equal(report.days[0].date, "2026-08-24");
  assert.equal(report.days[0].waitMs, 30000);
  assert.equal(report.days[1].waitMs, 180000);
  assert.equal(report.days[1].turns, 2);
  assert.equal(report.summary.totalWaitMs, 210000);
  assert.equal(report.summary.activeExcluded, 1);
  assert.equal(report.tokensEnabled, false);
  assert.equal("tokens" in report.summary, false);
});

test("可选择把进行中任务计到当前时刻", () => {
  const report = buildReport(
    turns,
    { ...baseOptions, includeActive: true },
    Date.parse("2026-08-25T03:01:00.000Z"),
  );
  assert.equal(report.days[1].waitMs, 240000);
  assert.equal(report.summary.activeIncluded, 1);
  assert.equal(report.summary.totalTurns, 3);
});

test("启用 Token 时默认排除定时任务", () => {
  const automationTurn = {
    endMs: Date.parse("2026-08-25T04:01:00.000Z"),
    isAutomation: true,
    startMs: Date.parse("2026-08-25T04:00:00.000Z"),
    status: "completed",
    tokenEvents: [
      {
        timestampMs: Date.parse("2026-08-25T04:00:30.000Z"),
        usage: { cachedInputTokens: 800, inputTokens: 1000, outputTokens: 100, reasoningOutputTokens: 40, totalTokens: 1100 },
      },
    ],
    turnId: "automation",
  };
  const nowMs = Date.parse("2026-08-25T05:00:00.000Z");
  const report = buildReport([...turns, automationTurn], { ...baseOptions, tokens: true }, nowMs);
  assert.equal(report.summary.automationExcluded, 1);
  assert.equal(report.summary.totalWaitMs, 210000);
  assert.equal(report.summary.tokens.totalTokens, 410);
  assert.equal(report.days[0].tokens.totalTokens, 120);
  assert.equal(report.days[1].tokens.totalTokens, 290);

  const included = buildReport(
    [...turns, automationTurn],
    { ...baseOptions, includeAutomations: true, tokens: true },
    nowMs,
  );
  assert.equal(included.summary.automationExcluded, 0);
  assert.equal(included.summary.totalWaitMs, 270000);
  assert.equal(included.summary.tokens.totalTokens, 1510);
});
