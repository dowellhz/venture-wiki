"use strict";

const DEFAULT_ALLOWED_COMPANY_SECTIONS = Object.freeze([
  "公司简介",
  "投资领域",
  "CEO",
  "创始团队",
  "核心业务",
  "商业模式",
  "本轮融资",
  "融资历史",
  "财务与经营数据",
  "风险与问题",
  "观点",
  "公司定位",
  "产品与服务",
  "经营进展",
  "官网",
  "成立时间",
  "总部/所在地",
  "客户/案例",
  "融资与股东"
]);

function evaluateContentQualityCase(caseDef = {}, entry = {}) {
  const checks = Array.isArray(caseDef.checks) ? caseDef.checks : [];
  const results = checks.map((check) => evaluateCheck(check, entry));
  const failures = results.filter((result) => !result.passed);
  return {
    caseId: caseDef.id || "",
    title: caseDef.title || "",
    passed: failures.length === 0,
    score: checks.length ? (checks.length - failures.length) / checks.length : 1,
    total: checks.length,
    passedCount: checks.length - failures.length,
    failedCount: failures.length,
    failures,
    results
  };
}

function evaluateQualityTransition(caseDef = {}, beforeEntry = {}, afterEntry = {}) {
  const before = evaluateContentQualityCase(caseDef, beforeEntry);
  const after = evaluateContentQualityCase(caseDef, afterEntry);
  return {
    caseId: caseDef.id || "",
    before,
    after,
    improved: after.score > before.score && after.failedCount < before.failedCount,
    passed: after.passed
  };
}

function evaluateCheck(check = {}, entry = {}) {
  const id = check.id || check.type || "check";
  const path = check.path || "";
  const value = readPath(entry, path);
  const text = stringifyValue(value);
  if (check.type === "mustContain") return checkTextContains(id, path, text, check.value);
  if (check.type === "mustNotContain") return checkTextNotContains(id, path, text, check.value);
  if (check.type === "cnyAmountRange") return checkCnyAmountRange(id, path, text, check);
  if (check.type === "markdownTable") return checkMarkdownTable(id, path, text, check);
  if (check.type === "allowedSectionKeys") return checkAllowedSectionKeys(id, path, value, check);
  if (check.type === "requiredSectionKeys") return checkRequiredSectionKeys(id, path, value, check);
  if (check.type === "fieldDump") return checkFieldDump(id, path, text, check);
  return failResult(id, path, `unsupported-check:${check.type || ""}`);
}

function checkTextContains(id, path, text, expected) {
  const needle = String(expected || "");
  if (needle && text.includes(needle)) return passResult(id, path);
  return failResult(id, path, `missing:${needle}`);
}

function checkTextNotContains(id, path, text, forbidden) {
  const needle = String(forbidden || "");
  if (!needle || !text.includes(needle)) return passResult(id, path);
  return failResult(id, path, `forbidden:${needle}`);
}

function checkCnyAmountRange(id, path, text, check) {
  const amounts = extractCnyAmounts(text);
  const min = Number(check.min);
  const max = Number(check.max);
  const matched = amounts.find((amount) => amount >= min && amount <= max);
  if (matched != null) return { ...passResult(id, path), details: { amounts, matched } };
  return failResult(id, path, "cny-amount-out-of-range", { amounts, min, max });
}

function checkMarkdownTable(id, path, text, check) {
  const tables = parseMarkdownTables(text);
  const failures = [];
  if (check.noCompressedTables !== false && hasCompressedMarkdownTable(text)) failures.push("compressed-table");
  if (check.minTables != null && tables.length < Number(check.minTables)) failures.push(`too-few-tables:${tables.length}`);
  if (check.maxTables != null && tables.length > Number(check.maxTables)) failures.push(`too-many-tables:${tables.length}`);
  if (check.expectedColumns != null) {
    const expected = Number(check.expectedColumns);
    for (const table of tables) {
      for (const row of table.rows) {
        if (row.isSeparator) continue;
        if (row.columns.length !== expected) failures.push(`wrong-column-count:${row.columns.length}`);
      }
    }
  }
  if (!failures.length) return { ...passResult(id, path), details: { tableCount: tables.length } };
  return failResult(id, path, Array.from(new Set(failures)).join(","), { tableCount: tables.length });
}

function checkAllowedSectionKeys(id, path, value, check) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const allowed = new Set((check.allowed || DEFAULT_ALLOWED_COMPANY_SECTIONS).map(String));
  const unexpected = Object.keys(source).filter((key) => {
    if (allowed.has(key)) return false;
    if (check.ignoreEmpty !== false && !stringifyValue(source[key]).trim()) return false;
    return true;
  });
  if (!unexpected.length) return passResult(id, path);
  return failResult(id, path, `unexpected-section-keys:${unexpected.join("|")}`, { unexpected });
}

function checkRequiredSectionKeys(id, path, value, check) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const missing = (check.required || []).filter((key) => !Object.prototype.hasOwnProperty.call(source, key));
  if (!missing.length) return passResult(id, path);
  return failResult(id, path, `missing-section-keys:${missing.join("|")}`, { missing });
}

function checkFieldDump(id, path, text, check) {
  const labels = check.labels || ["融资日期", "融资轮次", "融资金额", "投资方", "估值"];
  const hits = labels.filter((label) => text.includes(`${label}：`) || text.includes(`${label}:`));
  const maxHits = Number.isFinite(Number(check.maxHits)) ? Number(check.maxHits) : 1;
  if (hits.length <= maxHits) return passResult(id, path);
  return failResult(id, path, `field-dump:${hits.join("|")}`, { hits });
}

function extractCnyAmounts(text = "") {
  const amounts = [];
  const re = /(?:人民币|CNY|RMB|¥)?\s*([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:元|人民币|CNY|RMB)/gi;
  for (const match of String(text || "").matchAll(re)) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    const unit = match[2] || "";
    amounts.push(amount * (unit === "亿" ? 100000000 : unit === "万" ? 10000 : 1));
  }
  return amounts;
}

function parseMarkdownTables(text = "") {
  const lines = String(text || "").split(/\r?\n/);
  const tables = [];
  let current = null;
  for (const line of lines) {
    if (!isMarkdownTableLine(line)) {
      if (current) tables.push(current);
      current = null;
      continue;
    }
    if (!current) current = { rows: [] };
    current.rows.push(parseMarkdownTableRow(line));
  }
  if (current) tables.push(current);
  return tables.filter((table) => table.rows.length >= 2);
}

function parseMarkdownTableRow(line = "") {
  const body = String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
  const columns = body.split("|").map((column) => column.trim());
  return { columns, isSeparator: columns.every((column) => /^:?-{3,}:?$/.test(column)) };
}

function isMarkdownTableLine(line = "") {
  const trimmed = String(line || "").trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|");
}

function hasCompressedMarkdownTable(text = "") {
  const value = String(text || "");
  return /\|[^\S\r\n]*\|[^\S\r\n]*---/.test(value)
    || /\|\s*时间\s*\|[\s\S]*\|\s*时间\s*\|/.test(value.replace(/\r?\n/g, " "))
    || value.split(/\r?\n/).some((line) => (line.match(/\|\s*:?-{3,}:?\s*/g) || []).length > 8);
}

function readPath(source = {}, path = "") {
  if (!path) return source;
  return String(path).split(".").reduce((current, part) => current == null ? undefined : current[part], source);
}

function stringifyValue(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function passResult(id, path) {
  return { id, path, passed: true, reason: "" };
}

function failResult(id, path, reason, details = {}) {
  return { id, path, passed: false, reason, details };
}

module.exports = {
  DEFAULT_ALLOWED_COMPANY_SECTIONS,
  evaluateContentQualityCase,
  evaluateQualityTransition,
  evaluateCheck,
  extractCnyAmounts,
  parseMarkdownTables,
  hasCompressedMarkdownTable,
  readPath
};
