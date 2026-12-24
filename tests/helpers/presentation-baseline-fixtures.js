"use strict";

const {
  finalizePresentationPlan
} = require("../../report/pptx/presentation-plan-finalizer.js");

function createPresentationBaselineFixtures() {
  return {
    aiMonthly: createPlan({
      title: "AI 行业投融资月报",
      entryType: "速递",
      statement: "模型基础设施与行业应用继续形成双主线。",
      metric: { label: "融资事件", value: "28 起", detail: "统计周期内公开披露" },
      company: "智谱AI",
      amount: "30亿元",
      sector: "基础模型"
    }),
    medicalMonthly: createPlan({
      title: "医疗行业投融资月报",
      entryType: "速递",
      statement: "创新药与医疗 AI 共同支撑本月交易活跃度。",
      metric: { label: "融资事件", value: "42 起", detail: "境内外公开披露" },
      company: "清普生物",
      amount: "6亿元",
      sector: "创新药"
    }),
    medicalWeekly: createPlan({
      title: "医疗行业投融资周报",
      entryType: "速递",
      statement: "本周资本继续偏好临床确定性。",
      metric: { label: "融资事件", value: "17 起", detail: "国内 6 起，海外 11 起" },
      company: "Coultreon Biopharma",
      amount: "1.25亿美元",
      sector: "免疫疾病"
    }),
    genericIndustry: createPlan({
      title: "机器人行业趋势观察",
      entryType: "行业",
      statement: "具身智能从技术验证进入场景交付阶段。",
      metric: { label: "重点样本", value: "12 家", detail: "来自公开行业材料" },
      company: "星海图",
      amount: "未披露",
      sector: "具身智能"
    })
  };
}

function createPlan({ title, entryType, statement, metric, company, amount, sector }) {
  return finalizePresentationPlan({
    schemaVersion: 3,
    entryId: title,
    entryRevision: "2026-08-02T00:00:00.000Z",
    title,
    entryType,
    profile: "vc-light",
    planningMode: "structured-ai",
    designPlaybookVersion: "vc-engineer-notebook-8",
    slides: [
      { kind: "cover", title, subtitle: statement, generatedAt: "2026-08-02T00:00:00.000Z" },
      { kind: "thesis", title: "本期核心判断", statement, support: [`${sector}是本期重点方向。`] },
      { kind: "metrics", title: "市场快照", metrics: [metric], takeaway: statement },
      {
        kind: "table",
        title: "重点交易",
        headers: ["公司", "金额", "方向"],
        rows: [[company, amount, sector]],
        evidenceSnippets: ["该字段只用于事实质量门，不属于可见内容。"]
      },
      {
        kind: "sources",
        title: "来源说明",
        sources: [{ code: "S1", title: "Enterprise Wiki 已发布报告", detail: "公开材料汇总" }]
      }
    ]
  });
}

module.exports = {
  createPresentationBaselineFixtures
};
