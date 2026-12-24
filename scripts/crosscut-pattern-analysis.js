"use strict";

const PATTERNS = Object.freeze({
  result: /\{\s*ok\s*:\s*false\b/g,
  retry: /\b(?:for|while)\s*\([^\n]*(?:retry|attempt)/gi,
  audit: /\bappendAuditEvent\s*\(/g,
  map: /\bnew\s+Map\s*\(/g
});

function analyzeCrosscutPatterns({ sources = {}, baseline = {} } = {}) {
  const observations = [];
  for (const [file, source] of Object.entries(sources).sort(([left], [right]) => left.localeCompare(right))) {
    if (!isProductionSource(file)) continue;
    for (const [pattern, expression] of Object.entries(PATTERNS)) {
      const matches = [...String(source).matchAll(expression)].length;
      if (!matches) continue;
      observations.push(Object.freeze({ file, pattern, category: classify(pattern, file, source), matches }));
    }
  }
  const actual = summarize(observations);
  const failures = validateBaseline(baseline);
  const expected = Object.fromEntries((baseline.categories || []).map((item) => [`${item.pattern}:${item.category}`, item.files]));
  const keys = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort();
  for (const key of keys) {
    const actualCount = actual[key] || 0;
    const expectedCount = expected[key];
    if (expectedCount === undefined && actualCount > 0) {
      failures.push(`new crosscut pattern category is not classified: ${key}=${actualCount}`);
    } else if (actualCount > expectedCount) {
      failures.push(`crosscut pattern baseline grew: ${key} ${actualCount}>${expectedCount}`);
    } else if (actualCount < expectedCount) {
      failures.push(`crosscut pattern baseline shrank; update baseline: ${key} ${expectedCount}->${actualCount}`);
    }
  }
  return Object.freeze({
    observations: Object.freeze(observations),
    counts: Object.freeze(actual),
    failures: Object.freeze(failures)
  });
}

function classify(pattern, file, source) {
  if (pattern === "result") {
    if (/^(?:routes|frontend|connectors|mcp)\//.test(file)) return "protocol-dto";
    if (file === "shared/result.js" || /(?:shared\/result|Result\.(?:ok|fail)|resultFail\()/.test(source)) return "stable-result";
    if (/^(?:scripts|evaluation)\//.test(file)) return "tooling-result";
    return "legacy-domain-failure";
  }
  if (pattern === "retry") {
    if (file === "shared/retry-core.js") return "shared-retry-runtime";
    if (/^(?:storage\/postgres|storage\/jobs)\//.test(file)) return "durable-attempt";
    if (file.startsWith("frontend/")) return "ui-attempt-state";
    if (/quality-repair-runner/.test(file)) return "bounded-repair-loop";
    if (/(?:backlog|recovery-executor|source-acquisition|source-supplement-artifacts)/.test(file)) return "domain-iteration";
    return "manual-retry-loop";
  }
  if (pattern === "audit") {
    if (/^(?:shared\/.*audit|storage\/postgres\/.*audit)/.test(file)) return "audit-adapter";
    if (/^(?:scripts|server)\//.test(file)) return "composition-boundary";
    if (/createAuditRecorder|createAuditedService|withAudit\(/.test(source)) return "decorated-service";
    return "business-direct";
  }
  if (/(?:inflight-search-registry|entry-presentation-plan-cache)\.(?:js|mjs)$/.test(file)) return "inflight-registry";
  if (/registry\.(?:js|mjs)$/.test(file)) return "capability-registry";
  if (/conversation-store\.(?:js|mjs)$/.test(file)) return "persistent-state-index";
  if (/cache\.(?:js|mjs)$/.test(file)) return "lifecycle-cache";
  if (/^(?:frontend|routes)\//.test(file)) return "request-view-index";
  return "algorithm-index";
}

function summarize(observations) {
  const files = new Map();
  for (const item of observations) {
    const key = `${item.pattern}:${item.category}`;
    if (!files.has(key)) files.set(key, new Set());
    files.get(key).add(item.file);
  }
  return Object.fromEntries([...files.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([key, values]) => [key, values.size]));
}

function validateBaseline(baseline) {
  const failures = [];
  if (baseline.schemaVersion !== 1) failures.push("crosscut pattern baseline schemaVersion must be 1");
  const categories = Array.isArray(baseline.categories) ? baseline.categories : [];
  const keys = new Set();
  for (const item of categories) {
    const key = `${item?.pattern}:${item?.category}`;
    if (!PATTERNS[item?.pattern] || !item?.category || !Number.isInteger(item?.files)
      || item.files < 0 || !item.owner || !item.exitCondition) {
      failures.push(`invalid crosscut pattern baseline entry: ${JSON.stringify(item)}`);
    }
    if (keys.has(key)) failures.push(`duplicate crosscut pattern baseline entry: ${key}`);
    keys.add(key);
  }
  return failures;
}

function isProductionSource(file) {
  return /\.(?:js|mjs)$/.test(file) && !/^(?:tests|vendor|docs)\//.test(file);
}

function formatCrosscutPatternSummary(report) {
  return [
    `Crosscut pattern check ${report.failures.length ? "failed" : "passed"}: ${report.observations.length} classified files.`,
    ...Object.entries(report.counts).map(([key, count]) => `  ${key}=${count}`)
  ].join("\n");
}

module.exports = { analyzeCrosscutPatterns, classify, formatCrosscutPatternSummary };
