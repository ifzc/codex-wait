import assert from "node:assert/strict";
import test from "node:test";

import { formatTokens } from "../src/format.js";

test("Token 小于百万时保留整数", () => {
  assert.equal(formatTokens(999999), "999,999");
});

test("Token 百万级使用 M", () => {
  assert.equal(formatTokens(1000000), "1.00M");
  assert.equal(formatTokens(62733916), "62.73M");
});

test("Token 达到一亿时同时显示 M 和亿", () => {
  assert.equal(formatTokens(350040981), "350.04M（3.50亿）");
});
