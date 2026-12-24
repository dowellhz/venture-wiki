"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMeetingPrepModelService } = require("../meeting-prep/meeting-prep-model-service.js");

test("meeting prep model parses a free-form Feishu research request", async () => {
  const requests = [];
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                companyName: "RedX",
                attendeeNames: ["刘童璇"],
                focusTopics: ["xLLM", "商业研究"],
                purpose: "intro",
                knownFacts: ["刘童璇是创始人"]
              })
            }
          }]
        })
      };
    }
  });
  const result = await service.parse("我要见 RedX，创始人是刘童璇");
  assert.equal(result.ok, true);
  assert.equal(result.request.companyName, "RedX");
  assert.deepEqual(result.request.knownFacts, ["刘童璇是创始人"]);
  assert.equal(requests[0].url, "https://model.test/chat/completions");
  assert.equal(requests[0].body.response_format.type, "json_object");
});

test("meeting prep model accepts a person and topic without a resolved company", async () => {
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({
        companyName: "",
        attendeeNames: ["刘童璇"],
        focusTopics: ["xLLM", "商业开发"],
        knownFacts: ["刘童璇是创始人"]
      }) } }] })
    })
  });
  const result = await service.parse("创始人是刘童璇，他们会基于 xLLM 做商业开发");
  assert.equal(result.ok, true);
  assert.equal(result.request.companyName, "");
  assert.deepEqual(result.request.attendeeNames, ["刘童璇"]);
});

test("meeting prep model refuses text without any research subject", async () => {
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "{\"companyName\":\"\"}" } }] })
    })
  });
  const result = await service.parse("随便研究一下");
  assert.equal(result.ok, false);
  assert.match(result.error, /没有识别到可研究/);
});

test("meeting prep model repairs an empty parse before rejecting an obvious person request", async () => {
  const requests = [];
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      const content = requests.length === 1
        ? { companyName: "", attendeeNames: [], focusTopics: [], knownFacts: [] }
        : { companyName: "", attendeeNames: ["张牧涵"], focusTopics: ["相关公司"], knownFacts: [] };
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] })
      };
    }
  });

  const result = await service.parse("北京大学张牧涵相关公司");

  assert.equal(result.ok, true);
  assert.deepEqual(result.request.attendeeNames, ["张牧涵"]);
  assert.deepEqual(result.request.focusTopics, ["相关公司"]);
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages[0].content, /上一轮解析漏掉了研究对象/);
});

test("meeting prep model synthesis returns source-bound claims", async () => {
  const requests = [];
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          sections: { executiveSummary: "研究摘要" },
          claims: [{
            text: "xLLM 是推理引擎",
            domain: "technology",
            confidence: 0.9,
            sourceUrls: ["https://example.com/xllm"]
          }]
        }) } }] })
      };
    }
  });
  const result = await service.synthesize({
    evidence: { sources: [{ id: "s1", url: "https://example.com/xllm" }] }
  });
  assert.equal(result.claims.length, 1);
  assert.match(requests[0].messages[0].content, /claims\.sourceUrls/);
  assert.match(requests[0].messages[0].content, /简体中文/);
});

test("meeting prep model places uploaded material before long public research input", async () => {
  let modelInput = "";
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      modelInput = body.messages[1].content;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "{\"sections\":{}}" } }] })
      };
    }
  });

  await service.synthesize({
    research: {
      company: { raw: "公开网页噪声".repeat(12000) },
      userMaterials: {
        documents: [{
          id: "pdf-1",
          filename: "Copula BP.pdf",
          text: `附件开头${"材料数据".repeat(1000)}附件结尾`
        }]
      }
    }
  });

  assert.match(modelInput, /附件结尾/);
  assert.ok(modelInput.indexOf("附件结尾") < modelInput.indexOf("公开网页噪声"));
});

test("meeting prep model repairs a blocked report against exact required headings", async () => {
  let request;
  let timeoutMs = 0;
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key", timeoutMs: 1000 }),
    signalWithTimeout: (_signal, value) => {
      timeoutMs = value;
      return { signal: undefined, clear: () => {} };
    },
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          researchReportMarkdown: "# 公司、产品与商业模式\n\n修复内容"
        }) } }] })
      };
    }
  });

  const result = await service.repairResearchReport({
    currentBrief: { researchReportMarkdown: "# 公司产品与商业模式\n\n原内容" },
    findings: [{ code: "research_required_sections_missing" }],
    supplementalMaterials: [{ id: "pdf-1", filename: "BP.pdf", text: "材料事实" }]
  });

  assert.match(result.researchReportMarkdown, /公司、产品与商业模式/);
  assert.match(request.messages[0].content, /产业链、客户需求与价值捕获/);
  assert.match(request.messages[0].content, /14 个一级标题每个恰好出现一次/);
  assert.match(request.messages[0].content, /逐条处理所有 unsupported_negative/);
  assert.match(request.messages[0].content, /不得编造新事实/);
  assert.match(request.messages[1].content, /公司产品与商业模式/);
  assert.match(request.messages[1].content, /材料事实/);
  assert.equal(timeoutMs, 3000);
});

test("meeting prep model plans exact person evidence queries from uploaded material", async () => {
  let request;
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          people: [{
            name: "余沛源",
            aliases: ["Peiyuan Yu"],
            institutions: ["UCLA", "LBNL"],
            patentNumbers: ["CN116646027A"]
          }],
          queries: [{
            personName: "余沛源",
            intent: "patent",
            query: "\"CN116646027A\" 余沛源"
          }]
        }) } }] })
      };
    }
  });

  const plan = await service.planPersonResearch({
    request: {
      companyName: "三项纪元",
      attendeeNames: ["余沛源"],
      sourcePrompt: "补充 Scholar：https://scholar.google.com/citations?user=W_Q33RMAAAAJ"
    },
    supplementalMaterials: [{
      filename: "三项纪元 BP.pdf",
      text: "余沛源曾在 LBNL 做博士后，专利 CN116646027A。"
    }]
  });

  assert.equal(plan.people[0].aliases[0], "Peiyuan Yu");
  assert.match(plan.queries[0].query, /CN116646027A/);
  assert.match(request.messages[0].content, /专利号、DOI、论文标题/);
  assert.match(request.messages[1].content, /LBNL/);
  assert.match(request.messages[1].content, /W_Q33RMAAAAJ/);
});

test("meeting prep model audits missing-search fabrication claims independently from company relationships", async () => {
  let request;
  const sourceUrl = "https://sustech.edu.cn/zh/faculties/yupeiyuan.html";
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          available: true,
          claims: [{
            personName: "余沛源",
            claimType: "academic_profile",
            text: "报告称其学术履历可能虚构",
            status: "authoritative_conflict",
            sourceUrls: [sourceUrl, "https://invented.example"],
            blocking: true,
            repairInstruction: "依据南科大官方主页修正"
          }, {
            personName: "余沛源",
            claimType: "company_relationship",
            text: "与三项纪元的正式关系尚未核实",
            status: "relationship_unresolved",
            sourceUrls: []
          }]
        }) } }] })
      };
    }
  });

  const audit = await service.auditPersonClaims({
    currentBrief: {
      researchReportMarkdown: "余沛源学术履历可能虚构。",
      personEvidence: { people: [{ name: "余沛源" }] }
    },
    sources: [{ url: sourceUrl, title: "余沛源 - 南方科技大学" }]
  });

  assert.equal(audit.claims[0].status, "authoritative_conflict");
  assert.deepEqual(audit.claims[0].sourceUrls, [sourceUrl]);
  assert.equal(audit.claims[1].status, "relationship_unresolved");
  assert.match(request.messages[0].content, /没有论文.*unsupported_negative/);
  assert.match(request.messages[0].content, /academic_output claim/);
  assert.match(request.messages[0].content, /每个人都必须至少返回一条 claim/);
  assert.match(request.messages[0].content, /没有逐条 sourceUrls 时不得使用 supported/);
});

test("meeting prep model extracts material claims with deterministic material provenance", async () => {
  let request;
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          materials: [{
            materialId: "pdf-1",
            analysis: {
              filename: "无尽前沿_BP.pdf",
              summary: "材料描述团队、产品和商业计划。",
              keyClaims: ["团队陈述", "产品陈述"],
              keyMetrics: ["计划融资 1000 万元"],
              assumptions: ["客户转化待验证"],
              verificationItems: ["团队履历待公开核实"],
              questions: ["已签客户有哪些？"]
            },
            claims: [{
              text: "材料称团队正在研发 AI 产品",
              domain: "leadership",
              confidence: 0.8,
              verificationStatus: "public_evidence_insufficient"
            }, {
              text: "",
              domain: "company"
            }]
          }, {
            materialId: "invented-id",
            analysis: { summary: "必须丢弃" },
            claims: [{ text: "错误陈述" }]
          }]
        }) } }] })
      };
    }
  });

  const result = await service.extractSupplementalMaterialClaims({
    supplementalMaterials: [{
      id: "pdf-1",
      filename: "无尽前沿_BP.pdf",
      sourceType: "user_document",
      text: "材料正文"
    }]
  });

  assert.equal(result.documents.length, 1);
  assert.deepEqual(result.claims[0].sourceIds, ["pdf-1"]);
  assert.equal(result.claims[0].verificationStatus, "public_evidence_insufficient");
  assert.equal(result.claims.length, 1);
  assert.match(request.messages[0].content, /materialId 必须原样复制/);
});

test("meeting prep model normalizes sparse material extraction without inventing provenance", async () => {
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({
        materials: [{
          materialId: "pdf-1",
          analysis: null,
          claims: [{
            text: "高置信材料陈述",
            confidence: 5,
            verificationStatus: "invalid"
          }, {
            text: "低置信材料陈述",
            confidence: -1,
            domain: "company"
          }]
        }, {
          materialId: "unknown",
          claims: [{ text: "未知来源陈述" }]
        }]
      }) } }] })
    })
  });
  const result = await service.extractSupplementalMaterialClaims({
    supplementalMaterials: [{ id: "pdf-1", filename: "BP.pdf", text: "材料" }]
  });

  assert.deepEqual(result.documents[0], {
    filename: "BP.pdf",
    summary: "",
    keyClaims: [],
    keyMetrics: [],
    assumptions: [],
    verificationItems: [],
    questions: []
  });
  assert.equal(result.claims[0].domain, "materialAnalysis");
  assert.equal(result.claims[0].confidence, 1);
  assert.equal(result.claims[0].verificationStatus, "user_claim");
  assert.equal(result.claims[1].confidence, 0);
  assert.equal(result.claims.length, 2);
});

test("meeting prep model accepts an empty material extraction response as no evidence", async () => {
  const service = createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "{}" } }] })
    })
  });
  const result = await service.extractSupplementalMaterialClaims();
  assert.deepEqual(result, { documents: [], claims: [] });
});

test("meeting prep model restores a confirmed parse response after service reconstruction", async () => {
  let calls = 0;
  const checkpointData = {};
  const context = {
    jobId: "meeting-prep-job-1",
    checkpointData,
    modelResultCheckpointLimits: { maxUnits: 32, maxBytes: 2 * 1024 * 1024 },
    checkpoint: async patch => {
      Object.assign(checkpointData, structuredClone(patch));
      return { ok: true };
    }
  };
  const createService = () => createMeetingPrepModelService({
    getConfig: () => ({ apiKey: "key", model: "fixture" }),
    fetchImpl: async () => {
      calls += 1;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          companyName: "无涯智远",
          attendeeNames: ["张三"],
          focusTopics: ["核心技术"],
          knownFacts: []
        }) } }] })
      };
    }
  });

  const first = await createService().parse("整理无涯智远，重点看核心技术。", context);
  const restored = await createService().parse("整理无涯智远，重点看核心技术。", context);

  assert.equal(first.ok, true);
  assert.deepEqual(restored.request, first.request);
  assert.equal(calls, 1);
});
