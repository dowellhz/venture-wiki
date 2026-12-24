"use strict";

const EMPTY_PATTERNS = [{
  type: "boilerplate",
  pattern: /投资判断[：:]?\*{0,2}\s*该公司是.{0,120}证据样本/u,
  message: "公司判断使用‘证据样本’套话，没有解释共同机制或价值捕获"
}, {
  type: "boilerplate",
  pattern: /结论边界[：:]?\*{0,2}\s*融资事实已具备基础材料.{0,180}(?:仍需|独立验证)/u,
  message: "结论边界机械复述通用尽调字段，没有提供项目特有信息"
}, {
  type: "boilerplate",
  pattern: /研究状态[：:]?\*{0,2}\s*已有方向的结构变化.{0,180}/u,
  message: "研究状态只给抽象标签，没有呈现检索发现"
}, {
  type: "unanswered_research",
  pattern: /行业研究问题[：:]?\*{0,2}\s*[^\n]+/u,
  message: "正文列出行业研究问题但没有直接给出研究答案"
}];

function inspectWeeklyFinancingResearchContent(report = "") {
  const text = String(report || "");
  const issues = EMPTY_PATTERNS.flatMap((rule) => {
    const match = text.match(rule.pattern);
    return match ? [createIssue(rule.type, rule.message, match[0], "删除套话，改写为有证据的具体规律与投资启发")] : [];
  });
  const paragraphs = text.split(/\n\s*\n/)
    .map(normalizeParagraph)
    .filter((value) => value.length >= 30 && !value.startsWith("#") && !/^https?:\/\//i.test(value));
  const counts = new Map();
  for (const paragraph of paragraphs) counts.set(paragraph, (counts.get(paragraph) || 0) + 1);
  for (const [paragraph, count] of counts) {
    if (count < 3) continue;
    issues.push(createIssue(
      "repetition",
      `同一段结论机械重复 ${count} 次`,
      paragraph,
      "只保留一次，并用不同事件共同支持的机制分析替代重复段落"
    ));
  }
  addRepeatedLabelIssue(issues, text, "证据角色", "重点公司观察机械复用‘证据角色’标签");
  addRepeatedLabelIssue(issues, text, "结论边界", "重点公司观察机械复用‘结论边界’标签");
  return deduplicateIssues(issues).slice(0, 30);
}

function addRepeatedLabelIssue(issues, text, label, message) {
  const matches = [...String(text || "").matchAll(new RegExp(`${label}[：:]`, "gu"))];
  if (matches.length < 3) return;
  issues.push(createIssue(
    "boilerplate",
    `${message} ${matches.length} 次，影响投资叙事`,
    matches.map((match) => match[0]).join(" "),
    "去掉机械标签，直接说明该公司如何支持或反驳核心判断，以及判断仍可能错在哪里"
  ));
}

function mergeResearchContentIssues(audit = {}, report = "") {
  const contentIssues = deduplicateIssues([
    ...(audit?.contentIssues || []),
    ...inspectWeeklyFinancingResearchContent(report)
  ]).slice(0, 30);
  return { ...audit, contentIssues };
}

function createIssue(type, message, evidence, repairInstruction) {
  return {
    type,
    section: "",
    message,
    evidence: String(evidence || "").replace(/\s+/g, " ").trim().slice(0, 500),
    repairInstruction
  };
}

function normalizeParagraph(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function deduplicateIssues(values = []) {
  const seen = new Set();
  return values.filter((item) => {
    const key = `${item?.type || ""}|${normalizeParagraph(item?.evidence).toLocaleLowerCase()}`;
    if (!item?.message || !item?.evidence || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  inspectWeeklyFinancingResearchContent,
  mergeResearchContentIssues
};
