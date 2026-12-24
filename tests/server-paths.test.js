const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { createServerPaths } = require("../server/server-paths.js");

test("server paths can be isolated through env overrides", () => {
  const rootDir = "/repo";
  const paths = createServerPaths(rootDir, {
    PORT: "5678",
    HOST: "0.0.0.0",
    WIKI_DATA_DIR: "tmp/e2e-data",
    WIKI_STATE_FILE: "tmp/e2e-state.json",
    WIKI_AUDIT_FILE: "tmp/e2e-audit.jsonl",
    WIKI_MATERIALS_DIR: "tmp/e2e-materials",
    WIKI_ENV_FILE: "tmp/e2e.env"
  });

  assert.equal(paths.port, 5678);
  assert.equal(paths.host, "0.0.0.0");
  assert.equal(paths.dataDir, path.resolve(rootDir, "tmp/e2e-data"));
  assert.equal(paths.stateFile, path.resolve(rootDir, "tmp/e2e-state.json"));
  assert.equal(paths.auditFile, path.resolve(rootDir, "tmp/e2e-audit.jsonl"));
  assert.equal(paths.materialsDir, path.resolve(rootDir, "tmp/e2e-materials"));
  assert.equal(paths.envFile, path.resolve(rootDir, "tmp/e2e.env"));
});
