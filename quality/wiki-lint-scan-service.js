const { chunkItems } = require("./wiki-lint-scan-pagination.js");
const { createDefaultLintRules } = require("./lint-rules/default-rules.js");
const { filterLintRules } = require("./lint-rules/lint-rule.js");
const { buildAiReviewFindingInputs } = require("./wiki-lint-ai-review-service.js");
const { detectCompanyFieldGaps, hasStaleClaim } = require("./wiki-lint-entry-signals.js");
const { buildFinding } = require("./wiki-lint-finding-model.js");
const {
  dirtySourceScore,
  hasUsableSourceBody,
  isSourceDumpCompanyIntro,
  stripCitations
} = require("./wiki-lint-source-quality-service.js");

const SOURCE_INDEPENDENT_RULE_IDS = new Set([
  "missing-source",
  "company-section-leading-comma"
]);

function computeLintFindings(state, options) {
  const findings = [];
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const sources = Array.isArray(state.sources) ? state.sources : [];
  const lintRules = filterLintRules(options.rules || createDefaultLintRules(), {
    ruleIds: options.ruleIds,
    categories: options.categories
  });
  const lintRuleContext = {
    ...options,
    hasUsableSourceBody,
    isSourceDumpCompanyIntro,
    stripCitations,
    detectCompanyFieldGaps
  };

  for (const entryBatch of chunkItems(entries, options.scanBatchSize)) {
    const sourceById = buildSourceMapForEntries(entryBatch, sources);
    for (const entry of entryBatch) {
      const entrySources = (entry.sourceIds || []).map((sourceId) => sourceById.get(sourceId)).filter(Boolean);
      const sourceIndependentFindings = runLintRules(
        lintRules.filter((rule) => SOURCE_INDEPENDENT_RULE_IDS.has(rule.id)),
        { entry, entrySources, state, context: lintRuleContext }
      );
      findings.push(...sourceIndependentFindings.map((finding) => buildFinding(finding, options)));
      if (!entrySources.length) continue;
      const ruleFindings = runLintRules(
        lintRules.filter((rule) => !SOURCE_INDEPENDENT_RULE_IDS.has(rule.id)),
        { entry, entrySources, state, context: lintRuleContext }
      );
      findings.push(...ruleFindings.map((finding) => buildFinding(finding, options)));
      findings.push(...computeCitationFindings(entry, entrySources, options));
      if (entry.type === "公司") findings.push(...computeCompanyStructureFindings(entry, options));
    }
  }

  findings.push(...computeRelationFindings(entries, options));
  for (const sourceBatch of chunkItems(sources, options.scanBatchSize)) {
    for (const source of sourceBatch) {
      if (isStalePendingSource(source, options.now())) {
        findings.push(buildFinding({
          category: "stale_pending_source",
          severity: "info",
          targetType: "source",
          targetId: source.id,
          title: source.title,
          message: "来源长期未被任何条目引用，已不适合作为后续入库候选反复消费。",
          candidates: [{ id: "expire_pending_source", kind: "expire_pending_source", label: "标记为过期来源", autoApply: true }]
        }, options));
      }
      if (source.ignoredForIngest && !(source.usedBy || []).length) continue;
      const dirty = dirtySourceScore(source);
      if (dirty.score >= 2) {
        findings.push(buildFinding({
          category: "dirty_source_text",
          severity: dirty.score >= 4 ? "error" : "warn",
          targetType: "source",
          targetId: source.id,
          title: source.title,
          message: `来源正文疑似包含网页导航、URL 编码或站点噪声：${dirty.reasons.join("、")}。`,
          detail: { reasons: dirty.reasons },
          candidates: [{ id: "clean_source_text", kind: "clean_source_text", label: "清洗来源正文并更新缓存" }]
        }, options));
      }
    }
  }
  return findings;
}

function computeCompanyStructureFindings(entry, options) {
  const findings = [];
  const missingFields = detectCompanyFieldGaps(entry);
  if (missingFields.length) {
    findings.push(buildFinding({
      category: "company_field_gap",
      severity: missingFields.length >= 3 ? "warn" : "info",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: `公司条目缺少结构化字段：${missingFields.join("、")}。`,
      detail: { missingFields },
      candidates: [{ id: "research_refine_company_fields", kind: "web_research", label: "补检索并补齐公司字段" }]
    }, options));
  }
  if (hasStaleClaim(entry, options.now())) {
    findings.push(buildFinding({
      category: "stale_claim",
      severity: "warn",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "条目包含当前性或最新性表述，但更新时间较久，建议补检索确认。",
      candidates: [{ id: "research_refresh_stale_claim", kind: "web_research", label: "补检索并刷新过时表述" }]
    }, options));
  }
  return findings;
}

function buildSourceMapForEntries(entries = [], sources = []) {
  const linkedSourceIds = new Set();
  for (const entry of entries || []) {
    for (const sourceId of entry?.sourceIds || []) {
      const id = String(sourceId || "").trim();
      if (id) linkedSourceIds.add(id);
    }
  }
  if (!linkedSourceIds.size) return new Map();
  const sourceById = new Map();
  for (const source of sources || []) {
    if (linkedSourceIds.has(source?.id)) sourceById.set(source.id, source);
  }
  return sourceById;
}

function computeCitationFindings(entry, entrySources, options) {
  const findings = [];
  const bodyText = [
    entry.summary || "",
    entry.companyIntro || "",
    ...Object.values(entry.sections || {})
  ].join("\n");
  if (stripCitations(bodyText).length < 40) return findings;
  const citations = entry.citations && typeof entry.citations === "object" ? entry.citations : {};
  if (!Object.keys(citations).length) {
    findings.push(buildFinding({
      category: "citation_missing",
      severity: "warn",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "条目正文有事实内容，但没有保存可逐字验证的引用 quote。",
      candidates: [{ id: "rebuild_citations", kind: "rebuild_citations", label: "重新生成可验证引用" }]
    }, options));
    return findings;
  }
  if (!options.citationEvidenceService?.verifyEntryCitations) return findings;
  const failed = options.citationEvidenceService.verifyEntryCitations(entry, entrySources).filter((item) => !item.ok);
  if (failed.length) {
    findings.push(buildFinding({
      category: "citation_unverified",
      severity: "error",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: `有 ${failed.length} 条引用 quote 无法在来源正文中逐字命中。`,
      detail: { failed: failed.map((item) => ({ id: item.id, sourceId: item.sourceId, target: item.target })) },
      candidates: [{ id: "rebuild_citations", kind: "rebuild_citations", label: "重新生成可验证引用" }]
    }, options));
  }
  return findings;
}

async function computeAiReviewFindings(state = {}, options = {}) {
  try {
    return (await buildAiReviewFindingInputs(state, options)).map((finding) => buildFinding(finding, options));
  } catch (error) {
    if (options.executionContext?.modelCallBudget || options.executionContext?.signal?.aborted) throw error;
    await options.auditRecord?.("wiki.lint.ai_review.skip", { actor: "wiki.lint", reason: error?.message || String(error) });
    return [];
  }
}

function runLintRules(rules, payload) {
  return rules.flatMap((rule) => {
    const result = rule.check(payload);
    return Array.isArray(result) ? result : [];
  });
}

function computeRelationFindings(entries, options) {
  const relationSnapshot = options.relationSnapshot;
  if (!relationSnapshot?.available) return [];
  const findings = [];
  for (const entry of entries.filter((item) => item.status === "已发布")) {
    const snapshot = relationSnapshot.byEntryId?.[entry.id];
    if (!snapshot) continue;
    const entity = ["公司", "人物"].includes(entry.type);
    if (entity && snapshot.factCount === 0) {
      findings.push(buildFinding({
        category: "isolated_entity",
        severity: "info",
        targetType: "entry",
        targetId: entry.id,
        title: entry.title,
        message: "实体没有有效的正式事实关系。",
        detail: { relationRevision: relationSnapshot.revision },
        candidates: [{
          id: "rebuild_authoritative_relations",
          kind: "rebuild_authoritative_relations",
          label: "重新投影实体关系"
        }]
      }, options));
    }
    if (!entity && snapshot.activeRelationCount === 0) {
      findings.push(buildFinding({
        category: "orphan_content",
        severity: "info",
        targetType: "entry",
        targetId: entry.id,
        title: entry.title,
        message: "内容没有有效的事实关系或编辑性内容连接。",
        detail: { relationRevision: relationSnapshot.revision },
        candidates: [{
          id: "add_content_connection",
          kind: "add_content_connection",
          label: "运行内部内容连接规划"
        }]
      }, options));
    }
    if (snapshot.strongCandidates.length) {
      findings.push(buildFinding({
        category: "missing_xref",
        severity: "info",
        targetType: "entry",
        targetId: entry.id,
        title: entry.title,
        message: `存在 ${snapshot.strongCandidates.length} 条已审计候选，但尚未形成正式连接。`,
        detail: { candidates: snapshot.strongCandidates, relationRevision: relationSnapshot.revision },
        candidates: [{
          id: "add_content_connection",
          kind: "add_content_connection",
          label: "复核并补建内容连接"
        }]
      }, options));
    }
    if (snapshot.broken.length) {
      findings.push(relationLifecycleFinding(entry, snapshot, relationSnapshot, "broken", options));
    }
    if (snapshot.stale.length) {
      findings.push(relationLifecycleFinding(entry, snapshot, relationSnapshot, "stale", options));
    }
  }
  return findings;
}

function relationLifecycleFinding(entry, snapshot, relationSnapshot, kind, options) {
  const broken = kind === "broken";
  const records = broken ? snapshot.broken : snapshot.stale;
  return buildFinding({
    category: broken ? "broken_connection" : "stale_connection",
    severity: broken ? "warn" : "info",
    targetType: "entry",
    targetId: entry.id,
    title: entry.title,
    message: broken
      ? `有 ${records.length} 条关系指向失效节点。`
      : `有 ${records.length} 条内容连接所依据的页面版本已变化。`,
    detail: { relations: records, relationRevision: relationSnapshot.revision },
    candidates: [{
      id: broken ? "repair_content_relations" : "add_content_connection",
      kind: broken ? "repair_content_relations" : "add_content_connection",
      label: broken ? "撤回失效边并重新投影" : "按当前版本重新规划连接"
    }]
  }, options);
}

function markConsumedSources(state, nowValue) {
  const usedSourceIds = new Set((state.entries || []).flatMap((entry) => entry.sourceIds || []));
  const changedSourceIds = [];
  for (const source of state.sources || []) {
    if (!usedSourceIds.has(source.id) || source.consumedAt) continue;
    source.consumedAt = nowValue();
    source.consumedBy = Array.from(new Set([...(source.consumedBy || []), ...(source.usedBy || [])]));
    changedSourceIds.push(source.id);
  }
  return changedSourceIds;
}

function isStalePendingSource(source, nowValue) {
  if (!source || source.ignoredForIngest || (source.usedBy || []).length) return false;
  const createdAt = Date.parse(source.createdAt || source.syncedAt || "");
  const nowMs = Date.parse(nowValue || new Date().toISOString());
  if (!Number.isFinite(createdAt) || !Number.isFinite(nowMs)) return false;
  return nowMs - createdAt > 14 * 24 * 60 * 60 * 1000;
}

module.exports = {
  computeLintFindings,
  computeAiReviewFindings,
  buildSourceMapForEntries,
  computeCitationFindings,
  computeRelationFindings,
  markConsumedSources
};
