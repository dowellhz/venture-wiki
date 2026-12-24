"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createCompanySourceRelevanceService } = require("../../company/ai/company-source-relevance-service.js");
const { executeCompanyModelRequest } = require("../../ai/company-model-checkpoint-request.js");
const { createIngestService, analyzeMaterialLocally, normalizeAnalysisResult } = require("../../ingest/ingest-service.js");
const { createWikiTextNormalizer } = require("../../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES, investmentFieldTaxonomy } = require("../../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../../text/text-cleaning.js");
function createPublicationGenerationFixture({ id, title, repository, modelBudgetContextService }) {
  const counters = { generations: 0, identityReviews: 0, searches: 0, preparationSearches: 0, targetedSearches: 0, archives: 0 };
  const normalizer = createWikiTextNormalizer({ templates, intakeRules: INTAKE_RULES, companySummarySectionMaxLength: 300,
    cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers });
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const service = createIngestService({
    ingestStateRepository: { ...repository, prepareApprovalState: async state => state }, modelBudgetContextService,
    readState: async () => assert.fail("must not fall back to app state"), writeState: async () => assert.fail("must not replace app state"),
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }), buildSearchSummaryMaterialText: () => "",
      fetchCompanyInfoByQueries: async (_name, _queries, context) => {
        counters.searches++;
        if (context.queryLimit) counters.preparationSearches++; else counters.targetedSearches++;
        const body = `${title}于2025年8月完成种子轮融资1000万元，投资方为测试基金。公司为企业提供数据管理软件，产品用于资料检索、业务分析与自动化工作流。`;
        return { urls: ["https://example.test/seed"], pages: [{ url: "https://example.test/seed", title: `${title}种子轮融资公告`, rawText: body.repeat(4) }], text: body.repeat(4) };
      }
    },
    researchAgentService: { enrichCompanyMaterial: async () => ({ plan: { gaps: [], queries: [] }, urls: [], pages: [], text: "" }) },
    modelAnalysisService: {
      ...createCompanySourceRelevanceService({
        getModelConfig: () => ({ model: "fixture", provider: "fixture", baseUrl: "https://model.invalid", requiresApiKey: false }),
        appendAuditEvent: async () => {}, recordUsage: async () => {}, parseJsonObject: JSON.parse,
        fetchImpl: async (_url, options) => {
          counters.identityReviews++;
          const inputs = JSON.parse(JSON.parse(options.body).messages[1].content).pages;
          return { ok: true, json: async () => ({ usage: { total_tokens: 50 }, choices: [{ message: { content: JSON.stringify({
            reviews: inputs.map(page => ({ index: page.index, decision: "same", decisionConfidence: 0.99,
              reason: "固定测试来源包含目标公司融资信息", evidenceQuote: page.text.slice(0, 80) }))
          }) } }] }) };
        }
      }), analyzeMaterial: async (material, context) => {
      const result = normalizeAnalysisResult({ ...analyzeMaterialLocally(material, deps), title, type: "公司", engine: "deepseek", confidence: "0.99",
        summary: `${title}是一家企业数据软件公司。`, companyIntro: `${title}提供企业数据软件，支持资料检索、业务分析与自动化。`,
        sections: { 公司简介: `${title}提供企业数据软件。`, 核心业务: "企业资料检索与数据管理软件。",
          本轮融资: "2026年9月完成A轮融资5000万元。", 融资历史: context.restrictAnalysisToTargetFields ? "2025年8月完成种子轮融资1000万元，投资方为测试基金。" : "" }
      }, deps);
      const operation = context.restrictAnalysisToTargetFields ? "target-analysis" : "initial-analysis";
      const execution = await executeCompanyModelRequest({ config: { model: "fixture", provider: "fixture", baseUrl: "https://model.invalid" },
        operation, messages: [{ role: "user", content: material.text }], context, timeoutMs: 1000,
        appendAuditEvent: async () => {}, recordUsage: async () => {}, tracePrompt: async () => {}, traceResponse: async () => {},
        fetchImpl: async () => { counters.generations++; return { ok: true, json: async () => ({
          usage: { total_tokens: 100 }, choices: [{ message: { content: JSON.stringify(result) } }]
        }) }; }, parseResponse: response => JSON.parse(response.choices[0].message.content)
      }, operation);
      return execution.value;
    } }, entityExtractionService: { extractEntities: async () => [] },
    materialArchive: { archiveMaterial: async () => { counters.archives++; return "/tmp/publication-fixture.md"; } },
    autoApproveDraft: async ({ state, draftId }) => {
      const draft = state.drafts.find(value => value.id === draftId); assert.ok(draft);
      state.entries.push({ ...draft, id, status: "已发布" });
      return { ok: true, entryId: id, publicationEffects: { version: 1, event: {}, effects: [] } };
    },
    templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, minParsedTextLength: 20,
    throwIfAborted: signal => { if (signal?.aborted) throw signal.reason; },
    id: prefix => `${id}-${prefix}-${randomUUID()}`, now: () => "2026-09-29T00:00:00.000Z", normalizer
  });
  return { service, counters };
}
module.exports = { createPublicationGenerationFixture };
