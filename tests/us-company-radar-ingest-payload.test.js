const test = require("node:test");
const assert = require("node:assert/strict");

const { buildCandidateIngestPayload } = require("../us-company/admin-service.js");

test("buildCandidateIngestPayload creates company material from US candidate", () => {
  const payload = buildCandidateIngestPayload({
    id: "candidate_1",
    nameEn: "Acme AI",
    website: "https://acmeai.com",
    oneLinerZh: "Acme AI 是一家美国创业公司。",
    sourceTitle: "Acme AI raises $12M",
    sourceUrl: "https://techcrunch.com/acme-ai",
    sourceExcerpt: "Acme AI raised $12M to build enterprise AI workflow software.",
    fundingDate: "2026-06-29T13:00:00.000Z",
    sourceMaterials: [{
      sourceTitle: "Acme AI official blog",
      sourceUrl: "https://acmeai.com/blog/funding",
      sourceStrength: "strong",
      text: "Acme AI builds enterprise AI workflow software and announced a $12M seed round."
    }, {
      sourceTitle: "harrypotter.fandom.com",
      sourceUrl: "https://harrypotter.fandom.com/wiki/Patronus_Charm",
      sourceStrength: "weak",
      text: "Crawl4AI Error: Document is empty"
    }, {
      sourceTitle: "Tripo AI CEO, Founder, Key Executive Team",
      sourceUrl: "https://www.cbinsights.com/company/tripo-ai/people",
      sourceStrength: "strong",
      text: "Tripo AI competitors include Hypothetic, a company based in Indio, California."
    }, {
      sourceTitle: "Autotrader - page unavailable",
      sourceUrl: "https://www.autotrader.com/cars-for-sale/chevrolet/silverado-1500",
      sourceStrength: "strong",
      text: "Buy New or Used Cars at Autotrader We're sorry, the site is currently unavailable."
    }],
    sourceEvidence: [{ field: "website", value: "https://acmeai.com", sourceUrl: "https://acmeai.com", sourceStrength: "medium" }]
  }, "job_us_company_radar_1");
  assert.equal(payload.origin, "us_company_radar");
  assert.equal(payload.entryType, "公司");
  assert.equal(payload.companyName, "Acme AI");
  assert.equal(payload.materials[0].sourceType, "US公司雷达上下文");
  assert.equal(payload.materials[0].syntheticContext, true);
  assert.match(payload.materials[0].generationInstructions, /US雷达生成要求/);
  assert.doesNotMatch(payload.materials[0].text, /US雷达生成要求/);
  assert.match(payload.materials[0].text, /字段证据/);
  assert.match(payload.materials[0].text, /原始来源正文/);
  assert.match(payload.materials[0].text, /Acme AI raised \$12M/);
  assert.match(payload.materials[0].text, /融资日期：2026-06-29 13:00:00 UTC/);
  assert.doesNotMatch(payload.materials[0].text, /T13:00:00\.000Z/);
  assert.doesNotMatch(payload.materials[0].text, /未披露/);
  assert.match(payload.materials[0].text, /Acme AI builds enterprise AI workflow software/);
  assert.equal(payload.materials[0].supportingSources.length, 2);
  assert.deepEqual(payload.materials[0].supportingSources.map((item) => item.path), [
    "https://techcrunch.com/acme-ai",
    "https://acmeai.com/blog/funding"
  ]);
  assert.doesNotMatch(payload.materials[0].text, /harrypotter|Autotrader|cbinsights|Hypothetic|Indio/i);
});

test("buildCandidateIngestPayload omits missing financing placeholders", () => {
  const payload = buildCandidateIngestPayload({
    id: "candidate_missing",
    nameEn: "Missing AI",
    fundingRound: "未披露",
    fundingAmount: "暂无",
    investors: "N/A",
    sourceTitle: "Missing AI raises seed",
    sourceUrl: "https://example.com/missing-ai",
    sourceExcerpt: "Missing AI raised seed funding for enterprise workflow automation.",
    sourceEvidence: [
      { field: "investors", value: "未披露", sourceUrl: "", sourceStrength: "" },
      { field: "fundingRound", value: "seed", sourceUrl: "https://example.com/missing-ai", sourceStrength: "medium" }
    ]
  }, "job_us_company_radar_missing");
  const text = payload.materials[0].text;
  assert.doesNotMatch(text, /融资轮次：未披露/);
  assert.doesNotMatch(text, /融资金额：暂无/);
  assert.doesNotMatch(text, /投资方：N\/A/);
  assert.doesNotMatch(text, /investors: 未披露/);
  assert.match(text, /fundingRound: seed/);
});

test("US radar ingest material separates company risks from verification issues", () => {
  const payload = buildCandidateIngestPayload({
    id: "candidate_1",
    nameEn: "Arato",
    candidateName: "Software testing startup Arato",
    fundingAmount: "$10M",
    fundingRound: "seed",
    sourceExcerpt: "Israeli startup Arato Software Ltd. is developing AI testing tools.",
    enrichmentSummary: { sourceCount: 1, strongSources: 0 },
    failureCategory: "not_target_company"
  }, "job_us_company_radar_1");
  const text = payload.materials[0].text;
  assert.doesNotMatch(text, /「风险与问题」只能写企业自身的业务、市场、竞争、产品、技术、合规、融资或经营风险/);
  assert.match(payload.materials[0].generationInstructions, /「风险与问题」只能写企业自身的业务、市场、竞争、产品、技术、合规、融资或经营风险/);
  assert.match(text, /US雷达核验问题/);
  assert.match(text, /官网\/domain 未核验/);
  assert.match(text, /存在非目标公司、实体混淆或非企业融资信号/);
});
