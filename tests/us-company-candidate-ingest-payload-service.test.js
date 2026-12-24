"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCandidateIngestPayload,
  buildCandidateIngestText,
  buildCandidateSourceMaterialBlocks,
  buildCandidateSupportingSources,
  buildCandidateVerificationIssues,
  formatStandardTime
} = require("../us-company/candidate-ingest-payload-service.js");

const longBody = "Acme builds enterprise infrastructure and serves customers across multiple international markets. ".repeat(2);

test("candidate ingest payload builds radar metadata and identity fallbacks", () => {
  let payload = buildCandidateIngestPayload({ id: "c1", nameEn: "Acme", sourceUrl: "https://news.example/acme", sourceExcerpt: longBody }, "job-1");
  assert.equal(payload.jobId, "job-1");
  assert.equal(payload.companyName, "Acme");
  assert.equal(payload.materials[0].path, "https://news.example/acme");
  assert.equal(payload.materials[0].supportingSources.length, 1);
  assert.equal(payload.materials[0].syntheticContext, true);
  assert.match(payload.materials[0].generationInstructions, /公司/);

  payload = buildCandidateIngestPayload({ id: "c2", companyName: "Fallback", website: "https://fallback.example" });
  assert.equal(payload.companyName, "Fallback");
  assert.equal(payload.materials[0].path, "https://fallback.example");
  assert.match(buildCandidateIngestPayload({ companyName: "Only Name" }).materials[0].path, /^us-company-radar:/);
});

test("candidate ingest text renders structured facts, evidence and verification issues", () => {
  const text = buildCandidateIngestText({
    candidateName: "Acme AI Inc.", nameEn: "Acme AI", website: "https://acme.example",
    oneLinerEn: "Enterprise AI", oneLinerZh: "企业 AI", descriptionZh: "面向企业客户。",
    headquartersText: "New York", founders: ["Alice", "Bob"],
    fundingRound: "Series A", fundingAmount: "$10M", fundingDate: "2026-07-14T01:02:03Z", investors: ["Fund", "Angel"],
    sourceTitle: "Acme raises", sourceUrl: "https://news.example/acme", sourceExcerpt: "Acme raised Series A funding led by Fund.",
    enrichmentSummary: { sourceCount: 1, strongSources: 0 },
    sourceEvidence: [
      { field: "founders", value: ["Alice", "", "未知"], sourceUrl: "https://news.example/acme", sourceStrength: "strong" },
      { field: "empty", value: "未知", sourceTitle: "" },
      { field: "amount", value: "$10M", sourceTitle: "Press release" }
    ]
  });
  assert.match(text, /官网：https:\/\/acme\.example/);
  assert.match(text, /创始人：Alice、Bob/);
  assert.match(text, /融资日期：2026-07-14 01:02:03 UTC/);
  assert.match(text, /投资方：Fund,Angel/);
  assert.match(text, /候选原始名称/);
  assert.match(text, /独立来源不足/);
  assert.match(text, /\[E1\] founders: Alice/);
  assert.doesNotMatch(text, /\[E2\]/);
  assert.match(text, /强度：未标注/);
});

test("candidate source material filters weak, noisy, invalid, short and duplicate sources", () => {
  const candidate = {
    sourceTitle: "Primary", sourceUrl: "https://news.example/primary", sourceExcerpt: longBody, sourceStrength: "strong",
    sourceMaterials: [
      { sourceTitle: "Duplicate", sourceUrl: "https://news.example/primary", text: longBody },
      { sourceTitle: "Weak", sourceUrl: "https://weak.example", text: longBody, sourceStrength: "weak" },
      { sourceTitle: "Short", sourceUrl: "https://short.example", text: "brief profile" },
      { sourceTitle: "Funding short", sourceUrl: "https://funding.example", rawText: "Acme raised seed funding" },
      { sourceTitle: "Invalid", sourceUrl: "not-a-url", text: longBody },
      { sourceTitle: "China", sourceUrl: "https://example.cn/a", text: longBody },
      { sourceTitle: "Blocked", sourceUrl: "https://zhihu.com/a", text: longBody },
      { sourceTitle: "Captcha", sourceUrl: "https://safe.example/a", text: `${longBody} enable javascript captcha` },
      { sourceTitle: "Excerpt fallback", sourceUrl: "https://excerpt.example", excerpt: longBody }
    ],
    sourceExcerpts: [
      { sourceTitle: "Source excerpt", sourceUrl: "https://source.example", excerpt: longBody },
      { sourceTitle: "No URL", excerpt: longBody }
    ]
  };
  const blocks = buildCandidateSourceMaterialBlocks(candidate);
  const sources = buildCandidateSupportingSources(candidate);
  assert.equal(blocks.length, 4);
  assert.equal(sources.length, 4);
  assert.match(blocks.join("\n"), /Funding short/);
  assert.match(blocks.join("\n"), /Excerpt fallback/);
  assert.doesNotMatch(blocks.join("\n"), /Weak|China|Captcha/);
  assert.equal(sources[0].sourcePriority, "strong");
  assert.equal(sources[1].text, "Acme raised seed funding");
});

test("candidate source material enforces eight-source cap and field fallbacks", () => {
  const sourceMaterials = Array.from({ length: 12 }, (_, index) => ({
    sourceUrl: `https://source${index}.example/article`,
    text: `${longBody}${index}`
  }));
  const candidate = { sourceSummary: longBody, sourceUrl: "https://primary.example", sourceMaterials, sourceExcerpts: "invalid" };
  assert.equal(buildCandidateSourceMaterialBlocks(candidate).length, 8);
  assert.equal(buildCandidateSupportingSources(candidate).length, 8);
  assert.equal(buildCandidateSourceMaterialBlocks({ sourceMaterials: null }).length, 0);
  assert.equal(buildCandidateSupportingSources({ sourceMaterials: null }).length, 0);
});

test("candidate verification issues distinguish complete and suspicious candidates", () => {
  assert.deepEqual(buildCandidateVerificationIssues({
    website: "https://acme.example", sourceUrls: ["a", "b"], enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  }), []);
  let issues = buildCandidateVerificationIssues({ failureCategory: "identity_mismatch", sourceUrl: "one" });
  assert.equal(issues.length, 4);
  assert.match(issues.at(-1), /实体混淆/);
  issues = buildCandidateVerificationIssues({
    website: "https://acme.example", sourceUrls: ["a", "b"], enrichmentSummary: { strongSources: 1 },
    enrichmentError: "融资主体不清"
  });
  assert.equal(issues.some((issue) => /实体混淆/.test(issue)), true);
});

test("candidate standard time preserves empty, date-only and invalid values", () => {
  assert.equal(formatStandardTime(), "");
  assert.equal(formatStandardTime("2026-07-14"), "2026-07-14");
  assert.equal(formatStandardTime("not-a-date:T"), "not-a-date:T");
  assert.equal(formatStandardTime("2026-07-14T00:00:00+08:00"), "2026-07-13 16:00:00 UTC");
});
