"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  normalizeCompanyLookupName,
  normalizeUsCompanyIdentityName
} = require("../shared/company-name-normalizer.js");
const {
  normalizeFinancingReportInsightQuality,
  unavailableFinancingReportInsightQuality
} = require("./financing-report-insight-quality.js");

function createFinancingReportFactAuditService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function auditReport({
    digest = {},
    report = "",
    sources = [],
    reportKind = "weekly",
    variant = ""
  } = {}, context = {}) {
    if (!String(report || "").trim()) return Result.fail("融资研究正文为空");
    const cadence = normalizeReportKind(reportKind);
    if (!structuredJsonModelService?.generateJson) {
      return Result.ok({
        auditUnavailable: true,
        issues: [],
        contentIssues: [],
        blockingIssues: [],
        insightQuality: unavailableFinancingReportInsightQuality(),
        warnings: ["结构化事实审计服务未配置"]
      });
    }
    const generated = await structuredJsonModelService.generateJson({
      label: `${cadence === "monthly" ? "月报" : "周报"}融资事实审计`,
      operation: `financing_${cadence}_research_audit`,
      checkpointVersion: "financing-report-fact-audit-v1",
      prompt: buildFinancingReportFactAuditPrompt({ digest, report, sources, reportKind: cadence, variant }),
      timeoutMs: 90000,
      maxTokens: 7000,
      maxAttempts: 3,
      temperature: 0,
      usageType: cadence === "monthly" ? "融资月报" : "融资周报",
      auditMeta: {
        digestId: digest.id || "",
        eventCount: collectDigestEvents(digest).length,
        reportKind: cadence,
        variant: variant || digest.variant || ""
      }
    }, context);
    if (!generated.ok) {
      await audit.record("financing.report_fact_audit_unavailable", {
        actor: "融资报告事实审计",
        digestId: digest.id || "",
        reportKind: cadence,
        variant: variant || digest.variant || "",
        reason: generated.error || "结构化审计失败"
      }).catch(() => {});
      return Result.ok({
        auditUnavailable: true,
        issues: [],
        contentIssues: [],
        blockingIssues: [],
        insightQuality: unavailableFinancingReportInsightQuality(),
        warnings: [`结构化事实审计不可用：${generated.error || "未知错误"}`]
      });
    }
    const issues = normalizeAuditIssues(generated.value?.issues)
      .map(applyExternalCasePolicy)
      .map(applySourceGapPolicy)
      .filter(Boolean)
      .map(applyAuditBlockingPolicy);
    const contentIssues = normalizeContentIssues(generated.value?.contentIssues);
    const insightQuality = normalizeFinancingReportInsightQuality(generated.value?.insightQuality, {
      eventCount: collectDigestEvents(digest).length
    });
    const blockingIssues = issues.filter(isBlockingAuditIssue);
    await audit.record("financing.report_fact_audited", {
      actor: "融资报告事实审计",
      digestId: digest.id || "",
      reportKind: cadence,
      variant: variant || digest.variant || "",
      issueCount: issues.length,
      contentIssueCount: contentIssues.length,
      insightQualityScore: insightQuality.overall,
      insightQualityNeedsEnhancement: insightQuality.needsEnhancement,
      blockingIssueCount: blockingIssues.length
    }).catch(() => {});
    return Result.ok({
      auditUnavailable: false,
      issues,
      contentIssues,
      blockingIssues,
      insightQuality,
      warnings: [
        ...issues.filter((issue) => !isBlockingAuditIssue(issue)).map((issue) => issue.message),
        ...insightQuality.warnings.map((warning) => `Insight：${warning}`)
      ]
    });
  }

  return { auditReport };
}

function buildFinancingReportFactAuditPrompt({
  digest = {},
  report = "",
  sources = [],
  reportKind = "weekly",
  variant = ""
} = {}) {
  const events = buildAuditEventWhitelist(digest);
  const cadenceLabel = normalizeReportKind(reportKind) === "monthly" ? "月报" : "周报";
  const periodLabel = cadenceLabel === "月报" ? "本月" : "本周";
  return [
    `审计${cadenceLabel}融资研究的事实边界和外部研究来源。只输出 JSON，不改写报告。`,
    `报告类型：${cadenceLabel}；变体：${variant || digest.variant || "通用"}。`,
    "先逐条判断 claimScope：weekly_event 表示报告明确把内容写成本报告日期范围内的融资事件（字段名为兼容既有协议，月报同样使用）；external_research 表示 ODR 补充的外部公司案例、历史事件、行业数据或第三方观点；analysis 表示基于证据作出的分析判断。",
    `允许 ODR 补充白名单外公司、历史融资案例、技术与产品信息、市场数据、机构观点和分析观点；只要没有冒充${periodLabel}融资事件，就不得因为公司不在白名单而报告 unknown_funding_company 或 entity_confusion。`,
    "重点检查：",
    `1. weekly_event 是否把白名单外公司写成${periodLabel}融资主体；`,
    "2. weekly_event 的公司主体是否混淆；",
    "3. weekly_event 的金额、轮次、估值、投资方是否与输入冲突；",
    "4. external_research 中可核验的外部事实是否提供可定位的 http/https 来源 URL；",
    `5. analysis 是否清楚表现为分析判断，而不是伪装成确定的${periodLabel}融资事实。`,
    "来源 URL 可以紧邻主张，也可以位于能明确映射该主张的参考来源或来源索引中。不要因为观点不是结构化事件原文而报错。",
    "投资判断允许是可能不正确的推断。不要因为观点大胆、不确定、缺少确定性结论或不是来源原话而报事实错误；事实底座可核验、推理链清楚即可。",
    "另外对最终报告的 insight 做非阻断评分：新颖性、推理完整度、投资相关性、跨事件综合、可证伪性各 0—5 分。评分偏低只能建议增强，绝不能形成 blocking issue。",
    "有效 insight 至少应区分观察、解释、价值捕获、投资含义和证伪条件；反共识判断只要明确是分析假设，就应保留并评分。",
    "结构化事件字段为空只表示系统未收录，不代表报告中的有来源补充与系统冲突；不得把空字段当成 funding_fact_conflict。",
    "不要因为报告缺少可选背景、存在谨慎措辞、某字段未披露或只有 medium/low 提示而判定阻断。",
    "severity 只能是 critical、high、medium、low；type 只能是 entity_confusion、unknown_funding_company、funding_fact_conflict、unsupported_claim、source_gap。",
    `只有 claimScope=weekly_event 且存在无法安全隔离的主体混淆、白名单外${periodLabel}融资主体或明确关键融资事实冲突，才允许使用 critical。high 及以下只作为观察期 warning，不阻止产出。critical 也只是候选，必须同时填写 blockingConfirmed=true、与 type 对应的 blockingBasis，并分别给出 expectedValue（结构化事实）与 reportedValue（报告原文）；无法给全时必须降为 medium/low。`,
    "blockingBasis 只能是 entity_identity_conflict、unlisted_weekly_subject、authoritative_fact_mismatch、none。entity_confusion 对应 entity_identity_conflict；unknown_funding_company 对应 unlisted_weekly_subject；funding_fact_conflict 对应 authoritative_fact_mismatch。",
    "外部研究缺少来源使用 source_gap；分析推导过强使用 unsupported_claim。这两类问题只提示定点补来源或降级措辞，不得要求删除外部公司或整篇重写。",
    "另外识别没有投资信息增量的内容：跨公司机械重复的结论、只说关注/验证/待观察的空泛建议、列出行业研究问题却没有回答、只复述融资事实而没有归纳规律。",
    "AI 周报中的公司雷达动作（深入研究、持续跟踪、技术观察、暂不关注）只要同时给出项目特有的判断与证据缺口，就不是空泛建议。下周观察指标只要明确可观察事实及其会增强、削弱或证伪的判断，也不是任务清单或废话。",
    "本周投资简报对正文结论作一次压缩复述属于必要导读；只有大段照搬论证或公司介绍时才标记 repetition。",
    "不要把具体的因果判断、价值链判断、投资启发或可反驳观点标成废话，即使该观点未必正确。contentIssues 永远不属于事实阻断，只用于删改低价值内容。",
    `unknown_funding_company 还必须输出 presentedAsWeeklyEvent；仅当正文确实把它计入${periodLabel}融资统计时为 true，正文明确写明外部案例、不属于${periodLabel}或不计入统计时必须为 false。`,
    "输出：{\"issues\":[{\"severity\":\"\",\"type\":\"\",\"claimScope\":\"weekly_event|external_research|analysis\",\"presentedAsWeeklyEvent\":true,\"blockingConfirmed\":false,\"blockingBasis\":\"none\",\"expectedValue\":\"结构化事实或白名单状态\",\"reportedValue\":\"报告中的冲突原文\",\"companyName\":\"\",\"sourceUrl\":\"\",\"message\":\"简短中文问题\",\"evidence\":\"报告中的相关表述\",\"repairInstruction\":\"定点修复要求\"}],\"contentIssues\":[{\"type\":\"boilerplate|repetition|unanswered_research|description_only\",\"section\":\"章节名\",\"message\":\"为什么没有投资信息增量\",\"evidence\":\"报告原句\",\"repairInstruction\":\"删除或改写要求\"}],\"insightQuality\":{\"insightCount\":0,\"novelty\":0,\"reasoningCompleteness\":0,\"investmentRelevance\":0,\"crossEventSynthesis\":0,\"falsifiability\":0,\"overall\":0,\"strengths\":[],\"warnings\":[]}}。",
    "",
    "结构化事件白名单：",
    JSON.stringify(events),
    "",
    "待审计报告：",
    String(report || "").slice(0, 50000),
    "",
    "ODR 返回的外部来源（只有能明确映射到相关主张时才视为有来源）：",
    JSON.stringify(normalizeResearchSources(sources))
  ].join("\n");
}

function buildAuditEventWhitelist(digest = {}) {
  const grouped = new Map();
  for (const event of collectDigestEvents(digest)) {
    const companyName = event.companyName || event.displayName || "";
    const identity = companyIdentity(companyName);
    if (!identity) continue;
    const current = grouped.get(identity) || {
      companyName,
      regions: [],
      financingDates: [],
      financingRounds: [],
      financingAmounts: [],
      financingValuations: [],
      investors: [],
      businesses: [],
      sourceUrls: []
    };
    grouped.set(identity, {
      ...current,
      regions: dedupeStrings([...current.regions, event.region]),
      financingDates: dedupeStrings([...current.financingDates, event.financingDate]),
      financingRounds: dedupeStrings([...current.financingRounds, event.financingRound]),
      financingAmounts: dedupeStrings([...current.financingAmounts, event.financingAmount]),
      financingValuations: dedupeStrings([
        ...current.financingValuations,
        event.financingValuation || event.valuation
      ]),
      investors: dedupeStrings([...current.investors, ...(event.investors || [])]),
      businesses: dedupeStrings([...current.businesses, event.business || event.summary]),
      sourceUrls: dedupeStrings([...current.sourceUrls, ...(event.sourceUrls || [])])
    });
  }
  return [...grouped.values()];
}

function normalizeResearchSources(values = []) {
  return (Array.isArray(values) ? values : []).map((item) => {
    const url = typeof item === "string" ? item : item?.url;
    if (!/^https?:\/\/\S+$/i.test(String(url || "").trim())) return null;
    return {
      url: String(url).trim().slice(0, 1000),
      title: compact(typeof item === "string" ? "" : item?.title, 240)
    };
  }).filter(Boolean).slice(0, 200);
}

function normalizeAuditIssues(values = []) {
  const severities = new Set(["critical", "high", "medium", "low"]);
  const types = new Set(["entity_confusion", "unknown_funding_company", "funding_fact_conflict", "unsupported_claim", "source_gap"]);
  const claimScopes = new Set(["weekly_event", "external_research", "analysis"]);
  const blockingBases = new Set([
    "entity_identity_conflict",
    "unlisted_weekly_subject",
    "authoritative_fact_mismatch",
    "none"
  ]);
  return (Array.isArray(values) ? values : []).map((item) => {
    const severity = String(item?.severity || "").trim().toLowerCase();
    const type = String(item?.type || "").trim().toLowerCase();
    const claimScope = String(item?.claimScope || "").trim().toLowerCase();
    if (!severities.has(severity) || !types.has(type)) return null;
    return {
      severity,
      type,
      claimScope: claimScopes.has(claimScope) ? claimScope : inferClaimScope(type),
      presentedAsWeeklyEvent: typeof item?.presentedAsWeeklyEvent === "boolean"
        ? item.presentedAsWeeklyEvent
        : null,
      blockingConfirmed: item?.blockingConfirmed === true,
      blockingBasis: blockingBases.has(String(item?.blockingBasis || "").trim().toLowerCase())
        ? String(item.blockingBasis).trim().toLowerCase()
        : "none",
      expectedValue: compact(item?.expectedValue, 500),
      reportedValue: compact(item?.reportedValue, 500),
      companyName: compact(item?.companyName, 120),
      sourceUrl: normalizeSourceUrl(item?.sourceUrl),
      message: compact(item?.message, 320),
      evidence: compact(item?.evidence, 500),
      repairInstruction: compact(item?.repairInstruction, 320)
    };
  }).filter((item) => item?.message).slice(0, 30);
}

function applyAuditBlockingPolicy(issue = {}) {
  if (!isHardFactCandidate(issue)) {
    return {
      ...issue,
      blockingDecision: "warning",
      blockingReason: issue.claimScope === "analysis"
        ? "投资分析与 insight 只记录提示，不阻止产出"
        : "未形成可阻断的本期关键融资硬事实冲突"
    };
  }
  if (issue.severity !== "critical") {
    return {
      ...issue,
      blockingDecision: "warning",
      blockingReason: "观察期策略：high 及以下仅记录，不阻止产出"
    };
  }
  const expectedBasis = {
    entity_confusion: "entity_identity_conflict",
    unknown_funding_company: "unlisted_weekly_subject",
    funding_fact_conflict: "authoritative_fact_mismatch"
  }[issue.type];
  const hasComparedValues = Boolean(issue.expectedValue && issue.reportedValue);
  const explicitlyWeekly = issue.type !== "unknown_funding_company"
    || issue.presentedAsWeeklyEvent === true;
  const confirmed = issue.blockingConfirmed === true
    && issue.blockingBasis === expectedBasis
    && hasComparedValues
    && explicitlyWeekly;
  if (confirmed) {
    return {
      ...issue,
      blockingDecision: "blocked",
      blockingReason: "已提供结构化事实与报告原文的明确冲突依据"
    };
  }
  return {
    ...issue,
    severity: "medium",
    blockingConfirmed: false,
    blockingDecision: "warning",
    blockingReason: "缺少可复核的硬事实冲突依据"
  };
}

function isHighSeverityHardFactCandidate(issue = {}) {
  return issue.severity === "critical" && isHardFactCandidate(issue);
}

function isHardFactCandidate(issue = {}) {
  return ["critical", "high"].includes(issue.severity)
    && issue.claimScope === "weekly_event"
    && ["entity_confusion", "unknown_funding_company", "funding_fact_conflict"].includes(issue.type);
}

function applyExternalCasePolicy(issue = {}) {
  if (issue.type !== "unknown_funding_company") return issue;
  const explicitlyExternal = issue.presentedAsWeeklyEvent === false
    || describesExternalCase([
      issue.evidence,
      issue.reportedValue,
      issue.message,
      issue.repairInstruction
    ].join("\n"));
  if (!explicitlyExternal) return issue;
  return {
    ...issue,
    severity: ["critical", "high"].includes(issue.severity) ? "medium" : issue.severity,
    claimScope: "external_research",
    presentedAsWeeklyEvent: false
  };
}

function describesExternalCase(value = "") {
  const text = String(value || "");
  return /(?:外部(?:案例|参考|研究|背景)|历史(?:案例|事件|融资|背景)|不(?:属于|计入|构成)本(?:周|月)(?:融资)?(?:事件|统计)|不构成本(?:周|月)融资统计)/u.test(text);
}

function applySourceGapPolicy(issue = {}) {
  if (issue.type !== "source_gap") return issue;
  const text = [issue.sourceUrl, issue.evidence, issue.reportedValue, issue.message].join(" ");
  return /https?:\/\/\S+/i.test(text) ? null : issue;
}

function normalizeContentIssues(values = []) {
  const types = new Set(["boilerplate", "repetition", "unanswered_research", "description_only"]);
  return (Array.isArray(values) ? values : []).map((item) => {
    const type = String(item?.type || "").trim().toLowerCase();
    if (!types.has(type)) return null;
    return {
      type,
      section: compact(item?.section, 120),
      message: compact(item?.message, 320),
      evidence: compact(item?.evidence, 500),
      repairInstruction: compact(item?.repairInstruction, 320)
    };
  }).filter((item) => item?.message && item?.evidence).slice(0, 30);
}

function isBlockingAuditIssue(issue = {}) {
  return isHighSeverityHardFactCandidate(issue)
    && issue.blockingConfirmed === true
    && issue.blockingDecision === "blocked";
}

function inferClaimScope(type = "") {
  return ["entity_confusion", "unknown_funding_company", "funding_fact_conflict"].includes(type)
    ? "weekly_event"
    : (type === "source_gap" ? "external_research" : "analysis");
}

function normalizeSourceUrl(value = "") {
  const text = compact(value, 500);
  return /^https?:\/\/\S+$/i.test(text) ? text : "";
}

function collectDigestEvents(digest = {}) {
  if (Array.isArray(digest.allEvents)) return digest.allEvents;
  return [...(digest.cnEvents || []), ...(digest.overseasEvents || [])];
}

function companyIdentity(value = "") {
  return normalizeUsCompanyIdentityName(value) || normalizeCompanyLookupName(value);
}

function dedupeStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

function normalizeReportKind(value = "weekly") {
  return String(value || "").trim().toLowerCase() === "monthly" ? "monthly" : "weekly";
}

function compact(value = "", maxLength = 320) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

module.exports = {
  buildFinancingReportFactAuditPrompt,
  createFinancingReportFactAuditService,
  applyAuditBlockingPolicy,
  applyExternalCasePolicy,
  applySourceGapPolicy,
  buildAuditEventWhitelist,
  isBlockingAuditIssue,
  normalizeAuditIssues,
  normalizeContentIssues
};
