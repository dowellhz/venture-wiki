"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  buildPlannerMessages,
  createContentConnectionPlannerAiService
} = require("../content-relation/content-connection-planner-ai-service.js");
const {
  buildContentConnectionMaterial
} = require("../content-relation/content-connection-entry-material.js");
const {
  createContentConnectionCandidateService
} = require("../content-relation/content-connection-candidate-service.js");
const {
  normalizeContentConnectionPlans
} = require("../content-relation/content-connection-normalizer.js");
const {
  createContentConnectionPlannerService
} = require("../content-relation/content-connection-planner-service.js");
const {
  createPostgresContentConnectionCandidateRepository
} = require("../storage/postgres/content-relation/postgres-content-connection-candidate-repository.js");

test("candidate recall fuses channels by stable entry id and hydrates actual content", async () => {
  const entries = {
    report_2: report("report_2", "具身智能商业化", "目标证据说明商业化速度提升。"),
    report_3: report("report_3", "机器人供应链", "供应链成本仍然较高。")
  };
  const service = createContentConnectionCandidateService({
    repository: {
      readRelationOverlapCandidates: async () => [
        { id: "report_2", title: "具身智能商业化", sourceType: "relation_overlap" }
      ],
      readVectorCandidates: async () => [
        { id: "report_2", title: "具身智能商业化", sourceType: "vector" },
        { id: "report_3", title: "机器人供应链", sourceType: "vector" }
      ],
      readTemporalCandidates: async () => [
        { id: "report_3", title: "机器人供应链", sourceType: "temporal" }
      ]
    },
    postgresWikiStore: {
      readEntryById: async (id) => entries[id] || null
    }
  });

  const result = await service.recall(report("report_1", "机器人年度研究", "来源正文"));

  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates.map((item) => item.id), ["report_2", "report_3"]);
  assert.deepEqual(result.candidates[0].retrievalMethods, ["relation_overlap", "vector"]);
  assert.equal(result.candidates[0].material.sections["核心判断"].includes("目标证据"), true);
});

test("content material preserves the tail of long sections and later sections", () => {
  const material = buildContentConnectionMaterial({
    ...report("report_1", "长报告", "A".repeat(10_000) + "末尾事实"),
    sections: {
      "长章节": "A".repeat(10_000) + "末尾事实",
      "后续章节": "后续栏目中的独立事实"
    }
  }, { maxChars: 2_000, sectionMaxChars: 1_200 });

  assert.match(material.sections["长章节"], /末尾事实$/);
  assert.equal(material.sections["后续章节"].includes("后续栏目中的独立事实"), true);
});

test("candidate repository resolves vector results through stable metadata entry ids", async () => {
  let captured = null;
  const repository = createPostgresContentConnectionCandidateRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = {
          sql: String(sql).replace(/\s+/g, " ").trim(),
          params
        };
        return { rows: [] };
      }
    }
  });

  await repository.readVectorCandidates({ ownerEntryId: "report_1", limit: 12 });

  assert.match(captured.sql, /metadata->>'entryId' = \$1/);
  assert.match(captured.sql, /JOIN wiki_entries entry ON entry\.id = chunk\.metadata->>'entryId'/);
  assert.match(captured.sql, /entry\.status = '已发布'/);
  assert.match(captured.sql, /jsonb_array_length\(chunk\.embedding_json\) = chunk\.embedding_dim/);
  assert.match(captured.sql, /chunk\.embedding_dim = owner_embedding\.embedding_dim/);
  assert.match(captured.sql, /embedding_json::text/);
  assert.deepEqual(captured.params, ["report_1", 12]);
});

test("company context candidates come only from canonical report-company assertions", async () => {
  let captured = null;
  const repository = createPostgresContentConnectionCandidateRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: String(sql).replace(/\s+/g, " ").trim(), params };
        return { rows: [] };
      }
    }
  });

  await repository.readCompanyContextCandidates({
    ownerEntryId: "report_1",
    limit: 10
  });

  assert.match(captured.sql, /report_mentions_company/);
  assert.match(captured.sql, /object\.canonical_ref_type = 'wiki_entry'/);
  assert.match(captured.sql, /entry\.entry_type = '公司'/);
  assert.deepEqual(captured.params, ["report_1", 10]);
});

test("normalizer accepts a dual-evidence report context connection to a company", () => {
  const candidates = normalizeContentConnectionPlans({
    owner: {
      entryId: "report_1",
      title: "企业 AI 行业报告",
      displayType: "report",
      updatedAt: "2026-07-31T00:00:00.000Z",
      sections: { 市场: "行业报告说明推理成本下降正在改变企业采购。" }
    },
    candidates: [{
      id: "company_1",
      title: "星河科技",
      updatedAt: "2026-07-30T00:00:00.000Z",
      contentHash: "company_hash",
      retrievalMethods: ["company_context"],
      material: {
        displayType: "company",
        sections: { 核心业务: "星河科技提供低成本企业推理平台。" }
      }
    }],
    plans: [{
      targetEntryId: "company_1",
      predicate: "report_contextualizes_company",
      sourceSection: "市场",
      sourceQuote: "推理成本下降正在改变企业采购",
      targetSection: "核心业务",
      targetQuote: "星河科技提供低成本企业推理平台",
      confidence: 0.95,
      reason: "报告解释了推理成本变化为何会直接影响该公司的企业平台需求。"
    }],
    sourceRevision: "report_hash",
    plannerKey: "content_connection_planner_v1",
    plannerVersion: "content_connection_v1"
  });

  assert.equal(candidates.length, 1);
  assert.equal(
    candidates[0].proposedAssertion.assertion.predicate,
    "report_contextualizes_company"
  );
  assert.equal(candidates[0].proposedAssertion.nodes[1].displayType, "company");
});

test("normalizer accepts only whitelisted targets with exact dual-entry quotes", () => {
  const owner = {
    entryId: "report_1",
    title: "机器人年度研究",
    displayType: "report",
    updatedAt: "2026-07-30T00:00:00.000Z",
    sections: { "核心判断": "量产节奏已从试点阶段进入批量交付阶段。" }
  };
  const target = {
    id: "report_2",
    title: "具身智能商业化",
    updatedAt: "2026-07-29T00:00:00.000Z",
    contentHash: "target_hash",
    retrievalMethods: ["vector", "relation_overlap"],
    material: {
      displayType: "report",
      sections: { "市场进展": "此前报告判断行业仍处于小规模客户验证阶段。" }
    }
  };
  const candidates = normalizeContentConnectionPlans({
    owner,
    candidates: [target],
    plans: [{
      targetEntryId: "report_2",
      predicate: "content_updates_content",
      sourceSection: "核心判断",
      sourceQuote: "量产节奏已从试点阶段进入批量交付阶段。",
      targetSection: "市场进展",
      targetQuote: "此前报告判断行业仍处于小规模客户验证阶段。",
      confidence: 0.96,
      reason: "新报告用批量交付事实更新了旧报告的小规模验证判断。"
    }, {
      targetEntryId: "invented_id",
      predicate: "content_supplements_content",
      sourceSection: "核心判断",
      sourceQuote: "量产节奏已从试点阶段进入批量交付阶段。",
      targetSection: "市场进展",
      targetQuote: "伪造引文",
      confidence: 1,
      reason: "这是模型创造的目标，不应被接受。"
    }],
    sourceRevision: "source_hash",
    plannerKey: "content_connection_planner_v1",
    plannerVersion: "content_connection_v1",
    actor: "测试"
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].candidateType, "editorial_connection");
  assert.equal(candidates[0].data.targetEntryId, "report_2");
  assert.deepEqual(
    candidates[0].proposedAssertion.evidence.map((item) => item.data.side),
    ["source", "target"]
  );
});

test("planner keeps accepted relations untouched when AI planning fails", async () => {
  let retracted = 0;
  let recorded = 0;
  const service = createContentConnectionPlannerService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => report("report_1", "机器人年度研究", "正文证据")
    },
    repository: {
      retractStaleProjectionAssertions: async () => {
        retracted += 1;
        return Result.ok();
      },
      saveCandidates: async () => Result.ok(),
      recordProjectionRun: async () => {
        recorded += 1;
        return Result.ok();
      }
    },
    candidateService: {
      recall: async () => Result.ok({
        candidates: [{
          id: "report_2",
          title: "目标报告",
          material: { sections: {} }
        }],
        channels: {},
        vectorReady: false
      })
    },
    aiService: {
      isEnabled: () => true,
      planConnections: async () => Result.fail("model timeout")
    }
  });

  const result = await service.planEntry("report_1", { sourceRevision: "source_hash" });

  assert.equal(result.ok, false);
  assert.equal(retracted, 0);
  assert.equal(recorded, 0);
});

test("planner defers without retracting relations until the search index is ready", async () => {
  let retracted = 0;
  const runs = [];
  const service = createContentConnectionPlannerService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => report("report_1", "机器人年度研究", "正文证据")
    },
    repository: {
      retractStaleProjectionAssertions: async () => {
        retracted += 1;
        return Result.ok();
      },
      recordProjectionRun: async (input) => {
        runs.push(input);
        return Result.ok();
      }
    },
    candidateService: {
      recall: async () => Result.ok({
        candidates: [],
        channels: { relation_overlap: 0, vector: 0, temporal: 0 },
        channelErrors: [],
        vectorReady: false
      })
    },
    aiService: {
      isEnabled: () => true,
      planConnections: async () => assert.fail("AI should wait for candidate readiness")
    }
  });

  const result = await service.planEntry("report_1", { sourceRevision: "source_hash" });

  assert.equal(result.deferred, true);
  assert.equal(retracted, 0);
  assert.equal(runs[0].status, "deferred");
  assert.equal(runs[0].data.reason, "search_index_not_ready");
});

test("planner prompt permits empty output and requires semantic dual-side evidence", () => {
  const messages = buildPlannerMessages({
    owner: { entryId: "report_1" },
    candidates: [{ targetEntryId: "report_2" }]
  });

  assert.match(messages[0].content, /允许返回空数组/);
  assert.match(messages[0].content, /同时提供来源条目和目标条目的逐字短引文/);
  assert.match(messages[0].content, /不要因为主题相近/);
  assert.match(messages[0].content, /report_contextualizes_company/);
  assert.match(messages[1].content, /report_2/);
});

test("planner AI honors the runtime timeout supplied by service composition", async () => {
  let capturedTimeoutMs = 0;
  const service = createContentConnectionPlannerAiService({
    getModelConfig: () => ({
      baseUrl: "https://model.test/v1/chat/completions",
      model: "test-model",
      apiKey: "secret"
    }),
    signalWithTimeout: (_signal, timeoutMs) => {
      capturedTimeoutMs = timeoutMs;
      return {
        signal: null,
        clear() {},
        timedOut: () => false
      };
    },
    timeoutMs: 120_000,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: "{\"connections\":[]}" } }]
      })
    }),
    recordUsage: async () => {}
  });

  const result = await service.planConnections({
    owner: { entryId: "report_1" },
    candidates: []
  });

  assert.equal(result.ok, true);
  assert.equal(capturedTimeoutMs, 120_000);
});

test("planner AI fails closed across incomplete model configurations", async () => {
  const missingConfig = createContentConnectionPlannerAiService();
  assert.equal(missingConfig.isEnabled(), false);
  assert.deepEqual(await missingConfig.planConnections(), Result.ok({
    skipped: true,
    reason: "model-not-configured",
    connections: []
  }));

  const missingModel = createContentConnectionPlannerAiService({
    getModelConfig: () => ({ baseUrl: "https://model.test/v1", apiKey: "secret" })
  });
  assert.equal(missingModel.isEnabled(), false);

  const missingCredential = createContentConnectionPlannerAiService({
    getModelConfig: () => ({ baseUrl: "https://model.test/v1", model: "test-model" })
  });
  assert.equal(missingCredential.isEnabled(), false);
});

test("planner AI supports anonymous providers and normalizes non-array connections", async () => {
  let requestUrl = "";
  let requestHeaders = null;
  let usageMeta = null;
  const service = createContentConnectionPlannerAiService({
    getModelConfig: () => ({
      baseUrl: "https://anonymous-model.test/v1/",
      model: "anonymous-model",
      requiresApiKey: false,
      provider: ""
    }),
    signalWithTimeout: () => ({
      signal: null,
      clear() {},
      timedOut: () => false
    }),
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestHeaders = options.headers;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "{\"connections\":null}" } }],
          usage: { prompt_tokens: 5, completion_tokens: 3 }
        })
      };
    },
    recordUsage: async (_appendAuditEvent, value) => {
      usageMeta = value;
    }
  });

  assert.equal(service.isEnabled(), true);
  const result = await service.planConnections();

  assert.equal(result.ok, true);
  assert.deepEqual(result.connections, []);
  assert.equal(requestUrl, "https://anonymous-model.test/v1/chat/completions");
  assert.equal("Authorization" in requestHeaders, false);
  assert.equal(usageMeta.provider, "deepseek");
  assert.equal(usageMeta.meta.entryId, "");
});

function report(id, title, body) {
  return {
    id,
    title,
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    researchTemplate: "industry_research",
    updatedAt: "2026-07-30T00:00:00.000Z",
    sections: { "核心判断": body }
  };
}
