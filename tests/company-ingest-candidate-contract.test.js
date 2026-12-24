const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildCompanyIngestCandidateIdentityKey,
  createCompanyIngestCandidate,
  looksLikeCompanyDescriptionName,
  looksLikeFinancingHeadlineName
} = require("../company/ingest-candidate-contract.js");

test("company ingest candidate contract separates raw title, display name and source text", () => {
  const candidate = createCompanyIngestCandidate({
    companyName: "10Beauty",
    rawCompanyName: "10Beauty得2350万美元B轮",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908?from=rss",
    sourceTitle: "10Beauty得2350万美元B轮融资",
    sourceText: "10Beauty是美国一家智能美甲服务提供商。近日，10Beauty获得2350万美元B轮融资。",
    round: "B轮",
    amount: "2350万美元",
    investors: "Story Ventures"
  });

  assert.equal(candidate.companyName, "10Beauty");
  assert.equal(candidate.rawCompanyName, "10Beauty得2350万美元B轮");
  assert.equal(candidate.displayName, "10Beauty");
  assert.equal(candidate.identityKey, "https://www.itjuzi.com/investevent/14699908");
  assert.equal(candidate.validation.ok, true);
  assert.equal(candidate.source.text.includes("美国一家智能美甲服务提供商"), true);
});

test("company ingest candidate contract rejects financing headlines as company names", () => {
  const candidate = createCompanyIngestCandidate({
    companyName: "10Beauty得2350万美元B轮",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    round: "B轮",
    amount: "2350万美元"
  });

  assert.equal(looksLikeFinancingHeadlineName(candidate.companyName), true);
  assert.equal(candidate.validation.ok, false);
  assert.equal(candidate.validation.issues.some((issue) => issue.code === "company-name-financing-headline"), true);
});

test("company ingest candidate contract rejects descriptive fragments as company names", () => {
  const candidate = createCompanyIngestCandidate({
    companyName: "10Beauty是美国一家智能美甲服务",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    sourceText: "10Beauty是美国一家智能美甲服务提供商。"
  });

  assert.equal(looksLikeCompanyDescriptionName(candidate.companyName), true);
  assert.equal(candidate.validation.ok, false);
  assert.equal(candidate.validation.issues.some((issue) => issue.code === "company-name-description-fragment"), true);
});

test("company ingest candidate contract rejects subject predicate descriptions without enumerating industries", () => {
  const candidate = createCompanyIngestCandidate({
    companyName: "多可机器人是工业场景的具身智能机器人",
    sourceUrl: "https://example.com/duoke",
    sourceText: "多可机器人是工业场景的具身智能机器人。"
  });

  assert.equal(looksLikeCompanyDescriptionName(candidate.companyName), true);
  assert.equal(candidate.validation.ok, false);
  assert.equal(candidate.validation.issues.some((issue) => issue.code === "company-name-description-fragment"), true);
});

test("company ingest candidate contract keeps compact names containing connector characters", () => {
  const candidate = createCompanyIngestCandidate({
    companyName: "凡是科技",
    sourceUrl: "https://example.com/fanshi"
  });

  assert.equal(looksLikeCompanyDescriptionName(candidate.companyName), false);
  assert.equal(candidate.validation.ok, true);
});

test("company ingest candidate identity prefers source url over mutable company name", () => {
  assert.equal(
    buildCompanyIngestCandidateIdentityKey({
      companyName: "10Beauty是美国一家智能美甲服务",
      sourceUrl: "https://www.itjuzi.com/investevent/14699908?from=rss",
      round: "B轮"
    }),
    "https://www.itjuzi.com/investevent/14699908"
  );
  assert.equal(
    buildCompanyIngestCandidateIdentityKey({
      companyName: "10Beauty",
      sourceUrl: "https://www.itjuzi.com/investevent/14699908",
      round: "B轮"
    }),
    "https://www.itjuzi.com/investevent/14699908"
  );
});
