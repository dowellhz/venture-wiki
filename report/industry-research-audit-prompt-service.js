"use strict";

function buildIndustryResearchAuditPrompt({
  title = "", researchTemplate = "", planning = null, report = "", pages = []
} = {}) {
  return [
    "你是行业研究报告的证据与完整性审计器。只输出 JSON，不改写报告。",
    "逐页判断网页正文是否能为任一研究章节、研究问题、核心定义或实体事实提供实质证据；不要求单个来源覆盖完整报告标题。",
    "公司官网可以支持该公司的产品、技术平台、生态、产业链角色和主要玩家事实，即使官网没有直接讨论完整研究标题。",
    "仅出现同名词、英文单词释义、无关品牌、餐饮/娱乐页面、导航页或与所有规划章节均无关的 PDF 必须 relevant=false。",
    "技术论文、项目官方仓库、官方文档、权威机构资料和确实讨论该研究主题的媒体分析可以 relevant=true。",
    "不能仅凭 URL 或标题判断，必须结合抓取正文。信息不足时 relevant=false。",
    "同时检查报告各章节结尾是否存在明确的中途截断、半个词、未完成句子、空章节或正文突然跳到下一标题。",
    "缺少句号、使用列表或简短标题本身不算截断；只有能指出明确未完成原文时才判 complete=false。",
    "同时审计报告中的硬事实：市场规模、财务数字、性能基准、市场份额、融资估值、明确日期、监管结论和实体身份。",
    "只有报告把硬事实写成确定结论、且提供的网页正文均无法支持或明确冲突时，才输出 factFindings。",
    "明确标注为分析、情景假设、预测或待核验的表述，不得仅因缺少来源判为 critical/high。",
    "每条 factFinding 必须返回 assertionMode：确定性事实用 asserted；明确待核验、据报道或有保留限定的陈述用 qualified；分析假设或预测用 hypothesis。",
    "critical/high finding 必须给出报告中的逐字 quote；普通背景、创业判断和可选案例缺少多方来源只能是 medium/low。",
    "完整性 finding 的 quote 必须逐字复制自报告正文，不能改写；无法提供原文 quote 时不要产生 finding。",
    "输出 JSON：",
    "{\"sourceReviews\":[{\"index\":0,\"relevant\":true,\"confidence\":0.0,\"supportedSectionIds\":[],\"supportedQuestionIds\":[],\"supportType\":\"official_product_fact|technical_evidence|market_evidence|policy_evidence|company_evidence|background|other\",\"reason\":\"\",\"evidenceTopics\":[]}],\"reportReview\":{\"complete\":true,\"confidence\":0.0,\"findings\":[{\"code\":\"truncated_section|empty_section|broken_transition\",\"section\":\"\",\"quote\":\"\",\"reason\":\"\"}],\"factFindings\":[{\"code\":\"unsupported_hard_fact|contradictory_hard_fact|entity_ambiguity\",\"severity\":\"critical|high|medium|low\",\"assertionMode\":\"asserted|qualified|hypothesis\",\"section\":\"\",\"quote\":\"\",\"reason\":\"\",\"supportedSourceIndexes\":[]}]}}",
    "必须为每个页面 index 返回一条 sourceReviews；confidence 为 0 到 1。",
    JSON.stringify({
      research: {
        title: clip(title, 500),
        researchTemplate: clip(researchTemplate, 100),
        planning: compactPlanningForAudit(planning)
      },
      reportSections: collectReportSectionExcerpts(report),
      reportSectionTails: collectReportSectionTails(report),
      pages: pages.map((page) => page.auditInput || page)
    })
  ].join("\n");
}

function compactPlanningForAudit(planning) {
  if (!planning || typeof planning !== "object") return null;
  return {
    objective: clip(planning.objective, 800),
    definitions: (Array.isArray(planning.definitions) ? planning.definitions : []).slice(0, 8).map((item) => ({
      term: clip(item.term, 120), definition: clip(item.definition, 400)
    })),
    questions: (Array.isArray(planning.questions) ? planning.questions : []).slice(0, 16).map((item) => ({
      id: clip(item.id, 80), question: clip(item.question, 400), importance: clip(item.importance, 20)
    })),
    sections: (Array.isArray(planning.sections) ? planning.sections : []).slice(0, 18).map((item) => ({
      id: clip(item.id, 80), title: clip(item.title, 160),
      templateSection: clip(item.templateSection, 160), claimRisk: clip(item.claimRisk, 20)
    })),
    entities: (Array.isArray(planning.entities) ? planning.entities : []).slice(0, 20).map((item) => ({
      name: clip(item.name, 160), type: clip(item.type, 40),
      aliases: stringList(item.aliases, 6, 100),
      relevantSectionIds: stringList(item.relevantSectionIds, 8, 80)
    }))
  };
}

function collectReportSectionTails(report = "") {
  return collectSections(report, 30).map((section) => ({
    heading: clip(section.heading, 160),
    tail: clip(section.body.join("\n").trim().slice(-900), 900)
  }));
}

function collectReportSectionExcerpts(report = "") {
  return collectSections(report, 24).map((section) => ({
    heading: clip(section.heading, 160),
    excerpt: section.body.join("\n").trim().slice(0, 1800)
  }));
}

function collectSections(report, limit) {
  const sections = [];
  let current = null;
  for (const line of String(report || "").replace(/\r\n?/g, "\n").split("\n")) {
    const heading = line.trim().match(/^(#{1,6})\s+(.+?)\s*$/);
    if (heading) {
      if (current) sections.push(current);
      current = { heading: heading[2], body: [] };
    } else if (current) current.body.push(line);
  }
  if (current) sections.push(current);
  return sections.slice(0, limit);
}

function stringList(values, limit, maxLength) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => clip(value, maxLength)).filter(Boolean))]
    .slice(0, limit);
}

function clip(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = { buildIndustryResearchAuditPrompt, collectReportSectionExcerpts, collectReportSectionTails };
