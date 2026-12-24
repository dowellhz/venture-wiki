"use strict";

const { Result } = require("../shared/result.js");
const { clipDocumentText, singleLine } = require("../shared/document-analysis-utils.js");
const { createProspectusFactAuditObservability } = require("./prospectus-fact-audit-observability-service.js");
const { selectProspectusEvidencePages } = require("./prospectus-evidence-selector.js");
const {
  groundFactAuditEvidence,
  groundFactAuditFinding
} = require("./prospectus-fact-audit-grounding-service.js");
const { mergeFactAudits } = require("./prospectus-fact-audit-merge-service.js");
const { formatProspectusReportPolicy } = require("./prospectus-report-policy.js");
const {
  formatProspectusExternalEvidencePolicy
} = require("./prospectus-external-evidence-policy-service.js");
const { applyProspectusAiHypothesisAuditPolicy } = require("./prospectus-ai-hypothesis-service.js");
const {
  buildFactAuditMonitor
} = require("./prospectus-analysis-progress-service.js");
const {
  reconcileFactAuditFinding
} = require("./prospectus-report-fact-reconciliation-service.js");
const {
  assessProspectusFindingActionability
} = require("./prospectus-finding-actionability-service.js");
const {
  normalizeProspectusTargetFindings: normalizeTargetFindings,
  restrictProspectusAuditToTargets: restrictAuditToTargets
} = require("./prospectus-target-finding-service.js");

const FACT_AUDIT_LANES = [
  {
    key: "citation_integrity",
    label: "页码与来源完整性",
    instruction: "逐项核对正文、标题和表格中每一条 Page N 引用及硬事实。页码不支持原句、无页码的招股书硬事实须列 finding。外部内容可以使用 [Wn] 并在参考来源统一列 URL，不要求每句话重复行内 URL。"
  },
  {
    key: "financial_valuation",
    label: "财务与估值",
    instruction: "核对收入、毛利率、利润、现金流、应收、存货、债务、融资估值及所有倍数计算；区分事实、估算和系统判断，重新计算关键比例。"
  },
  {
    key: "technology_governance",
    label: "技术、人物与治理",
    instruction: "核对产品自研边界、论文专利归因、性能主张、同行数据、人物履历、职务、股权比例、保荐人和匿名主体关系；不得从『推出』推导『自研』。"
  }
];

const CORRECTION_AUDIT_LANE = {
  key: "correction_reaudit",
  label: "原阻断项定向复审",
  instruction: "只判断上一轮阻断项在修订稿中是否仍然存在，不发现或引入新的审计事项。"
};

function createProspectusReportFactAuditService({
  structuredJsonModelService = null,
  factReconciliationService = { reconcileFinding: reconcileFactAuditFinding },
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const observability = createProspectusFactAuditObservability({ appendAuditEvent });
  async function auditReport(input = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) return Result.fail("招股书事实审计服务未启用");
    try {
      const metadata = input.metadata || {};
      const targetFindings = normalizeTargetFindings(input.targetFindings);
      const targeted = targetFindings.length > 0;
      const lanes = targeted ? [CORRECTION_AUDIT_LANE] : FACT_AUDIT_LANES;
      const method = targeted ? "structured_json_targeted_reaudit" : "structured_json_multi_lane";
      const auditInput = { ...input, targetFindings };
      context.reportProgress?.({
        stage: "prospectus-fact-audit",
        stageIndex: 4,
        message: targeted ? "正在定向复审上一轮事实阻断项。" : "正在审计财务口径、技术归因和负面断言。",
        detail: targeted ? `仅复审 ${targetFindings.length} 项原问题，不新增审计范围。` : "重点检查最新期数字、总额/增量、匿名客户映射、论文到产品归因及未披露类结论。",
        monitor: { kind: "prospectus", activity: "fact_audit", method, targetFindingCount: targetFindings.length }
      });
      const results = await Promise.all(lanes.map((lane) => generateAuditLane({
        lane,
        input: auditInput,
        context,
        metadata,
        structuredJsonModelService,
        method,
        observability
      })));
      const failed = results.find((result) => !result.ok);
      if (failed) {
        await observability.recordBlocked({
          context,
          metadata,
          method,
          error: failed.error || "招股书事实审计模型失败"
        });
        context.reportProgress?.({
          stage: "prospectus-fact-audit",
          stageIndex: 4,
          status: "failed",
          message: "招股书事实审计失败，禁止降级放行。",
          detail: failed.error || "招股书事实审计模型失败",
          monitor: { kind: "prospectus", activity: "fact_audit", method, auditLaneCount: lanes.length, targetFindingCount: targetFindings.length, failed: true, failClosed: true }
        });
        return Result.fail(failed.error || "招股书事实审计模型失败");
      }
      const normalizedAudits = results.map((result) => normalizeFactAudit(result.value, {
        draftReport: input.draftReport,
        parsedProspectus: input.parsedProspectus,
        researchDossier: input.researchDossier,
        factReconciliationService
      }));
      const mergedAudit = targeted ? restrictAuditToTargets(mergeFactAudits(normalizedAudits), targetFindings) : mergeFactAudits(normalizedAudits);
      const audit = {
        ...applyProspectusAiHypothesisAuditPolicy(mergedAudit, input.draftReport),
        generation: {
          method,
          models: Array.from(new Set(results.map((result) => result.model).filter(Boolean))),
          auditLanes: lanes.map((lane) => lane.key),
          targetFindingCount: targetFindings.length,
          generatedAt: now()
        }
      };
      await observability.recordFindings({ audit, context, metadata, method });
      const monitor = buildFactAuditMonitor(audit);
      context.reportProgress?.({
        stage: "prospectus-fact-audit",
        stageIndex: 4,
        status: audit.ok ? "success" : "warning",
        message: audit.ok ? "招股书事实审计通过。" : `事实审计发现 ${monitor.blockingFindingCount} 项阻断问题。`,
        detail: `检查 ${monitor.checkedCount} 类事实；共 ${monitor.findingCount} 项发现，其中 ${monitor.warningFindingCount} 项提示。`,
        monitor
      });
      return Result.ok({ audit });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { auditReport };
}

async function generateAuditLane({ lane, input, context, metadata, structuredJsonModelService, method, observability }) {
  try {
    const result = await structuredJsonModelService.generateJson({
      label: `招股书事实审计-${lane.label}`,
      operation: "prospectus_fact_audit",
      checkpointVersion: "prospectus-fact-audit-v1",
      prompt: input.targetFindings?.length
        ? buildProspectusCorrectionAuditPrompt(input, lane)
        : buildProspectusFactAuditPrompt(input, lane),
      timeoutMs: 180000,
      maxTokens: 8000,
      maxAttempts: 2,
      usageType: "公司研究",
      auditMeta: { companyName: metadata.companyName || "", reportChars: String(input.draftReport || "").length, auditLane: lane.key }
    }, context);
    if (!result.ok) throw new Error(result.error || `${lane.label}审计失败`);
    if (input.targetFindings?.length) validateTargetedAuditCodes(result.value, input.targetFindings);
    if (!result.value?.ok && !(Array.isArray(result.value?.findings) && result.value.findings.length)) {
      await observability.recordProtocolIssue({ context, metadata, method, lane });
      return {
        ...result,
        value: {
          ...result.value,
          limitations: uniqueStrings([
            ...stringList(result.value?.limitations),
            "模型返回 ok=false 但未提供可执行 finding；系统以 findings=[] 为准并保留本提示。"
          ])
        }
      };
    }
    return result;
  } catch (error) {
    await observability.recordLaneIssue({ context, metadata, method, lane, error });
    context.reportProgress?.({
      stage: "prospectus-fact-audit",
      stageIndex: 4,
      status: "failed",
      message: `${lane.label}审计结果不可执行。`,
      detail: error.message,
      monitor: { kind: "prospectus", activity: "fact_audit", method, auditLane: lane.key, targetFindingCount: input.targetFindings?.length || 0, failed: true, failClosed: true }
    });
    return Result.fail(error);
  }
}

function validateTargetedAuditCodes(value = {}, targetFindings = []) {
  const allowedCodes = new Set(normalizeTargetFindings(targetFindings).map((finding) => finding.code));
  const returnedCodes = (Array.isArray(value.findings) ? value.findings : [])
    .map((finding) => singleLine(finding?.code).toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 100))
    .filter(Boolean);
  const unexpectedCodes = returnedCodes.filter((code) => !allowedCodes.has(code));
  if (unexpectedCodes.length) {
    throw new Error(`定向复审返回了范围外 finding：${Array.from(new Set(unexpectedCodes)).join("、")}`);
  }
}

function buildProspectusCorrectionAuditPrompt({ metadata = {}, parsedProspectus = {}, draftReport = "", researchDossier = {}, targetFindings = [] } = {}, lane = CORRECTION_AUDIT_LANE) {
  const targets = normalizeTargetFindings(targetFindings);
  const pages = selectTargetAuditPages(parsedProspectus.pages || [], draftReport, targets);
  return [
    "你是 IPO 报告的定向事实复审员。只输出 JSON，不重写报告。",
    `${lane.label}（${lane.key}）：${lane.instruction}`,
    "本轮只复审下列原始 finding。逐项判断对应问题在修订稿中是否仍存在；不得新增 finding、不得扩大问题范围、不得改用新 code。",
    "若原问题已删除或已被证据支持，不输出该 finding。若仍存在，只输出原 code，并从当前修订稿逐字复制新的连续 reportMatch。",
    "critical/high finding 仍须给出可定位 evidenceBasis、evidencePage 和 evidenceMatch；无法定位证据时降为 medium 提示，不得阻断。",
    "数值问题如能唯一映射到权威事实账本，必须沿用原 factIds，并填写当前错误数值 reportedValue、正确值 expectedValue、单位 expectedUnit 和期间 period；不得把一个报告数值映射到多个事实。",
    "输出：{\"ok\":true|false,\"findings\":[{\"actionable\":true,\"severity\":\"critical|high|medium|low\",\"category\":\"anonymous_entity_mapping|named_person_biography|numerical|technical_attribution|valuation|unsupported_negative|external_provenance|other\",\"claimRisk\":\"low|medium|high\",\"code\":\"必须与原 code 一致\",\"reportClaim\":\"问题概述\",\"reportMatch\":\"当前报告逐字原文\",\"factIds\":[\"权威 fact id\"],\"reportedValue\":\"报告中的错误数值及单位\",\"expectedValue\":\"证据中的正确数值及单位\",\"expectedUnit\":\"单位\",\"period\":\"期间\",\"evidenceBasis\":\"prospectus|dossier|calculation\",\"evidencePage\":0,\"evidenceMatch\":\"证据逐字原文\",\"evidence\":\"证据说明\",\"problem\":\"问题\",\"requiredCorrection\":\"修正要求\"}],\"checked\":[\"已复审原 code\"],\"limitations\":[]}",
    "原始阻断项：",
    JSON.stringify(targets, null, 2),
    "文件元数据：",
    JSON.stringify(metadata, null, 2),
    "结构化尽调档案：",
    formatFactAuditDossier(researchDossier, 14000),
    "相关招股书页码证据：",
    pages.map((page) => `Page ${page.page}\n${page.text}`).join("\n\n---\n\n"),
    "当前修订稿：",
    clipDocumentText(draftReport, 26000)
  ].join("\n\n");
}

function buildProspectusFactAuditPrompt({ metadata = {}, parsedProspectus = {}, draftReport = "", researchDossier = {} } = {}, lane = FACT_AUDIT_LANES[0]) {
  const pages = selectFactAuditPages(parsedProspectus.pages || [], draftReport);
  return [
    "你是 IPO 报告事实审计员。只输出 JSON，不重写报告。",
    `本轮独立审计通道：${lane.label}（${lane.key}）。${lane.instruction}`,
    "以下政策已经在初稿生成阶段提供。本轮只核验报告是否违反同一政策，不得临时增加新的写作标准：",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    "逐条检查报告中的重大数字、负面断言、技术归因、人物履历和估值计算。没有原文证据时必须报 finding，不能用常识补足。",
    "审计范围包括标题、小标题、加粗标签、表头、图注、摘要、结论和正文；标题中的断言与正文承担相同举证责任。",
    "重点检查：",
    "1. 报告是否把期末余额写成当期增量，或把流动部分写成债务总额。",
    "2. 是否优先使用招股书最新期数据，并准确区分年度、截止日和期后事件。",
    "3. 应收周转天数、回款、存货消耗、现金、净流动负债等是否采用正确口径。",
    "4. 『未披露』『不存在』『没有锁定期』『没有回购条款』等负面断言是否有充分目录和页面覆盖。",
    "5. 客户供应商重叠是否被错误写成关联/关连交易，股东出售老股是否被错误写成公司融资。",
    "6. 论文、专利和合作研究是否被过度归因为商业产品性能或独立测评。",
    "7. 估值倍数的分子、分母、币种、期间和是否调整后口径是否一致。",
    "8. 报告如把客户A/B/C或供应商A/B等匿名主体映射为具体公司，必须在结构化档案中找到 verified 映射，且同一外部来源同时匹配年度、排名、收入/采购占比、上市状态和业务描述。任一维度缺失、冲突或仅媒体猜测，均应给出 critical finding，要求恢复匿名。",
    "9. 特别检查候选实名公司的上市状态和时间是否与招股书描述相容；不得把尚未上市或上市地点不同的公司映射为『香港联交所上市公司』。",
    "10. 结构化档案将匿名主体标为 not_verified 时，报告任何位置都不得把该标签与实名公司、股东、供应商、关联方或其他身份/关系绑定；即使使用『可能』『据称』『推测』等限定词也必须给出 critical finding。",
    "11. 姓名明确的董事、高管、创始人或其他自然人的年龄、教育、任职、同学、导师、亲属等履历和关系，必须有招股书明确页码或权威外部来源直接支持；否则给出 high finding。引用页码与实际页面不相符也按 high 处理。",
    "12. 报告以『招股书事实』陈述但页码不支持、把『推出/发布』升级成『自研』、或把无 URL 的同行/股权/治理数字写成硬事实，severity 至少为 high；明确标注为情景假设且计算无误的系统判断除外。medium/low 只能用于不影响事实准确性的补证建议。",
    "13. finding.category 必须从 anonymous_entity_mapping、named_person_biography、numerical、technical_attribution、valuation、unsupported_negative、external_provenance、other 中选择；外部内容只有单一来源、来源等级较低、缺少第二来源或没有独立测评时选择 external_provenance，且通常只能给 medium/low。",
    "14. 每个 critical/high finding 必须给出 evidenceBasis。招股书证据使用 prospectus，并填写 evidencePage 与从该页逐字复制的 evidenceMatch；结构化档案证据使用 dossier，并逐字复制档案中的 evidenceMatch；纯估值或比例复算可使用 calculation。无法提供可定位证据时只能给 medium/low 提示。",
    "15. 一级章节『AI 推演与待验证假设』中的规范化假设，如果只涉及产品路线、技术架构、市场扩张或商业化路径，不得仅因缺少直接事实证据给出阻断 finding；证据薄弱或推演过度可给 medium/low。该宽松规则只限附录，正文中的同类断言仍严格审计。",
    "16. AI 推演附录涉及实名人物、匿名客户或供应商映射、精确财务或估值数字、关联关系、违法违规、治理缺陷或其他未披露负面事实时不适用宽松规则，仍按原 category 和 critical/high 标准处理。",
    "17. 对结构化档案 facts 已覆盖的财务数值，必须以 predicate、period、scope 三项共同匹配，不能把 profit_before_tax 当作 net_profit。发现冲突时填写唯一 factIds，并把报告中包含数值和单位的精确连续子串填入 reportedValue，同时填写 expectedValue、expectedUnit 和 period；无法唯一映射时 factIds 留空，不得猜测。",
    "18. externalInsights 中 canUseInBody=true 的内容可以进入正文。单一来源、C/D 级来源、没有多方验证或没有独立测评本身不得形成 critical/high finding；只有 claimRisk=high 且正文把 attribution 要求的弱来源写成无归因确定事实，或与权威证据发生明确冲突时，external_provenance 才可为 high。",
    "匿名映射在结构化档案中完全没有对应标签时，evidenceBasis 使用 dossier，evidenceMatch 精确填写 anonymousEntityMappings，并在 evidence 说明没有 verified 条目；只有 reportMatch 确实把匿名标签绑定实名主体时才可阻断。",
    "输出：{\"ok\":true|false,\"findings\":[{\"actionable\":true,\"severity\":\"critical|high|medium|low\",\"category\":\"anonymous_entity_mapping|named_person_biography|numerical|technical_attribution|valuation|unsupported_negative|external_provenance|other\",\"claimRisk\":\"low|medium|high\",\"code\":\"代码\",\"reportClaim\":\"问题概述\",\"reportMatch\":\"从报告逐字复制的连续原文\",\"factIds\":[\"唯一权威 fact id\"],\"reportedValue\":\"报告中的错误数值及单位\",\"expectedValue\":\"证据中的正确数值及单位\",\"expectedUnit\":\"单位\",\"period\":\"期间\",\"evidenceBasis\":\"prospectus|dossier|calculation\",\"evidencePage\":0,\"evidenceMatch\":\"从证据逐字复制的连续原文\",\"evidence\":\"证据说明\",\"problem\":\"问题\",\"requiredCorrection\":\"修正要求\"}],\"checked\":[\"已检查范围\"],\"limitations\":[\"审计限制\"]}。",
    "findings 只能包含确实需要修改的事项；如果核对后一致、无需修正或只需保持现状，不得输出 finding。每条 reportMatch 必须从待审计报告逐字复制且连续，系统会校验；不要把概括句、改写句或报告中不存在的句子放入 reportMatch。",
    "critical/high 会阻止进入审核草稿；medium/low 作为警告。",
    "文件元数据：",
    JSON.stringify(metadata, null, 2),
    "结构化尽调档案：",
    formatFactAuditDossier(researchDossier),
    "招股书页码证据：",
    pages.map((page) => `Page ${page.page}\n${page.text}`).join("\n\n---\n\n"),
    "待审计报告：",
    clipDocumentText(draftReport, 26000)
  ].join("\n\n");
}

function selectFactAuditPages(allPages = [], draftReport = "") {
  const citedNumbers = new Set(Array.from(String(draftReport || "").matchAll(/(?:Page\s*|第\s*)(\d+)(?:\s*页)?/giu)).map((match) => Number(match[1])));
  const cited = (Array.isArray(allPages) ? allPages : []).filter((page) => citedNumbers.has(Number(page?.page)));
  const targeted = selectTopicAuditPages(allPages, draftReport);
  const selected = selectProspectusEvidencePages(allPages, { maxPages: 26, maxCharsPerPage: 1800 });
  const byPage = new Map([...cited, ...targeted, ...selected].map((page) => [Number(page.page), page]));
  return Array.from(byPage.values()).slice(0, 36).sort((left, right) => Number(left.page) - Number(right.page)).map((page) => ({
    ...page,
    text: clipDocumentText(page.text, 1800)
  }));
}

function selectTargetAuditPages(allPages = [], draftReport = "", targetFindings = []) {
  const targetText = targetFindings.map((finding) => [finding.reportMatch, finding.reportClaim, finding.problem].filter(Boolean).join(" ")).join("\n");
  const citedNumbers = Array.from(targetText.matchAll(/(?:Page\s*|第\s*)(\d+)(?:\s*页)?/giu)).map((match) => Number(match[1]));
  const targetPages = new Set([
    ...targetFindings.map((finding) => Number(finding.evidencePage || 0)),
    ...citedNumbers
  ].filter(Boolean));
  const pinned = (Array.isArray(allPages) ? allPages : []).filter((page) => targetPages.has(Number(page?.page)));
  const topical = selectTopicAuditPages(allPages, targetText || draftReport);
  const fallback = pinned.length || topical.length
    ? []
    : selectProspectusEvidencePages(allPages, { maxPages: 8, maxCharsPerPage: 1800 });
  return Array.from(new Map([...pinned, ...topical, ...fallback].map((page) => [Number(page.page), page])).values())
    .slice(0, 12)
    .map((page) => ({ ...page, text: clipDocumentText(page.text, 1800) }));
}

function selectTopicAuditPages(allPages = [], draftReport = "") {
  const report = String(draftReport || "");
  const topics = [
    { trigger: /赎回|贖回/u, page: /贖回權.*終止|赎回权.*终止|2030年12月31日|現金流出.*贖回|现金流出.*赎回/u },
    { trigger: /客户|客戶|供应商|供應商|关联|關聯/u, page: /五大客戶|五大客户|五大供應商|五大供应商|關聯方交易|关联方交易/u },
    { trigger: /毛利|收入|收益/u, page: /毛利率|分部毛利|分部毛損|分部毛损/u },
    { trigger: /专利|專利|性能|吞吐/u, page: /推理延遲降低|推理延迟降低|已註冊專利|已注册专利/u }
  ];
  const selected = [];
  for (const topic of topics) {
    if (!topic.trigger.test(report)) continue;
    selected.push(...(Array.isArray(allPages) ? allPages : []).filter((page) => topic.page.test(String(page?.text || ""))).slice(0, 4));
  }
  return selected;
}

function formatFactAuditDossier(value = {}, maxChars = 26000) {
  const dossier = value && typeof value === "object" ? value : {};
  return clipDocumentText(JSON.stringify({
    generation: dossier.generation || {},
    facts: dossier.facts || [],
    factLedger: dossier.factLedger || {},
    anonymousEntityMappings: dossier.anonymousEntityMappings || [],
    claims: dossier.claims || [],
    evidence: dossier.evidence || [],
    externalInsights: dossier.externalInsights || [],
    technicalArtifacts: dossier.technicalArtifacts || [],
    valuationScenarios: dossier.valuationScenarios || [],
    coverage: dossier.coverage || {}
  }, null, 2), maxChars);
}

function normalizeFactAudit(value = {}, {
  draftReport = "",
  parsedProspectus = {},
  researchDossier = {},
  factReconciliationService = { reconcileFinding: reconcileFactAuditFinding }
} = {}) {
  const groundingLimitations = [];
  const actionabilityLimitations = [];
  const findings = (Array.isArray(value.findings) ? value.findings : []).map((item) => {
    const grounding = groundFactAuditFinding(item, draftReport);
    if (grounding.status === "non_actionable") return null;
    const category = enumValue(item?.category, [
      "anonymous_entity_mapping",
      "named_person_biography",
      "numerical",
      "technical_attribution",
      "valuation",
      "unsupported_negative",
      "external_provenance",
      "other"
    ], "other");
    const evidenceGrounding = groundFactAuditEvidence({ ...item, category }, {
      pages: parsedProspectus?.pages || [],
      researchDossier
    });
    const reportUnverified = Boolean(draftReport) && grounding.status === "unverified";
    const evidenceUnverified = Boolean(parsedProspectus?.pages?.length)
      && ["critical", "high"].includes(applyCategorySeverityFloor(item?.severity, category))
      && evidenceGrounding.status === "unverified";
    const unverified = reportUnverified || evidenceUnverified;
    if (reportUnverified) groundingLimitations.push(`审计发现 ${singleLine(item?.code || "fact_audit_finding")} 未能定位到报告原文，已降为复审警告。`);
    if (evidenceUnverified) groundingLimitations.push(`审计发现 ${singleLine(item?.code || "fact_audit_finding")} 未能定位到招股书或档案证据，已降为复审警告。`);
    const normalizedFinding = {
      severity: unverified ? "medium" : applyCategorySeverityFloor(item?.severity, category),
      category: unverified ? "other" : category,
      claimRisk: enumValue(item?.claimRisk, ["low", "medium", "high"], category === "external_provenance" ? "low" : "high"),
      code: singleLine(item?.code || "fact_audit_finding").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 100),
      reportClaim: clipDocumentText(item?.reportClaim || "", 900),
      reportMatch: clipDocumentText(grounding.reportMatch || "", 3000),
      evidenceBasis: singleLine(item?.evidenceBasis).toLowerCase(),
      evidencePage: Number(item?.evidencePage || 0),
      evidenceMatch: clipDocumentText(evidenceGrounding.evidenceMatch || "", 1800),
      evidence: clipDocumentText(item?.evidence || "", 900),
      expectedValue: clipDocumentText(item?.expectedValue || "", 200),
      expectedUnit: singleLine(item?.expectedUnit),
      period: singleLine(item?.period),
      problem: clipDocumentText(item?.problem || "", 900),
      requiredCorrection: clipDocumentText(item?.requiredCorrection || "", 900)
    };
    const reconciled = factReconciliationService.reconcileFinding({
      ...normalizedFinding,
      factIds: item?.factIds,
      reportedValue: item?.reportedValue
    }, { draftReport, researchDossier });
    const actionable = assessProspectusFindingActionability({
      ...normalizedFinding,
      factIds: reconciled.factIds,
      reportedValue: clipDocumentText(reconciled.reportedValue || "", 200),
      patch: unverified ? null : reconciled.patch
    }, { draftReport });
    if (actionable.limitation) actionabilityLimitations.push(actionable.limitation);
    return actionable.finding;
  }).filter((item) => item?.problem);
  const protocolLimitations = !value.ok && findings.length === 0
    ? ["模型返回 ok=false 但未提供可执行 finding；系统以 findings=[] 为准并保留本提示。"]
    : [];
  const blockingFindings = findings.filter((item) => ["critical", "high"].includes(item.severity));
  return {
    ok: blockingFindings.length === 0,
    findings,
    blockingFindings,
    checked: stringList(value.checked).slice(0, 24),
    limitations: uniqueStrings([
      ...stringList(value.limitations),
      ...protocolLimitations,
      ...groundingLimitations,
      ...actionabilityLimitations
    ]).slice(0, 16)
  };
}

function applyCategorySeverityFloor(value, category) {
  const severity = enumValue(value, ["critical", "high", "medium", "low"], "medium");
  if (category === "anonymous_entity_mapping") return "critical";
  if (category === "named_person_biography" && ["medium", "low"].includes(severity)) return "high";
  if (["numerical", "technical_attribution", "valuation", "unsupported_negative"].includes(category) && ["medium", "low"].includes(severity)) return "high";
  if (category === "external_provenance" && ["critical", "high"].includes(severity)) return severity;
  return severity;
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function stringList(value) {
  return (Array.isArray(value) ? value : []).map(singleLine).filter(Boolean);
}

function uniqueStrings(values) {
  return Array.from(new Set(stringList(values)));
}

module.exports = {
  createProspectusReportFactAuditService,
  buildProspectusFactAuditPrompt,
  buildProspectusCorrectionAuditPrompt,
  formatFactAuditDossier,
  selectFactAuditPages,
  selectTargetAuditPages,
  normalizeFactAudit,
  mergeFactAudits
};
