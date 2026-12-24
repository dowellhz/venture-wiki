"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("smoke scripts centralize Playwright lifecycle in the harness", () => {
  const scriptsDir = path.join(__dirname, "..", "scripts");
  const violations = fs.readdirSync(scriptsDir)
    .filter((name) => /^smoke-.*\.mjs$/.test(name) && name !== "smoke-playwright-harness.mjs")
    .filter((name) => /chromium\.launch|browser\.newContext|request\.newContext|browser\.close|context\.dispose/.test(
      fs.readFileSync(path.join(scriptsDir, name), "utf8")
    ));
  assert.deepEqual(violations, []);
});
