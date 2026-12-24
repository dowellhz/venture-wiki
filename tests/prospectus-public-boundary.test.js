"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const prospectus = require("../industry-prospectus/public.js");
const { inspectIndustryReportQuality } = require("../report/industry-research-report-utils.js");

test("Prospectus public boundary exposes domain quality and approval policies", () => {
  assert.equal(typeof prospectus.createProspectusReportQualityPolicy, "function");
  assert.equal(typeof prospectus.evaluateProspectusPublication, "function");
  assert.equal(typeof prospectus.prepareProspectusApprovalContent, "function");
  assert.equal(typeof prospectus.inspectProspectusAnalysisQuality, "function");
});

test("Report and Industry Prospectus have no direct dependency in either direction", () => {
  assert.deepEqual(findImports("report", "industry-prospectus"), []);
  assert.deepEqual(findImports("industry-prospectus", "report"), []);
});

test("generic report quality fails closed when a prospectus policy is not injected", () => {
  const missing = inspectIndustryReportQuality("# 30秒结论\n正文", "prospectus_analysis", {
    profile: "prospectus_publish"
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.findings[0].code, "domain_quality_policy_unavailable");
});

function findImports(sourceDirectory, targetDirectory) {
  const sourceRoot = path.join(ROOT, sourceDirectory);
  return fs.readdirSync(sourceRoot)
    .filter((file) => file.endsWith(".js"))
    .flatMap((file) => {
      const source = fs.readFileSync(path.join(sourceRoot, file), "utf8");
      return source.includes(`../${targetDirectory}/`) ? [file] : [];
    });
}
