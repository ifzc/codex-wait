import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";

import { readCodexTurns } from "../src/logs.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "codex-home");

test("只解析任务边界，不读取消息正文", async () => {
  const { diagnostics, turns } = await readCodexTurns(fixture, {
    includeTokens: true,
    nowMs: Date.parse("2026-08-25T03:01:00.000Z"),
  });
  assert.equal(diagnostics.filesScanned, 2);
  assert.equal(turns.length, 4);
  assert.equal(turns.filter((turn) => turn.status === "completed").length, 3);
  assert.equal(turns.find((turn) => turn.turnId === "turn-normal").durationMs, 120000);
  assert.equal(turns.find((turn) => turn.turnId === "turn-normal").tokenEvents[0].usage.totalTokens, 230);
  assert.equal(turns.find((turn) => turn.turnId === "turn-normal").tokenEvents.length, 1);
  assert.equal(turns.find((turn) => turn.turnId === "turn-automation").isAutomation, true);
  assert.equal(turns.find((turn) => turn.turnId === "turn-active").status, "active");
  assert.equal(turns.find((turn) => turn.turnId === "turn-active").tokenEvents[1].usage.totalTokens, 5);
});

test("超过 30 分钟没有新事件的未闭合任务不再视为进行中", async () => {
  const { turns } = await readCodexTurns(fixture, {
    nowMs: Date.parse("2026-08-25T04:00:00.000Z"),
  });
  assert.equal(turns.find((turn) => turn.turnId === "turn-active").status, "incomplete");
});
