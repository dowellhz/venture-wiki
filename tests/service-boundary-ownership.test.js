"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT_DIR = path.resolve(__dirname, "..");
const INVENTORY_PATH = path.join(ROOT_DIR, "docs/architecture/service-boundary-ownership-inventory.md");
const WRITE_BASELINE = require("../docs/architecture/service-boundary-schema-write-baseline.json");
const MIGRATION_EXCEPTIONS = require("../docs/architecture/service-boundary-migration-exceptions.json");
const IGNORED_WRITE_DIRS = new Set([".git", "node_modules", "tests", "vendor"]);

test("every schema table has an explicit owner in the service boundary inventory", () => {
  const inventory = fs.readFileSync(INVENTORY_PATH, "utf8");
  const tables = listFiles(path.join(ROOT_DIR, "sql"))
    .filter((file) => file.endsWith(".sql"))
    .flatMap((file) => extractCreatedTables(fs.readFileSync(file, "utf8")));
  const missing = [...new Set(tables)]
    .sort()
    .filter((table) => !inventory.includes(`\`${table}\``));
  assert.deepEqual(missing, [], "assign every new PostgreSQL table to one domain owner before merging");
});

test("the ownership inventory forbids unowned legacy growth", () => {
  const inventory = fs.readFileSync(INVENTORY_PATH, "utf8");
  assert.match(inventory, /新增 legacy 写入口属于架构回归/);
  assert.match(inventory, /wiki_app_state.*不得承载新领域事实/);
  assert.match(inventory, /聚合 `createPostgresWikiStore` 注入业务服务/);
  assert.match(inventory, /进程内 EventBus 触发持久化副作用/);
});

test("every remaining adapting owner has a non-expired deadline and next migration batch", () => {
  const inventory = fs.readFileSync(INVENTORY_PATH, "utf8");
  const adaptingRows = inventory.split("\n")
    .filter((line) => line.startsWith("|") && line.includes("`adapting`"));
  const entries = MIGRATION_EXCEPTIONS.entries || [];
  assert.equal(MIGRATION_EXCEPTIONS.schemaVersion, 1);
  assert.equal(entries.length, adaptingRows.length, "every adapting row requires exactly one migration ledger entry");
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);
  for (const entry of entries) {
    assert.ok(entry.id && entry.scope && entry.owner && entry.nextBatch && entry.exitCondition, JSON.stringify(entry));
    const matchingRows = adaptingRows.filter((row) => row.includes(entry.scope));
    assert.equal(matchingRows.length, 1, `${entry.id} must identify exactly one adapting row`);
    const deadline = new Date(`${entry.reviewBy}T23:59:59.999Z`);
    assert.equal(Number.isNaN(deadline.getTime()), false, `${entry.id} requires a valid reviewBy date`);
    assert.ok(deadline >= new Date(), `${entry.id} migration deadline expired`);
  }
  const legacyRows = inventory.split("\n")
    .filter((line) => line.startsWith("|") && line.includes("`legacy`"));
  assert.deepEqual(legacyRows, [], "the first-round ownership inventory must contain no legacy rows");
});

test("WikiRepositoryV2 does not expose generic app-state access", () => {
  const source = fs.readFileSync(path.join(ROOT_DIR, "repositories/wiki-repository-v2.js"), "utf8");
  assert.doesNotMatch(source, /\bappState\b/);
  assert.doesNotMatch(source, /\b(?:read|write)AppStateValue/);
});

test("aggregate Postgres Wiki Store does not expose generic app-state access", () => {
  const api = fs.readFileSync(
    path.join(ROOT_DIR, "storage/postgres/wiki-store/postgres-wiki-store-api.js"),
    "utf8"
  );
  const composition = fs.readFileSync(
    path.join(ROOT_DIR, "storage/postgres/postgres-wiki-store.js"),
    "utf8"
  );
  assert.doesNotMatch(api, /\b(?:read|write)AppStateValue/);
  assert.doesNotMatch(composition, /\b(?:read|write)AppStateValue/);
  assert.doesNotMatch(composition, /createPostgresAppStateStore/);
});

test("every schema table and direct SQL writer stays on the explicit owner baseline", () => {
  const tables = [...new Set(listFiles(path.join(ROOT_DIR, "sql"))
    .filter((file) => file.endsWith(".sql"))
    .flatMap((file) => extractCreatedTables(fs.readFileSync(file, "utf8"))))]
    .sort();
  assert.deepEqual(Object.keys(WRITE_BASELINE.tableOwners).sort(), tables,
    "new schema tables require a machine-readable domain owner");
  assert.equal(Object.values(WRITE_BASELINE.tableOwners).every(Boolean), true);

  const actual = Object.fromEntries(tables.map((table) => [table, []]));
  const mutationPattern = new RegExp(
    `(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(${tables.join("|")})\\b`,
    "gi"
  );
  for (const file of listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target))) {
    const source = fs.readFileSync(file, "utf8");
    const relative = path.relative(ROOT_DIR, file).replaceAll(path.sep, "/");
    const mutatedTables = new Set([...source.matchAll(mutationPattern)]
      .map((match) => match[1].toLowerCase()));
    for (const table of mutatedTables) {
      actual[table].push(relative);
    }
  }
  for (const writers of Object.values(actual)) writers.sort();
  assert.deepEqual(actual, WRITE_BASELINE.directWriters,
    "new or moved direct SQL writers require an owner-bound baseline review");
});

test("person duplicate legacy app-state access stays isolated in its migration adapter", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return source.includes("personDuplicateJudgeWorker")
        && /\b(?:read|write)AppStateValue\b/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [
    "person/services/person-duplicate-review-repository-adapter.js"
  ], "legacy review migration must not regain multiple app-state owners");
});

test("US radar legacy app-state access stays isolated in its migration adapter", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue\s*(?:\?\.)?\s*\(\s*["']usCompanyRadar["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "legacy US radar migration must use the owner adapter");
  const adapter = fs.readFileSync(
    path.join(ROOT_DIR, "us-company/radar-state-repository-adapter.js"),
    "utf8"
  );
  assert.match(adapter, /LEGACY_RADAR_STATE_KEY = "usCompanyRadar"/);
  assert.match(adapter, /store\.readAppStateValue\(LEGACY_RADAR_STATE_KEY/);
  assert.match(adapter, /store\.writeAppStateValue\(LEGACY_RADAR_STATE_KEY/);
});

test("CN radar callers cannot bypass its dedicated repository port with app-state access", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue\s*(?:\?\.)?\s*\(\s*["']financingRadar["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "CN radar app-state metadata belongs inside PostgresRadarStore only");
});

test("CN radar Postgres runtime no longer reads or writes generic app state", () => {
  const files = [
    "storage/postgres/postgres-radar-store.js",
    "storage/postgres/postgres-state-read-store.js"
  ];
  for (const relative of files) {
    const source = fs.readFileSync(path.join(ROOT_DIR, relative), "utf8");
    assert.doesNotMatch(source, /\b(?:read|write)AppStateValue/);
    assert.doesNotMatch(source, /wiki_app_state[^\n]*financingRadar|financingRadar[^\n]*wiki_app_state/);
  }
});

test("Wiki Lint callers cannot bypass its dedicated state store with direct app-state access", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue\s*(?:\?\.)?\s*\(\s*["']lintConfig["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "lint configuration belongs inside the dedicated Lint state store");
});

test("Wiki Lint Postgres runtime no longer reads or writes generic app state", () => {
  const files = [
    "storage/postgres/postgres-lint-store.js",
    "storage/postgres/quality/postgres-lint-state-store.js",
    "storage/postgres/postgres-state-read-store.js"
  ];
  for (const relative of files) {
    const source = fs.readFileSync(path.join(ROOT_DIR, relative), "utf8");
    assert.doesNotMatch(source, /wiki_app_state[^\n]*lint|lint(?:Config|Health|Findings|Executions|Runs)[^\n]*wiki_app_state/i);
    assert.doesNotMatch(source, /\b(?:read|write)AppStateValue/);
  }
});

test("company taxonomy callers cannot bypass the Company Directory repository contract", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue\s*(?:\?\.)?\s*\(\s*["']companyTaxonomy["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "company taxonomy app-state storage belongs inside Company Directory persistence");
});

test("Company Directory Postgres runtime no longer stores taxonomy in generic app state", () => {
  const files = [
    "storage/postgres/postgres-entry-directory-category-store.js",
    "storage/postgres/postgres-wiki-directory-access.js",
    "storage/postgres/taxonomy/postgres-company-taxonomy-audit-store.js",
    "storage/postgres/postgres-state-read-store.js"
  ];
  for (const relative of files) {
    const source = fs.readFileSync(path.join(ROOT_DIR, relative), "utf8");
    assert.doesNotMatch(source, /wiki_app_state[^\n]*companyTaxonomy|companyTaxonomy[^\n]*wiki_app_state/);
    assert.doesNotMatch(source, /\b(?:read|write)AppStateValue/);
  }
});

test("Corpus Frontier callers cannot store cursors in generic app state", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return source.includes("corpusFrontierCursorV1")
        && /\b(?:read|write)AppStateValue\b/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "Corpus Frontier cursors belong to the Knowledge Maintenance repository");
});

test("Research Graph Knowledge callers cannot store knowledge in generic app state", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue\s*(?:\?\.)?\s*\(\s*["']researchGraphKnowledge["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "Research Graph Knowledge belongs to its revisioned repository");
});

test("Auth callers cannot store users or sessions in generic app state", () => {
  const files = listWriteFiles(ROOT_DIR).filter((target) => /\.(?:js|mjs)$/.test(target));
  const directAccess = files
    .filter((file) => {
      const source = fs.readFileSync(file, "utf8");
      return /\b(?:read|write)AppStateValue(?:s)?\s*(?:\?\.)?\s*\([^)]*["'](?:users|authSessions)["']/.test(source);
    })
    .map((file) => path.relative(ROOT_DIR, file).replaceAll(path.sep, "/"))
    .sort();

  assert.deepEqual(directAccess, [], "Auth state belongs to the Control Plane auth repository");
});

function extractCreatedTables(source) {
  return [...source.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/gi)]
    .map((match) => match[1]);
}

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  });
}

function listWriteFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_WRITE_DIRS.has(entry.name)) return [];
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listWriteFiles(target) : [target];
  });
}
