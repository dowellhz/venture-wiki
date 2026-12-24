const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const DEFAULT_REVIEW_REQUIRED_CATEGORIES = [
  "company_evidence_conflict",
  "company_evidence_current_snapshot_only",
  "material_evidence_weak",
  "cross_section_heading_dump",
  "financial_contains_financing_only",
  "financial_signal_missing",
  "financing_history_current_round_mix",
  "current_round_history_mix"
];

const DEFAULT_FATAL_BLOCK_CATEGORIES = [
  "source_without_body",
  "no_evidence_placeholder_source",
  "company_intro_source_dump",
  "company_field_evidence_missing",
  "company_identity_mismatch",
  "company_definition_entity_mismatch",
  "company_generation_incomplete",
  "company_leadership_mismatch",
  "radar_company_summary_not_definition",
  "company_source_entity_mismatch",
  "company_section_semantic_mismatch",
  "financing_radar_financing_missing",
  "financing_current_round_stale",
  "financing_round_regression"
];
const MANDATORY_FATAL_BLOCK_CATEGORIES = [
  "financing_radar_financing_missing"
];

const DEFAULT_AUTO_PUBLISH_BLOCK_CATEGORIES = [
  "company_section_placeholder",
  "repeated_text"
];

const REVIEW_REQUIRED_CATEGORIES = new Set(DEFAULT_REVIEW_REQUIRED_CATEGORIES);
const FATAL_BLOCK_CATEGORIES = new Set(DEFAULT_FATAL_BLOCK_CATEGORIES);
const AUTO_PUBLISH_BLOCK_CATEGORIES = new Set(DEFAULT_AUTO_PUBLISH_BLOCK_CATEGORIES);
const AUTO_PUBLISH_BLOCK_MAX_SCORE = 44;
const RADAR_AUTO_PUBLISH_MIN_SCORE = 44;

const MATERIAL_EVIDENCE_FIELD_PATTERN = /融资|投资方|轮次|估值|金额|财务|收入|营收|利润|ARR|GMV|客户数|成立|总部|CEO|创始/;

function collectCompanyEvidenceFindings(draft = {}, options = {}) {
  const findings = [];
  const fieldEvidence = Array.isArray(draft.fieldEvidence) ? draft.fieldEvidence : [];
  const profile = normalizeQualityProfile(options.profile || options.qualityProfile || draft.qualityProfile);
  if (!fieldEvidence.length) {
    if (profile === "financing_radar") {
      findings.push(buildDraftFinding(
        "error",
        "company_field_evidence_missing",
        "公司字段证据缺失",
        "融资雷达草稿没有生成字段级证据，无法验证公司主体、融资事实和关键栏目，禁止自动发布。"
      ));
    }
    return findings;
  }
  const conflicts = fieldEvidence.filter((item) => item?.status === "conflict");
  if (conflicts.length) {
    findings.push(buildDraftFinding(
      "warn",
      "company_evidence_conflict",
      "公司字段存在来源冲突",
      `字段证据中有 ${conflicts.length} 项冲突：${summarizeEvidenceLabels(conflicts)}。系统应优先补搜或重跑相关字段解决。`
    ));
  }
  const weakMaterial = fieldEvidence.filter((item) => item?.status === "weak" && isMaterialEvidenceField(item));
  if (weakMaterial.length) {
    const radarOnlySoftFields = isRadarQualityProfile(profile) && weakMaterial.every(isRadarSoftEvidenceField);
    findings.push(buildDraftFinding(
      radarOnlySoftFields ? "info" : "warn",
      "material_evidence_weak",
      "关键公司字段证据不足",
      `关键字段缺少来源支撑：${summarizeEvidenceLabels(weakMaterial)}。系统应优先补搜或重跑相关字段补齐来源。`
    ));
  }
  const snapshotOnlyMaterial = fieldEvidence.filter((item) => isMaterialEvidenceField(item) && hasOnlyCurrentSnapshotSources(item));
  if (snapshotOnlyMaterial.length) {
    findings.push(buildDraftFinding(
      "warn",
      "company_evidence_current_snapshot_only",
      "关键公司字段仅由当前正文快照支撑",
      `关键字段只引用当前正文快照，不能作为独立证据：${summarizeEvidenceLabels(snapshotOnlyMaterial)}。系统应优先补充上传资料、官网、公告或可信媒体来源。`
    ));
  }
  const pending = fieldEvidence.filter((item) => item?.status === "pending");
  if (pending.length) {
    findings.push(buildDraftFinding(
      "info",
      "company_evidence_pending",
      "公司字段包含待核验信息",
      `有 ${pending.length} 个字段仍标记待核验：${summarizeEvidenceLabels(pending)}。`
    ));
  }
  return findings;
}

function evaluateCompanyPublishGate({ draft = {}, quality = {}, autoApproved = false, config = {}, qualityProfile = "" } = {}) {
  if (draft?.type !== "公司") return { ok: true, blocked: false, categories: [] };
  const findings = Array.isArray(quality.findings) ? quality.findings : [];
  const categories = Array.from(new Set(findings.map((finding) => finding.category).filter(Boolean)));
  const gateConfig = buildCompanyQualityGateConfig(config);
  const profile = normalizeQualityProfile(qualityProfile || config.qualityProfile || quality.qualityProfile || draft.qualityProfile);
  const score = Number(quality.score || 0);
  const radarProfile = isRadarQualityProfile(profile);
  const hasBlockingQuality = quality.status === "blocked";
  const fatalCategories = categories.filter((category) => gateConfig.fatalBlockCategories.has(category));
  const hasFatalBlock = fatalCategories.length > 0;
  const radarAutoPublishAllowed = Boolean(autoApproved)
    && radarProfile
    && score >= gateConfig.radarAutoPublishMinScore
    && !hasFatalBlock;
  const reviewBlocked = Boolean(autoApproved) && radarProfile && quality.status === "review" && !radarAutoPublishAllowed;
  const radarQualityBlocked = Boolean(autoApproved) && radarProfile && hasBlockingQuality && !radarAutoPublishAllowed;
  const hasDirtyStructure = Array.from(gateConfig.autoPublishBlockCategories).some((category) => categories.includes(category));
  const radarScoreBlocked = Boolean(autoApproved)
    && radarProfile
    && score < gateConfig.radarAutoPublishMinScore;
  const dirtyStructureBlocked = Boolean(autoApproved)
    && !radarProfile
    && hasDirtyStructure
    && score < gateConfig.autoPublishBlockMaxScore;
  const autoPublishBlocked = radarScoreBlocked || dirtyStructureBlocked;
  const blockingQuality = hasBlockingQuality && !radarAutoPublishAllowed;
  const blocked = blockingQuality || hasFatalBlock || autoPublishBlocked;
  const reason = hasFatalBlock
    ? "草稿存在不可绕过的质量问题"
    : radarScoreBlocked
      ? `公司草稿评分低于自动发布阈值 ${gateConfig.radarAutoPublishMinScore}`
      : dirtyStructureBlocked
        ? "公司草稿存在结构化质量问题，自动发布已停止"
        : blockingQuality ? "草稿质量门禁未通过" : "";
  return {
    ok: !blocked,
    blocked,
    fatalBlocked: hasFatalBlock,
    fatalCategories,
    autoPublishBlocked,
    reviewBlocked,
    radarQualityBlocked,
    radarScoreBlocked,
    autoPublishBlockMaxScore: gateConfig.autoPublishBlockMaxScore,
    radarAutoPublishAllowed,
    radarAutoPublishMinScore: gateConfig.radarAutoPublishMinScore,
    categories,
    reason
  };
}

function buildCompanyQualityGateAudit({ draft = {}, quality = {}, gate = {}, actor = "", enforcement = {} } = {}) {
  const findings = Array.isArray(quality.findings) ? quality.findings : [];
  const gateDecision = gate.blocked ? "blocked" : (quality.status === "review" ? "review" : "ready");
  const publishDecision = enforcement.publishDecision || (gate.blocked ? "blocked" : "allowed");
  return {
    actor: actor || "公司质量门禁",
    draftId: draft.id || "",
    title: draft.title || "",
    decision: gateDecision,
    gateDecision,
    publishDecision,
    enforced: Boolean(enforcement.enforced),
    bypassRequested: Boolean(enforcement.bypassRequested),
    bypassed: publishDecision === "bypassed",
    fatalBlocked: Boolean(gate.fatalBlocked),
    autoPublishBlocked: Boolean(gate.autoPublishBlocked),
    radarAutoPublishAllowed: Boolean(gate.radarAutoPublishAllowed),
    reason: gate.reason || "",
    qualityScore: Number(quality.score || 0),
    qualityStatus: quality.status || "",
    findings: findings.map((finding) => finding.category).filter(Boolean),
    findingSeverities: summarizeFindingSeverities(findings)
  };
}

function requiresCompanyReview(findings = []) {
  const config = buildCompanyQualityGateConfig();
  return findings.some((finding) => config.reviewRequiredCategories.has(finding.category));
}

function isMaterialEvidenceField(item = {}) {
  return MATERIAL_EVIDENCE_FIELD_PATTERN.test(`${item.fieldLabel || ""}\n${item.fieldKey || ""}`);
}

function hasOnlyCurrentSnapshotSources(item = {}) {
  const sources = Array.isArray(item.sources) ? item.sources : [];
  return sources.length > 0 && sources.every((source) => source?.sourceTrust === "current_snapshot");
}

function buildCompanyQualityGateConfig(overrides = {}) {
  return {
    reviewRequiredCategories: new Set(readCategoryList(
      overrides.reviewRequiredCategories,
      getRuntimeEnvValue("COMPANY_QUALITY_REVIEW_REQUIRED_CATEGORIES"),
      DEFAULT_REVIEW_REQUIRED_CATEGORIES
    )),
    fatalBlockCategories: new Set([
      ...readCategoryList(
        overrides.fatalBlockCategories,
        getRuntimeEnvValue("COMPANY_QUALITY_FATAL_BLOCK_CATEGORIES"),
        DEFAULT_FATAL_BLOCK_CATEGORIES
      ),
      ...MANDATORY_FATAL_BLOCK_CATEGORIES
    ]),
    autoPublishBlockCategories: new Set(readCategoryList(
      overrides.autoPublishBlockCategories,
      getRuntimeEnvValue("COMPANY_QUALITY_AUTO_PUBLISH_BLOCK_CATEGORIES"),
      DEFAULT_AUTO_PUBLISH_BLOCK_CATEGORIES
    )),
    autoPublishBlockMaxScore: readNumber(
      overrides.autoPublishBlockMaxScore,
      getRuntimeEnvValue("COMPANY_QUALITY_AUTO_PUBLISH_BLOCK_MAX_SCORE"),
      AUTO_PUBLISH_BLOCK_MAX_SCORE
    ),
    radarAutoPublishMinScore: readNumber(
      overrides.radarAutoPublishMinScore,
      getRuntimeEnvValue("COMPANY_QUALITY_RADAR_AUTO_PUBLISH_MIN_SCORE"),
      RADAR_AUTO_PUBLISH_MIN_SCORE
    )
  };
}

function readCategoryList(override, envValue, fallback) {
  if (Array.isArray(override)) return override.map(cleanCategory).filter(Boolean);
  if (override instanceof Set) return Array.from(override).map(cleanCategory).filter(Boolean);
  const raw = String(envValue || "").trim();
  if (!raw) return fallback.slice();
  return raw.split(/[,\s，、;；|]+/).map(cleanCategory).filter(Boolean);
}

function readNumber(override, envValue, fallback) {
  const source = override ?? envValue;
  const value = Number(source);
  return Number.isFinite(value) ? value : fallback;
}

function cleanCategory(value) {
  return String(value || "").trim();
}

function normalizeQualityProfile(value) {
  return String(value || "").trim();
}

function isRadarQualityProfile(value) {
  return ["financing_radar", "us_company_radar"].includes(normalizeQualityProfile(value));
}

function isRadarSoftEvidenceField(item = {}) {
  return /CEO|创始|团队|成立|总部/.test(`${item.fieldLabel || ""}\n${item.fieldKey || ""}`);
}

function summarizeEvidenceLabels(items = []) {
  const labels = Array.from(new Set(items.map((item) => item.fieldLabel || item.fieldKey || "未命名字段").filter(Boolean)));
  const visible = labels.slice(0, 5).join("、");
  return labels.length > 5 ? `${visible} 等` : visible;
}

function buildDraftFinding(severity, category, title, message) {
  return { severity, category, title, message };
}

function summarizeFindingSeverities(findings = []) {
  return findings.reduce((summary, finding) => {
    const key = finding.severity || "info";
    summary[key] = (summary[key] || 0) + 1;
    return summary;
  }, {});
}

module.exports = {
  AUTO_PUBLISH_BLOCK_CATEGORIES,
  AUTO_PUBLISH_BLOCK_MAX_SCORE,
  FATAL_BLOCK_CATEGORIES,
  RADAR_AUTO_PUBLISH_MIN_SCORE,
  REVIEW_REQUIRED_CATEGORIES,
  buildCompanyQualityGateConfig,
  collectCompanyEvidenceFindings,
  evaluateCompanyPublishGate,
  buildCompanyQualityGateAudit,
  requiresCompanyReview,
  isMaterialEvidenceField,
  hasOnlyCurrentSnapshotSources,
  summarizeEvidenceLabels,
  isRadarQualityProfile
};
