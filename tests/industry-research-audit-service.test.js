"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  buildIndustryResearchAuditPrompt,
  createIndustryResearchAuditService,
  normalizeIndustryResearchAudit
} = require("../report/industry-research-audit-service.js");

test("industry research audit keeps relevant technical evidence and rejects unrelated fetched pages", async () => {
  const pages = [
    page("https://github.com/vllm-project/vllm", "vLLM", "PagedAttention and continuous batching inference engine."),
    page("https://ichikakuya.com/", "横浜家系ラーメン壱角家", "日本拉面门店菜单、优惠券与门店地址。")
  ];
  const service = createIndustryResearchAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        model: "test-model",
        value: {
          sourceReviews: [
            { index: 0, relevant: true, confidence: 0.96, reason: "直接讨论推理 Token 吞吐与显存效率", evidenceTopics: ["PagedAttention"] },
            { index: 1, relevant: false, confidence: 0.99, reason: "餐饮门店页面，与研究主题无关", evidenceTopics: [] }
          ],
          reportReview: { complete: true, confidence: 0.95, findings: [] }
        }
      })
    }
  });

  const result = await service.auditResearch({
    title: "AI生产时代的Token效率",
    researchTemplate: "technical",
    report: "# 摘要\n完整正文。",
    pages
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.acceptedPages.map((item) => item.url), [pages[0].url]);
  assert.deepEqual(result.rejectedPages.map((item) => item.url), [pages[1].url]);
  assert.equal(result.reportIntegrity.blocking, false);
});

test("industry research audit blocks only grounded high-confidence report truncation", () => {
  const report = "# 未来演进\n\n4. **Token货币化**：单位成本将直接决定大模型 API 的价\n\n# 参考来源\n\nhttps://example.com";
  const audit = normalizeIndustryResearchAudit({
    sourceReviews: [],
    reportReview: {
      complete: false,
      confidence: 0.94,
      findings: [{
        code: "truncated_section",
        section: "未来演进",
        quote: "单位成本将直接决定大模型 API 的价",
        reason: "句子在“价”处中断后直接进入参考来源"
      }]
    }
  }, { pages: [], report });

  assert.equal(audit.reportIntegrity.blocking, true);
  assert.equal(audit.reportIntegrity.findings[0].code, "truncated_section");

  const ungrounded = normalizeIndustryResearchAudit({
    sourceReviews: [],
    reportReview: {
      complete: false,
      confidence: 0.99,
      findings: [{
        code: "truncated_section",
        section: "未来演进",
        quote: "模型虚构的不存在原文",
        reason: "无法回溯"
      }]
    }
  }, { pages: [], report });

  assert.equal(ungrounded.reportIntegrity.blocking, true);
  assert.equal(ungrounded.reportIntegrity.available, false);
  assert.deepEqual(ungrounded.reportIntegrity.findings, []);
});

test("industry research audit prompt forbids term-only and missing-punctuation false positives", () => {
  const prompt = buildIndustryResearchAuditPrompt({
    title: "Token 效率",
    report: "# 摘要\n正文",
    pages: [page("https://example.com", "Example", "content")]
  });

  assert.match(prompt, /仅出现同名词、英文单词释义/);
  assert.match(prompt, /缺少句号、使用列表或简短标题本身不算截断/);
  assert.match(prompt, /quote 必须逐字复制自报告正文/);
});

test("industry research audit maps official vendor evidence to a planned section", async () => {
  let receivedPrompt = "";
  const planning = {
    objective: "研究国产算力下的 Token 效率",
    questions: [{ id: "q_players", question: "国产算力主要玩家有哪些？", importance: "high" }],
    sections: [{
      id: "s_players",
      title: "国产算力主要玩家与生态",
      templateSection: "主要玩家",
      claimRisk: "high"
    }],
    entities: [{ name: "示例芯片公司", type: "company", aliases: [], relevantSectionIds: ["s_players"] }]
  };
  const service = createIndustryResearchAuditService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        receivedPrompt = request.prompt;
        return Result.ok({
          value: {
            sourceReviews: [{
              index: 0,
              relevant: true,
              confidence: 0.94,
              supportedSectionIds: ["s_players"],
              supportedQuestionIds: ["q_players"],
              supportType: "official_product_fact",
              reason: "官网正文说明芯片产品和软件生态，可支持主要玩家章节",
              evidenceTopics: ["芯片产品", "软件生态"]
            }],
            reportReview: { complete: true, confidence: 0.95, findings: [] }
          }
        });
      }
    }
  });

  const result = await service.auditResearch({
    title: "国产算力背景下的大模型 Token 效率：软硬件协同与创业机会",
    researchTemplate: "industry_overview",
    planning,
    pages: [page("https://vendor.example.com/products", "示例芯片公司产品", "芯片产品、编译器、算子库和开发者生态。".repeat(20))]
  });

  assert.equal(result.ok, true);
  assert.equal(result.acceptedPages.length, 1);
  assert.deepEqual(result.sourceReviews[0].supportedSectionIds, ["s_players"]);
  assert.equal(result.sourceReviews[0].supportType, "official_product_fact");
  assert.equal(result.sectionCoverage.covered, 1);
  assert.match(receivedPrompt, /不要求单个来源覆盖完整报告标题/);
  assert.match(receivedPrompt, /公司官网可以支持/);
  assert.match(receivedPrompt, /s_players/);
});

test("industry research audit keeps only grounded high-risk fact findings", () => {
  const report = "# 财务数据\n\n2026 Q1 净利润为 33.84 亿元。\n\n# 参考来源\n\nhttps://example.com";
  const audit = normalizeIndustryResearchAudit({
    sourceReviews: [],
    reportReview: {
      complete: true,
      confidence: 0.96,
      findings: [],
      factFindings: [
        {
          code: "unsupported_hard_fact",
          severity: "high",
          section: "财务数据",
          quote: "2026 Q1 净利润为 33.84 亿元。",
          reason: "候选来源均未支持该财务数字",
          supportedSourceIndexes: []
        },
        {
          code: "unsupported_hard_fact",
          severity: "critical",
          section: "财务数据",
          quote: "模型虚构且正文不存在的数字",
          reason: "不可回溯"
        }
      ]
    }
  }, { pages: [], report });

  assert.equal(audit.factFindings.length, 1);
  assert.equal(audit.factFindings[0].severity, "high");
  assert.equal(audit.factFindings[0].resolved, false);
  assert.match(audit.factFindings[0].reason, /未支持/);
});

test("industry research audit downgrades model-confirmed qualified unsupported claims to warnings", () => {
  const report = "# 财务数据\n\n公开材料称营收约 19.2 亿美元，但该数字仍待核验。";
  const audit = normalizeIndustryResearchAudit({
    sourceReviews: [],
    reportReview: {
      complete: true,
      confidence: 0.96,
      findings: [],
      factFindings: [{
        code: "unsupported_hard_fact",
        severity: "high",
        assertionMode: "qualified",
        section: "财务数据",
        quote: "公开材料称营收约 19.2 亿美元，但该数字仍待核验。",
        reason: "缺少一手财报支持",
        supportedSourceIndexes: []
      }]
    }
  }, { pages: [], report });

  assert.equal(audit.factFindings.length, 1);
  assert.equal(audit.factFindings[0].severity, "medium");
  assert.equal(audit.factFindings[0].assertionMode, "qualified");
});

test("industry research audit retries once when the model omits executable reportReview", async () => {
  const calls = [];
  const audits = [];
  const service = createIndustryResearchAuditService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        calls.push(request);
        if (calls.length === 1) {
          return Result.ok({
            model: "test-model",
            value: {
              sourceReviews: [{ index: 0, relevant: true, confidence: 0.95 }]
            }
          });
        }
        return Result.ok({
          model: "test-model",
          value: {
            sourceReviews: [{ index: 0, relevant: true, confidence: 0.95 }],
            reportReview: {
              complete: true,
              confidence: 0.96,
              findings: [],
              factFindings: []
            }
          }
        });
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.auditResearch({
    title: "DFT 发展趋势",
    researchTemplate: "technical",
    report: "# 摘要\n完整正文。",
    pages: [page("https://example.com/dft", "DFT", "密度泛函理论技术资料。".repeat(20))]
  });

  assert.equal(result.ok, true);
  assert.equal(result.reportIntegrity.blocking, false);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].operation, "industry_research_evidence_audit_protocol_repair");
  assert.match(calls[1].prompt, /reportReview\.complete 必须是布尔值/);
  assert.equal(
    audits.find((event) => event.type === "industry.research.evidence_audit_protocol_retried")?.detail.repaired,
    true
  );
});

test("industry research audit retries ungrounded incomplete protocol findings", async () => {
  let calls = 0;
  const service = createIndustryResearchAuditService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return Result.ok({
          value: calls === 1
            ? {
                sourceReviews: [],
                reportReview: {
                  complete: false,
                  confidence: 0.99,
                  findings: [{
                    code: "truncated_section",
                    quote: "正文中不存在的片段",
                    reason: "无法回溯"
                  }]
                }
              }
            : {
                sourceReviews: [],
                reportReview: {
                  complete: true,
                  confidence: 0.95,
                  findings: [],
                  factFindings: []
                }
              }
        });
      }
    }
  });

  const result = await service.auditResearch({
    title: "协议修复",
    report: "# 摘要\n这里是完整正文。",
    pages: []
  });

  assert.equal(calls, 2);
  assert.equal(result.reportIntegrity.blocking, false);
});

function page(url, title, content) {
  return {
    url,
    title,
    rawText: content,
    rawMarkdown: content,
    fetchStatus: "fetched",
    contentHash: "a".repeat(64)
  };
}
