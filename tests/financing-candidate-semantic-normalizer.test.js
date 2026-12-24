"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applyAiCandidateSemanticNormalization,
  prepareCandidateForSemanticNormalization
} = require("../radar-company/financing-candidate-semantic-normalizer.js");
const {
  createFinancingCandidateDiscoveryService
} = require("../radar-company/financing-candidate-discovery-service.js");

test("semantic normalizer only accepts AI fields grounded in source quotes", () => {
  const candidate = {
    companyName: "星环聚能",
    investors: "负三角球形托卡马克",
    industry: "一家聚变公司",
    sourceTitle: "星环聚能完成新一轮融资",
    sourceText: "星环聚能是一家聚变能源企业。本轮融资由中科创星领投。"
  };

  const normalized = applyAiCandidateSemanticNormalization(candidate, {
    financingSubjectConfirmed: true,
    companyName: "星环聚能",
    companyNameEvidenceQuote: "星环聚能是一家聚变能源企业",
    investors: [
      { name: "中科创星", evidenceQuote: "本轮融资由中科创星领投" },
      { name: "负三角球形托卡马克", evidenceQuote: "本轮融资由负三角球形托卡马克领投" }
    ],
    industry: "聚变能源",
    industryEvidenceQuote: "星环聚能是一家聚变能源企业",
    targetLibrary: "domestic",
    companyCountryOrRegion: "中国",
    companyCountryEvidenceQuote: "星环聚能是一家中国聚变能源企业",
    confidence: 0.96,
    reason: "原文明确支持"
  }, { minConfidence: 0.7 });

  assert.equal(normalized.companyName, "星环聚能");
  assert.equal(normalized.investors, "中科创星");
  assert.equal(normalized.industry, "聚变能源");
  assert.equal(normalized.semanticNormalization.status, "confirmed");
  assert.equal(normalized.entityRouting.targetLibrary, "unknown");
});

test("semantic normalizer only accepts company library routing grounded in source text", () => {
  const normalized = applyAiCandidateSemanticNormalization({
    companyName: "Acme AI",
    sourceTitle: "Acme AI 完成融资",
    sourceText: "总部位于德国柏林的 Acme AI 完成 A 轮融资。"
  }, {
    financingSubjectConfirmed: true,
    companyName: "Acme AI",
    companyNameEvidenceQuote: "Acme AI 完成 A 轮融资",
    targetLibrary: "overseas",
    companyCountryOrRegion: "德国",
    companyCountryEvidenceQuote: "总部位于德国柏林",
    confidence: 0.94
  });

  assert.deepEqual({ ...normalized.entityRouting, evidenceTrace: undefined }, {
    evidenceTrace: undefined,
    targetLibrary: "overseas",
    countryOrRegion: "德国",
    evidenceQuote: "总部位于德国柏林",
    confidence: 0.94,
    status: "grounded"
  });
});

test("semantic normalizer replaces a financing headline fragment with the grounded Noiz AI subject", () => {
  const normalized = applyAiCandidateSemanticNormalization({
    companyName: "Noiz AI获得金沙江数千万元种子",
    sourceTitle: "Noiz AI获得金沙江数千万元种子融资",
    sourceText: "声音动力Noiz AI是一家AI声音与视频创作公司。近日，Noiz AI已完成数千万元种子轮融资，投资方为金沙江创投。"
  }, {
    financingSubjectConfirmed: true,
    companyName: "Noiz AI",
    companyNameEvidenceQuote: "Noiz AI已完成数千万元种子轮融资",
    investors: [{ name: "金沙江创投", evidenceQuote: "投资方为金沙江创投" }],
    industry: "AI声音与视频创作",
    industryEvidenceQuote: "Noiz AI是一家AI声音与视频创作公司",
    confidence: 0.98,
    reason: "原文明确区分融资主体、金额、轮次和投资方"
  }, { minConfidence: 0.7 });

  assert.equal(normalized.companyName, "Noiz AI");
  assert.equal(normalized.investors, "金沙江创投");
  assert.equal(normalized.industry, "AI声音与视频创作");
  assert.equal(normalized.semanticNormalization.status, "confirmed");
  assert.equal(normalized.semanticNormalization.evidence.companyName, "Noiz AI已完成数千万元种子轮融资");
});

test("semantic normalizer clears semantic regex guesses while AI is unavailable", () => {
  const pending = prepareCandidateForSemanticNormalization({
    companyName: "星环聚能",
    investors: "负三角球形托卡马克",
    industry: "错误行业"
  }, "ai-unavailable");

  assert.equal(pending.investors, "");
  assert.equal(pending.industry, "");
  assert.equal(pending.semanticNormalization.status, "pending");
  assert.equal(pending.semanticNormalization.reason, "ai-unavailable");
});

test("IT Juzi discovery retains pending candidates before separately budgeted semantic AI", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const xml = `<rss><channel><item>
    <title><![CDATA[星环聚能完成新一轮融资]]></title>
    <link>https://example.com/xinghuan</link>
    <description><![CDATA[星环聚能是一家聚变能源企业，负三角球形托卡马克是其技术路线。本轮融资由中科创星领投。]]></description>
    <pubDate>${today}</pubDate>
  </item></channel></rss>`;
  const requests = [];
  const service = createFinancingCandidateDiscoveryService({
    id: () => "candidate_1",
    appendAuditEvent: async () => {},
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      if (url === "https://rss.example.com") return { ok: true, text: async () => xml };
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: "text",
            text: JSON.stringify({
              financingSubjectConfirmed: true,
              companyName: "星环聚能",
              companyNameEvidenceQuote: "星环聚能是一家聚变能源企业",
              investors: [{ name: "中科创星", evidenceQuote: "本轮融资由中科创星领投" }],
              industry: "聚变能源",
              industryEvidenceQuote: "星环聚能是一家聚变能源企业",
              confidence: 0.95,
              reason: "原文明确支持"
            })
          }]
        })
      };
    }
  });

  const config = {
    itjuziRssEnabled: true,
    itjuziRssUrl: "https://rss.example.com",
    lookbackDays: 10,
    timeoutMs: 30000,
    aiSemanticNormalizationEnabled: true,
    aiSemanticNormalizationMaxPerRun: 8,
    aiSemanticNormalizationMinConfidence: 0.7,
    extractionApiKey: "test-key",
    extractionBaseUrl: "https://model.example.com/messages",
    extractionModel: "test-model"
  };
  const pending = await service.fetchItjuziRssCandidates(config);
  assert.equal(requests.length, 1);
  assert.equal(pending[0].semanticNormalization.status, "pending");
  assert.equal(pending[0].semanticNormalization.reason, "awaiting-durable-semantic-work");
  assert.ok(pending[0].sourceText.includes("中科创星"));
  const candidates = [await service.normalizePendingCandidateSemantics(pending[0], config, {
    modelCallBudget: {
      reserve: async input => {
        assert.equal(input.operation, "financing_candidate_semantic_normalization");
        assert.deepEqual(input.operationBudget, { maxCalls: 3, priorCalls: 0 });
        return { ok: true, reservationId: "semantic-call" };
      },
      settle: async () => ({ ok: true })
    }
  })];
  assert.equal(requests.length, 2);
  assert.match(requests[1].options.body, /financingSubjectConfirmed/);
  assert.equal(candidates[0].companyName, "星环聚能");
  assert.equal(candidates[0].investors, "中科创星");
  assert.equal(candidates[0].industry, "聚变能源");
  assert.equal(candidates[0].semanticNormalization.status, "confirmed");
});
