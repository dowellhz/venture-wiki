const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("remote acceptance waits for staggered worker startup", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "remote-acceptance.sh"), "utf8");

  assert.match(script, /wait_for_process\(\)/);
  assert.match(script, /wait_for_runtime_entrypoint\(\)/);
  assert.match(script, /buildRuntimeEntrypointProcessPattern/);
  assert.match(script, /WORKER_ACCEPTANCE_WAIT_SECONDS:-90/);
  assert.match(script, /process is not running after \${timeout_seconds}s/);
  assert.match(script, /"scripts\/us-company-radar-worker\.mjs"[\s\\]+"radar-overseas-worker"/);
  assert.match(script, /"scripts\/industry-document-worker\.mjs"[\s\\]+"content-worker"/);
  assert.match(script, /CONTENT_INDUSTRY_DOCUMENT_ENABLED/);
  assert.match(script, /"scripts\/content-worker\.mjs"[\s\\]+"content-worker"/);
  assert.match(script, /CONTENT_ENTRY_PRESENTATION_ENABLED/);
  assert.match(script, /ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED/);
  assert.match(script, /KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED/);
  assert.match(script, /KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED/);
  assert.match(script, /"scripts\/knowledge-maintenance-worker\.mjs"[\s\\]+"knowledge-maintenance-worker"/);
  assert.match(script, /KNOWLEDGE_MAINTENANCE_JOB_WORKER_ENABLED/);
  assert.match(script, /"scripts\/knowledge-maintenance-job-worker\.mjs"[\s\\]+"knowledge-maintenance-worker"/);
  assert.match(script, /WORKER_JOB_ACCEPTANCE_ATTEMPTS:-19/);
  assert.match(script, /WORKER_JOB_ACCEPTANCE_INTERVAL_MS:-5000/);
});

test("remote acceptance passes an explicit stable Chromium search smoke query", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "remote-acceptance.sh"), "utf8");

  assert.match(
    script,
    /chromium_search_smoke_query="\$\{CHROMIUM_SEARCH_SMOKE_QUERY:-Anthropic AI company funding\}"/
  );
  assert.match(script, /--query "\$chromium_search_smoke_query"/);
});

test("remote acceptance excludes unverified US domain hypotheses", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "remote-acceptance.sh"), "utf8");

  assert.match(script, /US_COMPANY_BING_ACCEPTANCE_SUBJECT"\) \|\| "Anthropic"/);
  assert.match(script, /fetchDirectBingSearchResult/);
  assert.match(script, /sourceAcquisitionStatus !== "unverified_domain_hypothesis"/);
  assert.match(script, /excludedHypotheses/);
  assert.match(script, /failures: search\.failures\.slice\(0, 3\)/);
});
