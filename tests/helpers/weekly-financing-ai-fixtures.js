"use strict";

function aiEvent(id, region, companyName, layer) {
  return {
    id,
    region,
    companyName,
    displayName: companyName,
    industry: "AI 与智能化",
    financingDate: "2026-07-25",
    financingRound: "A轮",
    financingAmount: "1亿元",
    investors: ["示例资本"],
    summary: "提供 AI 原生产品与服务。",
    business: "向客户交付 AI 平台。",
    sourceUrls: ["https://example.com/source"],
    status: "published",
    topicClassification: {
      topic: "ai",
      included: true,
      confidence: 0.95,
      layer,
      method: "authoritative",
      reason: "权威目录分类"
    }
  };
}

function validAiReport() {
  return [
    "# 本周核心行业判断",
    "本周 AI 融资事件反映模型、基础设施与应用层的持续演进。".repeat(25),
    "# 行业边界与样本质量",
    "本周确认一笔融资，金额披露率为百分之百；当前缺少可比历史样本。",
    "# 行业阶段与关键变量",
    "| 判断 | 状态 | 置信度 |\n|---|---|---|\n| Agent 进入工作流 | 新增 / 首次建立基线 | 中 |",
    "# 价值链与资本流向",
    "Agent 可靠性与推理成本仍是关键变量，当前属于分析假设。",
    "# 需求侧与商业化证据",
    "企业预算是否由试验转向生产部署仍需持续验证。",
    "# 战略群组与公司证据",
    "| 公司 | 当前判断 | 为什么现在看 | 最大证据缺口 | 动作 |\n|---|---|---|---|---|\n| 星火智能 | 工作流样本 | 完成融资 | 续费未知 | 持续跟踪 |",
    "# 行业机会地图",
    "本周海外事件不足，不作强行比较。",
    "# 反向证据与证伪指标",
    "若出现可验证的客户续费数据，将增强工作流壁垒判断。",
    "# 事件与来源附录",
    "## 全量事件附录",
    "星火智能完成输入事件所列融资。",
    "## 来源索引",
    "- https://example.com/source"
  ].join("\n");
}

module.exports = { aiEvent, validAiReport };
