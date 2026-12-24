"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { validateRerankerRuntime } = require("../rag/reranker-runtime-validator.js");

test("reranker runtime validator rejects an inaccessible Python path", () => {
  const checked = [];
  const result = validateRerankerRuntime({
    python: "/missing/python",
    runner: "/app/scripts/rerank.py",
    access: (target) => {
      checked.push(target);
      throw new Error("ENOENT");
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /Python executable is unavailable/);
  assert.deepEqual(checked, ["/missing/python"]);
});

test("reranker runtime validator resolves a PATH command and readable runner", () => {
  const checked = [];
  const result = validateRerankerRuntime({
    python: "python3",
    runner: "/app/scripts/rerank.py",
    searchPath: "/usr/bin:/bin",
    access: (target) => {
      checked.push(target);
      if (target === "/bin/python3") throw new Error("ENOENT");
    }
  });

  assert.deepEqual(result, { ok: true, reason: "" });
  assert.deepEqual(checked, ["/usr/bin/python3", "/app/scripts/rerank.py"]);
});
