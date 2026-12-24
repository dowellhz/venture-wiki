"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseModelJsonObject, parseJsonObject } = require("../ai/model-json-response.js");

test("model JSON parser accepts plain fenced and annotated objects", () => {
  assert.deepEqual(parseJsonObject('{"ok":true}'), { ok: true });
  assert.deepEqual(parseJsonObject('```json\n{"facts":[]}\n```'), { facts: [] });
  assert.deepEqual(parseJsonObject('模型结果如下：\n```\n{"name":"Acme"}\n```\n请核验'), { name: "Acme" });
  assert.deepEqual(parseModelJsonObject('prefix {"nested":{"value":1}} suffix'), { nested: { value: 1 } });
});

test("model JSON parser rejects empty truncated and non-object responses", () => {
  for (const value of ["", "not json", "{", "[]", "true", "null"]) {
    assert.throws(() => parseModelJsonObject(value), /Model response is not JSON/);
  }
  assert.throws(() => parseModelJsonObject('{"broken":}'), SyntaxError);
});

test("model JSON parser preserves caller-specific error messages", () => {
  assert.throws(() => parseModelJsonObject("no object", { errorMessage: "Research plan is not JSON" }), /Research plan is not JSON/);
  assert.throws(() => parseJsonObject("[]"), /DeepSeek response is not JSON/);
});

test("model JSON parser repairs raw control characters inside strings", () => {
  assert.deepEqual(
    parseModelJsonObject("{\"summary\":\"第一行\n第二行\t完成\"}"),
    { summary: "第一行\n第二行\t完成" }
  );
});

test("model JSON parser attaches safe diagnostics to malformed responses", () => {
  assert.throws(() => parseModelJsonObject("{\"secret\":\"abc\",\"items\":[}"), (error) => {
    assert.equal(error.code, "MODEL_JSON_PARSE_FAILED");
    assert.equal(error.issueType, "malformed_json");
    assert.equal(error.responseChars, 26);
    assert.equal(error.responseHash.length, 64);
    assert.equal(error.responsePreview, "{\"secret\":\"abc\",\"items\":[}");
    return true;
  });
});
