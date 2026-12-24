"use strict";

const PAPER_INTERPRETATION_CONTRACT_VERSION = "paper_interpretation_v3";

const PAPER_ANALYSIS_SECTIONS = Object.freeze([
  "30秒结论",
  "研究问题与现有缺口",
  "核心机制与工作流程",
  "关键结论与成立条件",
  "证据强度与验证范围",
  "局限、反例与未验证问题",
  "工程、行业与商业化启发",
  "影响力与引用情况",
  "最终评价与跟踪建议"
]);

const PAPER_MECHANISM_SUBSECTIONS = Object.freeze([
  "核心概念",
  "工作链路",
  "关键算法、公式或定理",
  "理论到实现映射"
]);

const PAPER_EVIDENCE_TYPES = Object.freeze([
  "形式化证明",
  "定量实验",
  "消融/对照",
  "案例观察",
  "实现说明",
  "外部复现",
  "作者主张",
  "未来设想"
]);

const PAPER_TYPE_OPTIONS = Object.freeze([
  "形式化/理论",
  "系统/工程",
  "实证机器学习",
  "应用研究",
  "综述/观点",
  "其他"
]);

const PAPER_HEADING_ALIASES = Object.freeze({
  "这篇论文讲了什么": "30秒结论",
  "技术分析与实现讲解": "核心机制与工作流程",
  "技术创新、局限和可信度": "证据强度与验证范围",
  "行业价值与商业化距离": "工程、行业与商业化启发",
  "受益方、冲击方与风险": "局限、反例与未验证问题",
  "结论与跟踪建议": "最终评价与跟踪建议"
});

function buildPaperInterpretationPromptRules() {
  return [
    "把读者当作聪明、忙碌但不是该领域专家的人：先用日常语言讲清楚它要解决什么、怎么做、为什么值得关心，再补充术语、证据和边界。",
    "成品是在向人解释论文，不是在给作者写审稿意见。评价证据时直接说明哪些结论站得住、适用到哪里，不使用打分、验收、审稿或居高临下的口吻。",
    "不得输出研究计划、问题清单、撰写指引、报告契约、评分标准、覆盖检查、待办事项或任何面向写作者的元说明。",
    "每个必要术语、公式或指标第一次出现时，紧接一句白话解释；能用具体例子说明时，先给例子再抽象总结。",
    "正文以自然段为主，不要逐段机械重复「论文原文事实」「外部资料补充」「系统推断」标签；需要区分来源性质时，把它自然写进句子或放入证据矩阵。",
    `先在「30秒结论」中从以下类型选择最贴切的一种并写成「论文类型：...」：${PAPER_TYPE_OPTIONS.join("、")}。`,
    "论文类型决定评价方法：形式化论文重点解释定义、定理、假设和反例；系统论文重点解释架构、理论到实现映射、案例和性能；实证论文重点解释数据、baseline、指标、消融和复现；综述或观点论文不得伪装成实验性证据。",
    "不得强迫所有论文回答训练、推理、GPU 或商业化问题；不适用时明确写「不适用」并解释原因，不要写成「论文未披露」。",
    `「核心机制与工作流程」必须使用这些二级标题：${PAPER_MECHANISM_SUBSECTIONS.map((item) => `## ${item}`).join("、")}。`,
    "「关键结论与成立条件」必须包含 Markdown 证据矩阵，表头必须逐字写成：| 结论 | 证据类型 | 成立条件 | 未覆盖范围 | 证据定位 |。",
    `证据类型只能选用：${PAPER_EVIDENCE_TYPES.join("、")}；同一结论有多种证据时可用顿号组合。`,
    "严格区分已证明、已实现、案例观察和未来设想；不得用案例采用代替定量优越性，不得用作者主张代替第三方验证。",
    "每个关键结论都要写成立前提和未覆盖范围。定理结论必须说明假设；实验结论必须说明数据、baseline、指标和样本边界；案例结论必须说明是否为单一生态和是否有对照。",
    "证据定位优先写 PDF 页码、定理/图表/章节编号或外部 URL；没有可定位证据时降低证据等级并明确标注。"
  ];
}

module.exports = {
  PAPER_INTERPRETATION_CONTRACT_VERSION,
  PAPER_ANALYSIS_SECTIONS,
  PAPER_MECHANISM_SUBSECTIONS,
  PAPER_EVIDENCE_TYPES,
  PAPER_TYPE_OPTIONS,
  PAPER_HEADING_ALIASES,
  buildPaperInterpretationPromptRules
};
