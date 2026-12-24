"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("smoke environment runner reuses an available target", async () => {
  const { runSmokeEnvironment } = await import("../scripts/smoke-environment-runner.mjs");
  const calls = [];
  const result = await runSmokeEnvironment({ baseUrl: "http://127.0.0.1:1234", profile: "nightly", env: {} }, {
    probe: async () => true,
    run(command, args) {
      calls.push([command, ...args]);
      return mockChild(0);
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.startedServer, false);
  assert.deepEqual(calls[0].slice(-3), ["--profile", "nightly", "--run"]);
});

function mockChild(exitCode) {
  return {
    once(event, callback) {
      if (event === "exit") queueMicrotask(() => callback(exitCode));
    },
    kill() {}
  };
}

test("smoke environment runner rejects isolated mode without a dedicated database", async () => {
  const { runSmokeEnvironment } = await import("../scripts/smoke-environment-runner.mjs");
  await assert.rejects(() => runSmokeEnvironment({
    baseUrl: "http://127.0.0.1:1234",
    isolated: true,
    env: { DATABASE_URL: "postgres://ordinary" }
  }), /WIKI_SMOKE_DATABASE_URL/);
});

test("smoke environment runner bootstraps fixtures in its isolated data directory", async () => {
  const { runSmokeEnvironment } = await import("../scripts/smoke-environment-runner.mjs");
  const fixtureDirs = [];
  const result = await runSmokeEnvironment({
    baseUrl: "http://127.0.0.1:1234",
    profile: "ci-isolated",
    isolated: true,
    databaseUrl: "postgres://smoke",
    env: { DATABASE_URL: "postgres://ordinary" }
  }, {
    createTempDataDir: async () => "/tmp/isolated-smoke",
    removeTempDataDir: async () => {},
    bootstrapLocalFixtures: async ({ dataDir }) => fixtureDirs.push(dataDir),
    probe: async () => true,
    run: () => mockChild(0)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(fixtureDirs, ["/tmp/isolated-smoke"]);
});

test("model stub profile isolates main and QA model configuration", async () => {
  const { withModelStubProfile } = await import("../scripts/smoke-environment-runner.mjs");
  const env = withModelStubProfile({ KEEP: "value" }, "http://127.0.0.1:19000");
  const profiles = JSON.parse(env.WIKI_MODEL_PROFILES);

  assert.equal(env.KEEP, "value");
  assert.equal(env.WIKI_ACTIVE_MODEL_ID, "smoke-stub");
  assert.equal(env.WIKI_QA_MODEL_ID, "smoke-stub");
  assert.equal(profiles[0].baseUrl, "http://127.0.0.1:19000/v1/chat/completions");
  assert.equal(JSON.parse(env.WIKI_FEISHU_CONNECTIONS)[0].verificationToken, "smoke-feishu-token");
  assert.equal(env.FEISHU_VERIFICATION_TOKEN, env.WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN);
});
