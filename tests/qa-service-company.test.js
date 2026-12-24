const test = require("node:test");
const assert = require("node:assert/strict");
const { createQaService } = require("../qa/qa-service.js");

test("plain company name QA returns full company profile", async () => {
  const service = createQaService({
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        summary: "星辰天合是企业级 AI 存储公司。",
        companyAliases: ["XSKY"],
        companyIntro: "公司基本信息\n公司名称：星辰天合\nCEO：胥昕",
        sections: { 融资历史: "A轮融资，投资方包括示例创投。" },
        sourceIds: ["source-a"]
      }],
      sources: [{ id: "source-a", title: "星辰天合资料" }]
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: () => []
  });

  const result = await service.answerQuestion({ question: "XSKY" });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "company-profile");
  assert.match(result.answer, /【星辰天合】/);
  assert.match(result.answer, /别名：XSKY/);
  assert.match(result.answer, /融资历史/);
  assert.match(result.answer, /示例创投/);
});

test("company profile request phrasing returns full company profile", async () => {
  const service = createQaService({
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        summary: "星辰天合是企业级 AI 存储公司。",
        companyAliases: ["XSKY"],
        companyIntro: "公司基本信息\n公司名称：星辰天合\nCEO：胥昕",
        sections: { 客户与案例: "服务金融、运营商等客户。" },
        sourceIds: []
      }],
      sources: []
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: () => []
  });

  const result = await service.answerQuestion({ question: "星辰天合的详细介绍" });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "company-profile");
  assert.match(result.answer, /客户与案例/);
  assert.match(result.answer, /运营商/);
});

test("latest financing question returns recent radar candidates with summaries", async () => {
  const service = createQaService({
    readQaState: async () => ({
      entries: [],
      sources: [],
      financingRadar: {
        candidates: [
          {
            id: "financing_candidate_1",
            companyName: "觅蜂科技",
            financingDate: "2026-06-17",
            round: "天使+轮",
            amount: "数亿元",
            investors: "国方创投",
            industry: "具身智能/数据服务",
            summary: "智元机器人旗下物理 AI 数据服务平台。"
          },
          {
            id: "financing_candidate_2",
            companyName: "演语科技",
            financingDate: "2026-06-18",
            round: "B+轮",
            amount: "3亿美元",
            investors: "腾讯",
            industry: "AI 应用",
            summary: "AI 内容生产公司完成新融资。"
          }
        ]
      }
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: () => []
  });

  const result = await service.answerQuestion({ question: "最近融资的公司有哪些？" });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "financing-radar");
  assert.match(result.answer, /2026-06-18/);
  assert.match(result.answer, /演语科技/);
  assert.match(result.answer, /AI 内容生产公司/);
  assert.match(result.answer, /觅蜂科技/);
  assert.equal(result.citations.length, 2);
  assert.equal(result.contexts.length, 2);
  assert.equal(result.contexts[0].entryTitle, "演语科技");
});
