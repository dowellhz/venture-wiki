const { dirtySourceScore } = require("./wiki-lint-service.js");
const { auditDraftAccuracy } = require("./data-accuracy-audit-service.js");
const { matchSourceCitations } = require("../text/public.js");
const {
  isMissingInfoText,
  isPlaceholderOnlyText
} = require("../shared/no-evidence-text.js");

function computeDraftQuality({
  draft,
  sources = [],
  material = null,
  minParsedTextLength = 80,
  qualityProfile = "",
  profile = "",
  companyQualityPolicy = null
}) {
  const findings = [];
  const effectiveProfile = String(qualityProfile || profile || draft?.qualityProfile || "").trim();
  const sourceList = Array.isArray(sources) ? sources.filter(Boolean) : [];
  const sourceText = sourceList.map(sourceBodyText).join("\n\n") || String(material?.text || "");
  if (!sourceText.trim() || sourceText.trim().length < minParsedTextLength) {
    findings.push(buildDraftFinding("error", "source_without_body", "来源正文不足", "草稿缺少可验证的来源正文或原始网页，不能直接发布。"));
  }
  if (!hasUsableEvidenceText(sourceList, minParsedTextLength) && isNoEvidencePlaceholderText(sourceText)) {
    findings.push(buildDraftFinding("error", "no_evidence_placeholder_source", "来源正文是无证据占位提示", "公开检索没有获得可引用网页正文，当前材料只是系统占位提示，不能发布为正式条目。"));
  }
  for (const source of sourceList) {
    const dirty = dirtySourceScore(source);
    if (dirty.score >= 2) {
      findings.push(buildDraftFinding(
        dirty.score >= 4 ? "error" : "warn",
        "dirty_source_text",
        "来源正文疑似脏数据",
        `来源「${source.title || source.id || "未命名来源"}」包含${dirty.reasons.join("、")}。`
      ));
    }
  }
  let companyInspection = null;
  if (draft?.type === "公司") {
    companyInspection = companyQualityPolicy?.inspectDraft?.({
      draft,
      sources: sourceList,
      profile: effectiveProfile
    }) || {
      findings: [buildDraftFinding("error", "company_quality_policy_unavailable", "公司质量策略不可用", "草稿已保留，等待质量服务恢复后重试。")],
      requiresReview: true,
      completeness: null
    };
    findings.push(...companyInspection.findings);
    const accuracy = auditDraftAccuracy({ draft, sources: sourceList, material, profile: effectiveProfile });
    for (const finding of accuracy.findings) {
      findings.push(buildDraftFinding(finding.severity, finding.category, finding.title, finding.message));
    }
  }
  collectGenericDraftFindings(draft, findings, { profile: effectiveProfile });
  const defectScore = scoreFindings(findings, { profile: effectiveProfile });
  const completeness = companyInspection?.completeness || null;
  const score = completeness ? Math.min(defectScore, completeness.score) : defectScore;
  const hasError = findings.some((finding) => finding.severity === "error");
  const requiresReview = Boolean(companyInspection?.requiresReview);
  return {
    score,
    scoreBreakdown: {
      defectScore,
      completenessScore: completeness?.score ?? null,
      completenessComponents: completeness?.components || null,
      completenessMetrics: completeness?.metrics || null
    },
    status: hasError ? "blocked" : (requiresReview ? "review" : "ready"),
    findings,
    updatedAt: new Date().toISOString()
  };
}

function collectGenericDraftFindings(draft, findings, options = {}) {
  const profile = String(options.profile || "").trim();
  const isRadarProfile = isRadarQualityProfile(profile);
  const bodyParts = [
    draft?.summary || "",
    draft?.companyIntro || "",
    ...Object.entries(draft?.sections || {})
      .filter(([name]) => name !== "公司简介")
      .map(([, value]) => value)
  ];
  const placeholderParts = bodyParts.filter((part) => isMissingInfoText(part));
  if (placeholderParts.length) {
    findings.push(buildDraftFinding(
      "info",
      "missing_info_placeholder",
      "存在待核验占位",
      "正文仍包含待人工确认或资料不足的占位表达，审核时需确认是否保留。"
    ));
  }
  if (bodyParts.some((part) => hasRepeatedLongSegment(part))) {
    findings.push(buildDraftFinding(isRadarProfile ? "info" : "warn", "repeated_text", "正文疑似重复", "正文中存在较长重复片段，建议重新整理排版或运行清洗。"));
  }
}

function isNoEvidencePlaceholderText(text) {
  const value = String(text || "");
  if (!value.trim()) return false;
  if (value.split(/[\r\n。]+/).filter((line) => line.trim()).every(isPlaceholderOnlyText)) return true;
  return /系统已找到候选\s*URL|未获得可直接引用的网页正文|只生成待补充的条目框架/.test(value) ||
    /仅作为待核验线索|不得当作已发布事实|发布更新前需要人工/.test(value);
}

function buildDraftFinding(severity, category, title, message) {
  return { severity, category, title, message };
}

function scoreFindings(findings, options = {}) {
  const penaltyByCategory = findings.reduce((summary, finding) => {
    const category = finding.category || "unknown";
    const penalty = finding.severity === "error" ? 25 : finding.severity === "warn" ? 8 : 3;
    const cap = finding.severity === "error" ? 50 : finding.severity === "warn" ? 24 : 9;
    summary[category] = Math.min((summary[category] || 0) + penalty, cap);
    return summary;
  }, {});
  const profile = String(options.profile || "").trim();
  let penalty = Object.values(penaltyByCategory).reduce((sum, value) => sum + value, 0);
  if (isRadarQualityProfile(profile)) {
    penalty = applyPenaltyGroupCap(penaltyByCategory, (category) => category.startsWith("company_intro_"), 35, penalty);
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

function isRadarQualityProfile(profile = "") {
  return ["financing_radar", "us_company_radar"].includes(String(profile || "").trim());
}

function applyPenaltyGroupCap(penaltyByCategory, predicate, maxPenalty, totalPenalty) {
  const groupPenalty = Object.entries(penaltyByCategory)
    .filter(([category]) => predicate(category))
    .reduce((sum, [, penalty]) => sum + penalty, 0);
  if (groupPenalty <= maxPenalty) return totalPenalty;
  return totalPenalty - (groupPenalty - maxPenalty);
}

function sourceBodyText(source) {
  return [
    source?.parsedText || "",
    source?.summary || "",
    ...(source?.publicPages || []).flatMap((page) => [page.rawText || "", page.rawMarkdown || ""])
  ].join("\n");
}

function hasUsableEvidenceText(sources = [], minParsedTextLength = 80) {
  return (sources || []).some((source) => {
    const pageHasText = (source?.publicPages || []).some((page) => {
      const text = stripNoEvidencePlaceholderNotes(page.rawText || page.rawMarkdown || "");
      return text.length >= minParsedTextLength && !isNoEvidencePlaceholderText(text);
    });
    if (pageHasText) return true;
    const text = stripNoEvidencePlaceholderNotes(source?.parsedText || source?.extractedMarkdown || source?.summary || "");
    if (text.length < minParsedTextLength) return false;
    return !isNoEvidencePlaceholderText(text);
  });
}

function stripNoEvidencePlaceholderNotes(value = "") {
  return String(value || "")
    .replace(/公司名称[:：][^。；;\n]{0,80}\s*系统已找到候选\s*URL[^。]*。?/g, " ")
    .replace(/系统已找到候选\s*URL[^。]*。?/g, " ")
    .replace(/未获得可直接引用的网页正文[^。]*。?/g, " ")
    .replace(/请只生成待补充的条目框架[^。]*。?/g, " ")
    .replace(/以下是搜索引擎返回的标题、URL\s*和摘要片段，仅作为待核验线索。?\s*可以用于生成待更新内容，但不得当作已发布事实；?\s*发布更新前需要人工打开\s*URL\s*核验或补充可解析材料。?/g, " ")
    .replace(/以下是搜索引擎返回的标题、URL\s*和摘要片段[，,。]?/g, " ")
    .replace(/当前来源未找到相关可确认信息，需补充材料或人工核验。?/g, " ")
    .replace(/仅作为待核验线索。?/g, " ")
    .replace(/不得当作已发布事实。?/g, " ")
    .replace(/发布更新前需要人工打开\s*URL\s*核验或补充可解析材料。?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasCeoStructure(text) {
  const value = String(text || "");
  const hasName = /[\u4e00-\u9fa5]{2,4}[，,、\s]*(?:创始人|CEO|首席执行官|董事长|总经理)/.test(value) ||
    /(?:创始人|CEO|首席执行官|董事长|总经理)[\u4e00-\u9fa5]{2,4}/.test(value);
  const hasEducation = /(本科|硕士|博士|毕业|大学|学院|MBA|PhD|Master|Bachelor)/i.test(value);
  const hasCareer = /(曾任|任职|负责|履历|工作|加入|创办|联合创始|经历|前[\u4e00-\u9fa5A-Za-z0-9·\s]{2,40}(?:副总裁|总裁|总监|主管|负责人|科学家|工程师|经理|合伙人|教授|研究员))/i.test(value);
  return hasName && (hasEducation || hasCareer);
}

function isSourceDumpCompanyIntro(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  const sourceMarkers = matchSourceCitations(value).length;
  const templateSignals = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  return /官网升级维护公告|系统升级中|投资者关系邮箱|业务联络邮箱/.test(value) ||
    /受让[^。；\n]{0,80}老股|Key\s*Terms|主要条款|反稀释|优先清算权|优先认购权|老股权利/.test(value) ||
    (sourceMarkers >= 2 && templateSignals < 2 && /(记者|报道|财经APP|递表|港交所|新浪|21世纪经济报道|36氪|腾讯新闻|凤凰网)/.test(value));
}

function hasRepeatedLongSegment(text) {
  const value = String(text || "").replace(/\s+/g, " ");
  const segments = value.match(/[\u4e00-\u9fa5A-Za-z0-9，。；、:：,. ]{28,80}/g) || [];
  const seen = new Set();
  for (const segment of segments) {
    const normalized = segment.trim();
    if (normalized.length < 28) continue;
    if (seen.has(normalized)) return true;
    seen.add(normalized);
  }
  return false;
}

module.exports = {
  computeDraftQuality,
  buildDraftFinding,
  sourceBodyText,
  hasUsableEvidenceText,
  isRadarQualityProfile,
  hasCeoStructure,
  isSourceDumpCompanyIntro
};
