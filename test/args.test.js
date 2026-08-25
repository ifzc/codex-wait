import assert from "node:assert/strict";
import test from "node:test";

import { CliUsageError, isDateKey, parseArgs } from "../src/args.js";

test("默认统计最近 7 天", () => {
  const options = parseArgs([]);
  assert.equal(options.days, 7);
  assert.equal(options.format, "table");
  assert.equal(options.includeAutomations, false);
  assert.equal(options.tokens, false);
});

test("解析日期、格式和进行中选项", () => {
  const options = parseArgs([
    "--since",
    "2026-08-01",
    "--until",
    "2026-08-25",
    "--json",
    "--include-active",
    "--include-automations",
    "--token",
  ]);
  assert.equal(options.since, "2026-08-01");
  assert.equal(options.until, "2026-08-25");
  assert.equal(options.format, "json");
  assert.equal(options.includeActive, true);
  assert.equal(options.includeAutomations, true);
  assert.equal(options.tokens, true);
});

test("兼容 --tokens 别名", () => {
  assert.equal(parseArgs(["--tokens"]).tokens, true);
});

test("拒绝无效日期和互斥范围", () => {
  assert.equal(isDateKey("2026-02-29"), false);
  assert.throws(() => parseArgs(["--today", "--days", "2"]), CliUsageError);
  assert.throws(() => parseArgs(["--format", "xml"]), CliUsageError);
});
