"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { parseChildArguments } = require("../scripts/verification/pdf-ocr-recovery-process.cjs");

test("PDF recovery verifier only accepts its isolated temporary child targets", () => {
  assert.equal(parseChildArguments([]), null);
  const root = path.join(os.tmpdir(), "pdf-ocr-recovery-abc123");
  for (const phase of ["before", "after", "after-page", "abort-page", "restore"]) {
    assert.deepEqual(parseChildArguments(["--child", root, phase]), { root, phase });
  }
  for (const args of [
    ["--child", "/home/production", "restore"],
    ["--child", os.tmpdir(), "restore"],
    ["--child", path.join(root, "nested"), "restore"],
    ["--child", "pdf-ocr-recovery-relative", "restore"],
    ["--child", root, "unknown"],
    ["--child", root],
    ["--child", root, "restore", "extra"],
    ["--production", root, "restore"]
  ]) assert.throws(() => parseChildArguments(args), /Invalid isolated/);
});
