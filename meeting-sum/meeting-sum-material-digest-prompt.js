"use strict";

const MATERIAL_ITEM_KINDS = Object.freeze([
  "context",
  "discussion",
  "fact",
  "opinion",
  "decision",
  "plan",
  "question",
  "action",
  "risk"
]);

function buildMaterialDigestMessages({ request = {}, pages = [] } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是会议 PDF 的完整内容整理器，不是公司事实筛选器。",
        "目标是让读者不打开原 PDF 也能掌握其中尽可能多的实质内容。",
        "逐页阅读并拆分所有有信息量的内容，包括公司信息、行业背景、技术解释、数据、观点、讨论、判断、决策、计划、问题、待办和风险。",
        "不得因为内容不属于标准公司栏目、尚未外部核实、属于背景研究或属于发言者观点而省略；用 kind 区分它们。",
        "保留主体、数字、币种、日期、条件、比较基准、因果限定和不确定性；不要把观点改写为事实。",
        "每个有正文的页面至少输出一条 item；一个页面存在多个实质要点时必须拆成多条，禁止只写笼统的一句话摘要。",
        "目录、页眉页脚、保密水印和纯装饰文本可以忽略。",
        "只根据输入 PDF 整理，不使用互联网或模型记忆补全。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "build_exhaustive_meeting_pdf_digest",
        requestedCompanyName: request.requestedCompanyName || "",
        outputSchema: {
          items: [{
            page: 1,
            topic: "",
            kind: MATERIAL_ITEM_KINDS.join("|"),
            speaker: "",
            text: ""
          }]
        },
        pages
      })
    }
  ];
}

function buildMaterialDigestAuditMessages({
  request = {},
  pages = [],
  extractedItems = []
} = {}) {
  return [
    {
      role: "system",
      content: [
        "你是会议 PDF 内容覆盖的第二遍审计器。",
        "逐页对照原 PDF 与第一遍整理结果，只输出第一遍遗漏或过度概括的实质内容。",
        "重点找回：技术原理和测试条件、人物经历、客户/合作细节、商业模式、行业背景、竞争比较、融资条款、经营计划、讨论观点、问题、待办、风险及数字口径。",
        "即使页面已有一条 item，也要检查是否还有其他独立信息被遗漏；不要把“页面已覆盖”等同于“内容已覆盖”。",
        "新增 item 必须保留原页码、原主体和限定条件；不得重复第一遍内容，不得使用外部知识。",
        "如果确无遗漏，返回空 items。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "audit_missing_meeting_pdf_details",
        requestedCompanyName: request.requestedCompanyName || "",
        pages,
        firstPassItems: extractedItems,
        outputSchema: {
          items: [{
            page: 1,
            topic: "",
            kind: MATERIAL_ITEM_KINDS.join("|"),
            speaker: "",
            text: ""
          }]
        }
      })
    }
  ];
}

module.exports = {
  MATERIAL_ITEM_KINDS,
  buildMaterialDigestAuditMessages,
  buildMaterialDigestMessages
};
