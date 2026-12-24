"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  clampInt,
  hoursToMs,
  minutesToMs,
  normalizeBoundedNumberList,
  normalizeDelimitedList,
  normalizeTimeOfDay,
  normalizeToggle,
  parseDelimitedList,
  parseJsonArray,
  positiveInt,
  secondsToMs,
  secondsToMsAllowZero,
  setIfNonEmpty,
  setIfPresent,
  slugifyFeishuId
} = require("../shared/runtime-config/normalizers.js");

test("runtime config numeric normalizers clamp invalid and boundary values", () => {
  assert.equal(positiveInt("3.9", 7), 3);
  assert.equal(positiveInt(0, 7), 7);
  assert.equal(positiveInt("bad", 7), 7);
  assert.equal(clampInt(9, 2, 0, 6), "6");
  assert.equal(clampInt(-2, 2, 0, 6), "0");
  assert.equal(clampInt(1.5, 2, 0, 6), "2");
  assert.equal(minutesToMs(2, 10), "120000");
  assert.equal(hoursToMs(2, 6), "7200000");
  assert.equal(secondsToMs(2, 30), "2000");
  assert.equal(secondsToMsAllowZero(0, 30), "0");
  assert.equal(secondsToMsAllowZero(1.9, 30), "1000");
  assert.equal(secondsToMsAllowZero(-1, 30), "30000");
});

test("runtime config list normalizers split dedupe sort and fall back", () => {
  assert.deepEqual(normalizeBoundedNumberList("7, 1，7;32;bad", [3], 1, 12), [1, 7]);
  assert.deepEqual(normalizeBoundedNumberList([0, 40], [1, 16], 1, 31), [1, 16]);
  assert.deepEqual(normalizeDelimitedList(" AI，医疗\nAI；机器人 "), ["AI", "医疗", "机器人"]);
  assert.deepEqual(normalizeDelimitedList(["AI", "", null, " AI "]), ["AI"]);
  assert.deepEqual(parseDelimitedList("a,b"), ["a", "b"]);
  assert.deepEqual(parseJsonArray('["a",2]'), ["a", 2]);
  assert.deepEqual(parseJsonArray('{"a":1}'), []);
  assert.deepEqual(parseJsonArray("not-json"), []);
});

test("runtime config scalar normalizers preserve only meaningful values", () => {
  const values = {};
  setIfPresent(values, "zero", 0);
  setIfPresent(values, "empty", "  ");
  setIfPresent(values, "missing", null);
  setIfNonEmpty(values, "name", "  Acme  ");
  setIfNonEmpty(values, "blank", "  ");
  setIfNonEmpty(values, "undefined", undefined);

  assert.deepEqual(values, { zero: "0", empty: "", name: "Acme" });
  assert.equal(normalizeTimeOfDay(" 09:30 "), "09:30");
  assert.equal(normalizeTimeOfDay("9:30"), "");
  assert.equal(normalizeToggle("启用", "x"), "1");
  assert.equal(normalizeToggle(" OFF ", "x"), "0");
  assert.equal(normalizeToggle("unknown", "x"), "x");
  assert.equal(slugifyFeishuId(" Main Bot / CN "), "main-bot-cn");
  assert.match(slugifyFeishuId("飞书"), /^feishu-[a-z0-9]+$/);
});
