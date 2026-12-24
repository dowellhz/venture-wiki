"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  rankSimilarCompanies,
  scoreCompanySimilarity
} = require("../company-similarity/company-similarity-score-service.js");

function company(id, title, directoryCategories, sections) {
  return {
    id,
    title,
    type: "公司",
    directoryCategories,
    sections,
    companyIntroData: { basicInfo: { 公司阶段: "成长期" } }
  };
}

test("company similarity excludes model and AI service companies from Dongfang Suanxin", () => {
  const dongfang = company("dongfang", "东方算芯", [
    { level1: "半导体与硬件", level2: "AI 芯片" },
    { level1: "AI 与智能化", level2: "大模型" }
  ], {
    核心业务: "研发大算力 AI 芯片 DF1000、加速卡、服务器与智算集群",
    商业模式: "销售 AI 芯片、加速卡及配套软件方案"
  });
  const suiyuan = company("suiyuan", "燧原科技", [
    { level1: "半导体与硬件", level2: "AI 芯片" },
    { level1: "AI 与智能化", level2: "大模型" }
  ], {
    核心业务: "云端 AI 训练芯片、推理芯片及加速卡产品",
    商业模式: "销售芯片、加速卡和计算系统"
  });
  const falsePeers = [
    company("model", "面壁智能", [
      { level1: "AI 与智能化", level2: "大模型" }
    ], {
      核心业务: "端侧大模型、预训练模型及多模态模型产品",
      商业模式: "模型授权与设备厂商联合方案"
    }),
    company("serving", "硅基流动", [
      { level1: "AI 与智能化", level2: "大模型" },
      { level1: "AI 与智能化", level2: "AI 应用" }
    ], {
      核心业务: "大模型云服务、MaaS 平台与统一 API",
      商业模式: "按量收取模型 API 调用费用"
    }),
    company("speech", "思必驰", [
      { level1: "AI 与智能化", level2: "大模型" },
      { level1: "半导体与硬件", level2: "AI 芯片" }
    ], {
      核心业务: "对话式人工智能、语音识别、语音合成与智能座舱方案",
      商业模式: "软件授权、技术服务和终端设备销售"
    }),
    company("deepseek", "DeepSeek", [
      { level1: "AI 与智能化", level2: "大模型" }
    ], {
      核心业务: "大语言模型、预训练模型与推理模型产品",
      商业模式: "网页应用与模型 API 按量付费"
    })
  ];

  const ranked = rankSimilarCompanies(dongfang, [suiyuan, ...falsePeers], { limit: 10 });
  const falseResults = falsePeers.map((candidate) => scoreCompanySimilarity(dongfang, candidate));

  assert.equal(ranked[0].company.id, "suiyuan");
  assert.ok(ranked[0].reasons.some((reason) => reason.label.includes("AI 加速芯片")));
  assert.deepEqual(ranked.map((item) => item.company.id), ["suiyuan"]);
  assert.equal(falseResults.every((result) => !result.eligible && result.matchPercent <= 55), true);
});
