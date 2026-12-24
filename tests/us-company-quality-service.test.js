const test = require("node:test");
const assert = require("node:assert/strict");

const citationService = require("../quality/citation-evidence-service.js");
const accuracyService = require("../quality/data-accuracy-audit-service.js");

test("US citation evidence skips placeholder source quotes", () => {
  const evidence = citationService.findEvidenceForClaim(
    "当前来源未找到 Omen AI 可直接引用的融资证据。",
    [{
      sourceId: "src_us",
      sourceTitle: "US radar placeholder",
      sourcePath: "",
      text: "当前来源未找到 Omen AI 可直接引用的融资证据。只生成待补充的条目框架。"
    }],
    { quoteMinLength: 12, quoteMaxLength: 280 }
  );

  assert.equal(evidence, null);
});

test("US accuracy audit accepts shared date variants and profile softening", () => {
  const result = accuracyService.auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "Omen AI",
      sections: {
        本轮融资: "2026年7月2日完成1.5亿美元A轮融资。"
      }
    },
    sources: [{ parsedText: "Omen AI completed an A round on 2026-07-02." }],
    profile: "us_company_radar"
  });

  assert.equal(result.findings.find((finding) => finding.category === "field_evidence_missing_tokens")?.severity, "info");
  assert.doesNotMatch(
    result.findings.find((finding) => finding.category === "field_evidence_missing_tokens")?.message || "",
    /2026年7月2日/
  );
});
