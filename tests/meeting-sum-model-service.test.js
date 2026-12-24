"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const {
  createMeetingSumModelService
} = require("../meeting-sum/meeting-sum-model-service.js");
const {
  buildDocumentAnalysisMessages,
  buildDocumentCoverageAuditMessages,
  buildReportSynthesisMessages
} = require("../meeting-sum/meeting-sum-prompt-service.js");

test("meeting-sum prompts absorb useful meeting details into company sections without a raw PDF appendix", () => {
  const documentPrompt = buildDocumentAnalysisMessages()[0].content;
  const auditPrompt = buildDocumentCoverageAuditMessages()[0].content;
  const synthesisPrompt = buildReportSynthesisMessages()[0].content;

  assert.match(documentPrompt, /不再设置 PDF 原文复述附录/);
  assert.match(documentPrompt, /观点、决策、计划、问题、待办和风险也要形成 claim/);
  assert.match(auditPrompt, /均已映射为 claim/);
  assert.match(synthesisPrompt, /不设置 PDF 内容详述或逐页复述栏目/);
});

test("meeting-sum model service parses company and focus from the full sum instruction", async () => {
  const calls = [];
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async (input) => {
        calls.push(input.operation);
        return Result.ok({
          value: {
            companyName: "无涯智远",
            focusTopics: ["核心技术", "融资历史"],
            knownFacts: []
          }
        });
      }
    }
  });

  const result = await service.parseRequest({
    instructions: "整理无涯智远的完整公司概要，重点核实核心技术和融资历史。"
  });

  assert.equal(result.ok, true);
  assert.equal(result.request.requestedCompanyName, "无涯智远");
  assert.deepEqual(result.request.focusTopics, ["核心技术", "融资历史"]);
  assert.deepEqual(calls, ["meeting_sum_request_parse"]);
});

test("meeting-sum model service retries an empty instruction parse once", async () => {
  let calls = 0;
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return Result.ok({
          value: calls === 1
            ? { companyName: "", focusTopics: [], knownFacts: [] }
            : { companyName: "无涯智远", focusTopics: ["团队"], knownFacts: [] }
        });
      }
    }
  });

  const result = await service.parseRequest({ instructions: "无涯智远，重点看团队。" });

  assert.equal(result.request.requestedCompanyName, "无涯智远");
  assert.deepEqual(result.request.focusTopics, ["团队"]);
  assert.equal(calls, 2);
});

test("meeting-sum model service normalizes PDF claims without filling absent values", async () => {
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          identity: {
            canonicalName: "星河科技",
            legalName: "星河科技有限公司",
            confidence: 0.94,
            ambiguous: false
          },
          technologies: [{
            name: "XLM",
            technologyType: "inference_engine",
            comparisonTargets: ["MindIE", "SGLang"],
            claimIds: ["claim-1"]
          }],
          claims: [{
            id: "claim-1",
            text: "XLM 支持 DeepSeek 全系列模型",
            domain: "products",
            claimCategory: "model_compatibility",
            productName: "XLM",
            technologyName: "XLM",
            technologyType: "inference_engine",
            relatedEntities: ["DeepSeek"],
            metric: "supported_model_family",
            value: "",
            page: 2,
            confidence: 0.9
          }]
        }
      })
    },
    now: () => "2026-07-29T00:00:00.000Z"
  });
  const result = await service.analyzeDocument({
    request: { requestedCompanyName: "星河科技" },
    document: {
      id: "pdf",
      source: { id: "pdf" },
      pages: [{ page: 2, text: "XLM 支持 DeepSeek 全系列模型。".repeat(20) }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.identity.canonicalName, "星河科技");
  assert.equal(result.analysis.claims[0].value, null);
  assert.deepEqual(result.analysis.claims[0].sourceRefs, ["pdf"]);
  assert.equal(result.analysis.claims[0].claimCategory, "model_compatibility");
  assert.equal(result.analysis.claims[0].productName, "XLM");
  assert.deepEqual(result.analysis.claims[0].relatedEntities, ["DeepSeek"]);
  assert.equal(result.analysis.technologies[0].name, "XLM");
  assert.equal(result.analysis.technologies[0].technologyType, "inference_engine");
  assert.deepEqual(result.analysis.technologies[0].comparisonTargets, ["MindIE", "SGLang"]);
});

test("meeting-sum model service runs a second AI pass to recover omitted PDF details", async () => {
  const operations = [];
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async (input) => {
        operations.push(input.operation);
        if (input.operation === "meeting_sum_document_analysis") {
          return Result.ok({
            value: {
              identity: {
                canonicalName: "无涯智远",
                confidence: 0.9,
                ambiguous: false
              },
              claims: [{
                id: "team-1",
                text: "张牧涵为核心团队成员",
                domain: "leadership",
                page: 1
              }]
            }
          });
        }
        return Result.ok({
          value: {
            claims: [{
              id: "strategy-1",
              text: "中长期计划拓展 AI for Science",
              domain: "strategy",
              page: 2
            }]
          }
        });
      }
    }
  });

  const result = await service.analyzeDocument({
    request: { requestedCompanyName: "无涯智远" },
    document: {
      id: "pdf",
      source: { id: "pdf" },
      pages: [
        { page: 1, text: "张牧涵为核心团队成员。" },
        { page: 2, text: "中长期计划拓展 AI for Science。" }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(operations, [
    "meeting_sum_document_analysis",
    "meeting_sum_document_coverage_audit"
  ]);
  assert.deepEqual(result.analysis.claims.map((claim) => claim.id), ["team-1", "strategy-1"]);
  assert.deepEqual(result.analysis.coverageAudit, {
    attemptedBatches: 1,
    completedBatches: 1,
    failures: []
  });
});

test("meeting-sum model service uses the exhaustive digest as a checked PDF extraction checklist", async () => {
  const payloads = [];
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async (input) => {
        payloads.push(JSON.parse(input.messages[1].content));
        return Result.ok({
          value: {
            identity: {
              canonicalName: "RedX",
              confidence: 0.45,
              ambiguous: true
            },
            claims: [{
              id: "xlm-1",
              text: "XLM 支持国产芯片推理",
              domain: "technology",
              page: 3
            }]
          }
        });
      }
    }
  });

  const result = await service.analyzeDocument({
    request: { requestedCompanyName: "RedX" },
    document: {
      id: "pdf",
      source: { id: "pdf" },
      pages: [{ page: 3, text: "会议围绕 XLM 推理引擎展开。" }]
    },
    materialDigest: {
      items: [
        { page: 3, topic: "核心技术", kind: "fact", text: "XLM 支持国产芯片推理" },
        { page: 8, topic: "页眉", kind: "context", text: "文字记录", fallback: true }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.claims[0].subjectId, "RedX");
  assert.deepEqual(payloads[0].digestChecklist, [{
    page: 3,
    topic: "核心技术",
    kind: "fact",
    text: "XLM 支持国产芯片推理"
  }]);
  assert.deepEqual(payloads[1].digestChecklist, payloads[0].digestChecklist);
});

test("meeting-sum model service preserves first-pass PDF content when coverage audit degrades", async () => {
  let calls = 0;
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return calls === 1
          ? Result.ok({
            value: {
              identity: { canonicalName: "无涯智远", confidence: 0.9, ambiguous: false },
              claims: [{ id: "c1", text: "材料事实", domain: "companyBasic", page: 1 }]
            }
          })
          : Result.fail("coverage model unavailable");
      }
    }
  });

  const result = await service.analyzeDocument({
    document: {
      id: "pdf",
      source: { id: "pdf" },
      pages: [{ page: 1, text: "材料事实" }]
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.analysis.claims.map((claim) => claim.id), ["c1"]);
  assert.equal(result.analysis.coverageAudit.completedBatches, 0);
  assert.equal(result.analysis.coverageAudit.failures[0].batch, 1);
});

test("meeting-sum model service stops the second PDF pass when the task is cancelled", async () => {
  let calls = 0;
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return calls === 1
          ? Result.ok({
            value: {
              identity: { canonicalName: "无涯智远", confidence: 0.9, ambiguous: false },
              claims: []
            }
          })
          : Result.fail("cancelled");
      }
    }
  });

  const result = await service.analyzeDocument({
    document: {
      id: "pdf",
      pages: [{ page: 1, text: "材料事实" }]
    }
  }, {
    signal: { aborted: true }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /cancelled/);
});

test("meeting-sum model service accepts web claims only from body-backed matching sources", async () => {
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          sourceAssessments: [
            {
              sourceId: "accepted",
              entityDecision: "accepted",
              sourceType: "investor",
              independenceKey: "fund.example"
            },
            {
              sourceId: "rejected",
              entityDecision: "rejected",
              sourceType: "media"
            }
          ],
          identityResolution: {
            canonicalName: "星河科技",
            legalName: "星河科技有限公司",
            confidence: 0.88,
            ambiguous: false,
            sourceIds: ["accepted"]
          },
          claims: [
            { sourceId: "accepted", text: "投资方确认完成融资", domain: "funding" },
            { sourceId: "rejected", text: "同名公司收入过亿", domain: "financials" }
          ]
        }
      })
    }
  });
  const result = await service.analyzeResearch({
    identity: { canonicalName: "星河科技" },
    pages: [
      { id: "accepted", url: "https://fund.example/a", text: "投资公告正文".repeat(20), bodyAvailable: true },
      { id: "rejected", url: "https://media.example/b", text: "同名公司正文".repeat(20), bodyAvailable: true },
      { id: "snippet", url: "https://search.example/c", text: "", bodyAvailable: false }
    ]
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.identity.legalName, "星河科技有限公司");
  assert.equal(result.analysis.identity.confidence, 0.88);
  assert.deepEqual(result.analysis.claims.map((claim) => claim.text), ["投资方确认完成融资"]);
  assert.deepEqual(result.analysis.rejectedSourceIds, ["rejected"]);
  assert.ok(result.analysis.withheldSourceIds.includes("snippet"));
});

test("meeting-sum model service preserves peer company identity in business-model research claims", async () => {
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          sourceAssessments: [{
            sourceId: "peer-source",
            entityDecision: "accepted",
            matchedEntity: "同行科技",
            sourceType: "company_official",
            relationToTarget: "peer_company",
            independenceKey: "peer.example"
          }],
          claims: [{
            sourceId: "peer-source",
            subjectId: "同行科技",
            peerCompany: "同行科技",
            text: "同行科技提供企业版软件许可和私有化部署",
            domain: "businessModel",
            claimCategory: "peer_business_model",
            businessModelType: "软件许可与私有化部署"
          }]
        }
      })
    }
  });

  const result = await service.analyzeResearch({
    identity: { canonicalName: "目标公司" },
    materialClaims: [{ id: "pdf-1", text: "目标公司开源推理引擎" }],
    technologies: [{ name: "XLM", technologyType: "inference_engine" }],
    pages: [{
      id: "peer-source",
      url: "https://peer.example/pricing",
      text: "同行科技企业版和私有化部署说明".repeat(20),
      bodyAvailable: true
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.claims[0].subjectId, "同行科技");
  assert.equal(result.analysis.claims[0].peerCompany, "同行科技");
  assert.equal(result.analysis.claims[0].claimCategory, "peer_business_model");
  assert.notEqual(result.analysis.claims[0].subjectId, "目标公司");
  assert.equal(result.analysis.sources[0].relationToTarget, "peer_company");
  assert.equal(result.analysis.sources[0].matchedEntity, "同行科技");
});

test("meeting-sum model synthesis drops generated items without valid claim ids", async () => {
  const service = createMeetingSumModelService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          sections: {
            products: [
              { text: "公司提供企业软件", claimIds: ["c1"], kind: "fact" },
              { text: "公司市场份额第一", claimIds: [], kind: "fact" }
            ]
          }
        }
      })
    }
  });
  const result = await service.synthesizeReport({
    identity: { canonicalName: "星河科技" },
    claims: [{ id: "c1", claimType: "reported" }]
  });

  assert.equal(result.sections.products.length, 1);
  assert.doesNotMatch(JSON.stringify(result.sections), /市场份额第一/);
});

test("meeting-sum model restores a confirmed batch response after service reconstruction", async () => {
  let calls = 0;
  const checkpointData = {};
  const context = {
    jobId: "meeting-sum-job-1",
    checkpointData,
    modelResultCheckpointLimits: { maxUnits: 64, maxBytes: 4 * 1024 * 1024 },
    checkpoint: async patch => {
      Object.assign(checkpointData, structuredClone(patch));
      return { ok: true };
    }
  };
  const structuredJsonModelService = createStructuredJsonModelService({
    getModelConfig: () => ({ model: "fixture", baseUrl: "https://model.invalid/v1", apiKey: "key" }),
    signalWithTimeout: signal => ({ signal, clear() {} }),
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
        companyName: "无涯智远",
        focusTopics: ["核心技术"],
        knownFacts: []
      }) } }] }) };
    }
  });
  const request = { instructions: "整理无涯智远，重点看核心技术。" };

  const first = await createMeetingSumModelService({ structuredJsonModelService }).parseRequest(request, context);
  const restored = await createMeetingSumModelService({ structuredJsonModelService }).parseRequest(request, context);
  assert.equal(first.request.requestedCompanyName, "无涯智远");
  assert.deepEqual(restored.request, first.request);
  assert.equal(calls, 1);
});
