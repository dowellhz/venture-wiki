"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");

const testEnv = {};
const { normalizeCitations } = require("../qa/citation-normalizer.js");
const {
  buildCitationProvenanceQuery,
  hasNumericEvidenceCoverage
} = require("../qa/citation-provenance-policy.js");
const { buildAnswerContexts } = require("../qa/context-builder.js");
const { createQaService } = require("../qa/qa-service.js");
const { buildQaRetrievalStrategy } = require("../qa/retrieval-strategy.js");

const CLAIM = "2024-2026年期间，LLM推理成本预计将下降70-90%，其中模型架构优化贡献约30%，推理系统优化贡献约40%，量化等压缩技术贡献约30%。";

test("citation provenance intent requires external evidence", () => {
  const strategy = buildQaRetrievalStrategy(`${CLAIM} 这个引用来源是？`);

  assert.equal(strategy.intents.includes("citation_provenance"), true);
  assert.equal(strategy.requiresExternalEvidence, true);
  assert.equal(strategy.sourcePriority[0], "web");
  assert.equal(strategy.methods.includes("archive"), true);
});

test("citation normalization resolves C ids by context position and keeps canonical source metadata", () => {
  const contexts = [
    {
      id: "wiki",
      entryTitle: "报告",
      sourceTitle: "Wiki条目正文",
      sourceType: "wiki",
      externalEvidence: false,
      text: CLAIM
    },
    {
      id: "external",
      entryTitle: "报告",
      sourceId: "source-2",
      sourceTitle: "外部研究",
      sourceType: "web",
      externalEvidence: true,
      url: "https://example.com/research",
      text: CLAIM
    }
  ];

  const citations = normalizeCitations([{
    id: "C2",
    sourceId: "wrong-source",
    sourceTitle: "模型编造标题",
    url: "https://wrong.example"
  }], contexts, { externalOnly: true, fallbackToContexts: false });

  assert.deepEqual(citations, [{
    id: "C2",
    title: "报告",
    sourceId: "source-2",
    sourceTitle: "外部研究",
    url: "https://example.com/research",
    markdownPath: "",
    sourceType: "web",
    externalEvidence: true
  }]);
});

test("Wiki entry context no longer inherits the first saved source", async () => {
  const contexts = await buildAnswerContexts({
    entries: [{
      id: "entry-1",
      title: "Token效率报告",
      status: "已发布",
      summary: CLAIM,
      sections: {},
      sourceIds: ["source-1"]
    }],
    sources: [{
      id: "source-1",
      title: "外部页面",
      path: "https://example.com/unrelated",
      parsedText: "来源正文不应拼入 Wiki 上下文。"
    }]
  }, CLAIM, {
    entryId: "entry-1",
    strategy: {
      intents: ["general"],
      keywords: ["Token效率"],
      methods: ["wiki"],
      sourcePriority: ["wiki"]
    },
    audit: { record: async () => {} }
  });

  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].sourceType, "wiki");
  assert.equal(contexts[0].sourceId, "");
  assert.equal(contexts[0].url, "");
  assert.equal(contexts[0].externalEvidence, false);
  assert.doesNotMatch(contexts[0].text, /来源正文不应拼入/);
});

test("generated report text never inherits one of its external page URLs", async () => {
  const state = buildGeneratedReportState({ pageText: "Unrelated external page." });
  const contexts = await buildAnswerContexts(state, CLAIM, {
    entryId: "entry-1",
    strategy: {
      intents: ["general"],
      keywords: ["70-90%"],
      methods: ["sourceKeyword"],
      sourcePriority: ["uploaded"]
    },
    audit: { record: async () => {} }
  });

  const generatedReportContext = contexts.find((context) => context.retrievalMethod === "sourceKeyword");
  assert.ok(generatedReportContext);
  assert.equal(generatedReportContext.externalEvidence, false);
  assert.equal(generatedReportContext.url, "");
  assert.match(generatedReportContext.text, /70-90%/);
});

test("archived public-page vectors remain external evidence for generated reports", async () => {
  const state = buildGeneratedReportState({ pageText: CLAIM });
  const contexts = await buildAnswerContexts(state, CLAIM, {
    entryId: "entry-1",
    strategy: {
      intents: ["citation_provenance"],
      keywords: ["70-90%"],
      methods: ["vector"],
      sourcePriority: ["vector"],
      requiresExternalEvidence: true
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{
        id: "vector-1",
        source_id: "source-1",
        source_title: "External research",
        content: CLAIM,
        metadata: {
          markdownPath: "/archive/public-pages/page-01.md"
        }
      }]
    },
    embeddingService: {
      embedTexts: async (queries) => queries.map(() => [0.1, 0.2])
    },
    audit: { record: async () => {} }
  });

  const vectorContext = contexts.find((context) => context.retrievalMethod === "vector");
  assert.ok(vectorContext);
  assert.equal(vectorContext.externalEvidence, true);
  assert.equal(vectorContext.markdownPath, "/archive/public-pages/page-01.md");
});

test("vector rows without a known source or external locator are not external evidence", async () => {
  const state = buildGeneratedReportState({ pageText: CLAIM });
  state.entries[0].sourceIds = ["missing-source"];
  state.sources = [];
  const contexts = await buildAnswerContexts(state, CLAIM, {
    entryId: "entry-1",
    strategy: {
      intents: ["citation_provenance"],
      keywords: ["70-90%"],
      methods: ["vector"],
      sourcePriority: ["vector"],
      requiresExternalEvidence: true
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{
        id: "vector-unknown",
        source_id: "missing-source",
        source_title: "Unknown vector",
        content: CLAIM,
        metadata: {}
      }]
    },
    embeddingService: {
      embedTexts: async (queries) => queries.map(() => [0.1, 0.2])
    },
    audit: { record: async () => {} }
  });

  const vectorContext = contexts.find((context) => context.retrievalMethod === "vector");
  assert.ok(vectorContext);
  assert.equal(vectorContext.externalEvidence, false);
});

test("numeric provenance coverage rejects topically related external pages", () => {
  const target = buildCitationProvenanceQuery("这个引用来源是？", [{ text: CLAIM }]);
  const contexts = [{
    text: "GPTQ quantization reduces one model from 16 GB to 7 GB and improves inference efficiency."
  }];

  assert.equal(hasNumericEvidenceCoverage(target, contexts), false);
  assert.equal(hasNumericEvidenceCoverage(target, [{ text: CLAIM.replace("70-90%", "70% 至 90%") }]), true);
});

test("entry QA returns unverified instead of citing an unrelated generated-report page", async () => {
  let modelCalled = false;
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => buildGeneratedReportState({
      pageText: "GPTQ quantization reduces model memory by about 60%."
    }),
    getModelConfig: () => ({ requiresApiKey: false }),
    appendAuditEvent: async () => {},
    normalizeCitations,
    fetchImpl: async () => {
      modelCalled = true;
      throw new Error("model should not be called when numeric evidence is absent");
    }
  });

  const result = await service.answerQuestion({
    entryId: "entry-1",
    question: `${CLAIM} 这个引用来源是？`
  });

  assert.equal(result.ok, true);
  assert.equal(modelCalled, false);
  assert.equal(result.provenanceStatus, "unverified");
  assert.equal(result.citations.length, 0);
  assert.match(result.answer, /没有找到能直接核验|不能作为自身结论的外部证据/);
  assert.equal(result.answerAudit.coverage, 0);
  assert.deepEqual(result.answerAudit.warnings, ["缺少可核验外部来源", "证据覆盖不足"]);
});

test("entry QA cites a directly supporting external page", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  try {
    const service = createQaService({
      readRuntimeEnv: key => testEnv[key],
      readQaState: async () => buildGeneratedReportState({ pageText: CLAIM }),
      getModelConfig: () => ({
        baseUrl: "https://api.deepseek.com",
        model: "test-model"
      }),
      appendAuditEvent: async () => {},
      normalizeCitations,
      fetchImpl: async (_url, request) => {
        const body = JSON.parse(request.body);
        assert.match(body.messages[0].content, /Wiki 条目正文和生成报告自身不是外部证据/);
        assertTextFragment(body.messages[1].content, "https://example.com/supporting-research");
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  answer: "该结论由外部研究直接支持。[C1]",
                  citations: [{ id: "C1" }],
                  provenanceStatus: "supported"
                })
              }
            }]
          })
        };
      }
    });

    const result = await service.answerQuestion({
      entryId: "entry-1",
      question: `${CLAIM} 这个引用来源是？`
    });

    assert.equal(result.ok, true);
    assert.equal(result.provenanceStatus, "supported");
    assert.equal(result.citations.length, 1);
    assert.equal(result.citations[0].url, "https://example.com/supporting-research");
    assert.equal(result.citations[0].externalEvidence, true);
    assert.equal(result.answerAudit.status, "通过");
    assert.deepEqual(result.answerAudit.warnings, []);
  } finally {
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
  }
});

function buildGeneratedReportState({ pageText }) {
  return {
    entries: [{
      id: "entry-1",
      title: "AI生产时代的Token效率",
      type: "行业",
      status: "已发布",
      summary: CLAIM,
      sections: {},
      sourceIds: ["source-1"]
    }],
    sources: [{
      id: "source-1",
      title: "AI生产时代的Token效率 Deep Research.md",
      type: "Open Deep Research",
      channel: "行业 Deep Research",
      path: "open-deep-research://industry/technical/token-efficiency",
      parsedText: CLAIM,
      publicPages: [{
        url: "https://example.com/supporting-research",
        title: "External research",
        rawText: pageText
      }]
    }]
  };
}
