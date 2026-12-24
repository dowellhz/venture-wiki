const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { applyRuntimeEnvValues } = require("../shared/runtime-config.js");
const { testEnv } = require("./helpers/env.js");
const {
  currentDateKey,
  isRunAtDue,
  normalizeTimeOfDay,
  readEnvFile,
  readNonNegativeInt,
  readPositiveInt,
  readPositiveNumber
} = require("../radar-company/worker-runtime.js");

test("radar worker runtime normalizes numeric values", () => {
  assert.equal(readPositiveInt("3.9", 1), 3);
  assert.equal(readPositiveInt("0", 1), 1);
  assert.equal(readPositiveNumber("0.7", 1), 0.7);
  assert.equal(readPositiveNumber("-1", 1), 1);
  assert.equal(readNonNegativeInt("0", 2), 0);
  assert.equal(readNonNegativeInt("-1", 2), 2);
});

test("radar worker runtime handles run-at windows", () => {
  const timestamp = new Date(2026, 6, 2, 9, 30, 15).getTime();
  assert.equal(normalizeTimeOfDay("09:30"), "09:30");
  assert.equal(normalizeTimeOfDay("9:30"), "");
  assert.equal(isRunAtDue(timestamp, "09:30"), true);
  assert.equal(isRunAtDue(timestamp, "09:32"), false);
  assert.equal(currentDateKey(new Date(2026, 6, 2)), "2026-7-2");
});

test("radar worker runtime reads simple env files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "radar-worker-runtime-"));
  const file = path.join(dir, ".env");
  await fs.writeFile(file, [
    "PLAIN=value",
    "QUOTED=\"hello world\"",
    "SINGLE='kept value'",
    "# comment",
    ""
  ].join("\n"));

  const env = await readEnvFile(file);
  assert.equal(env.get("PLAIN"), "value");
  assert.equal(env.get("QUOTED"), "hello world");
  assert.equal(env.get("SINGLE"), "kept value");
});

test("radar worker runtime refreshes process env from parsed file values", () => {
  const previous = testEnv.RADAR_WORKER_RUNTIME_TEST_VALUE;
  try {
    applyRuntimeEnvValues(new Map([["RADAR_WORKER_RUNTIME_TEST_VALUE", "updated"]]));

    assert.equal(testEnv.RADAR_WORKER_RUNTIME_TEST_VALUE, "updated");
  } finally {
    if (previous === undefined) {
      delete testEnv.RADAR_WORKER_RUNTIME_TEST_VALUE;
    } else {
      testEnv.RADAR_WORKER_RUNTIME_TEST_VALUE = previous;
    }
  }
});
