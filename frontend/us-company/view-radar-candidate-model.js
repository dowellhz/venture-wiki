(function initWikiUsCompanyViewRadarCandidateModel(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const { candidateMainStatusText, formatEvidenceValue, ingestStatusText } = shared;
function buildRadarCandidateMetrics(candidates = [], latestRun = null) {
  return {
    active: candidates.filter(isActiveRadarCandidate).length,
    latest: candidates.filter((item) => isLatestRunCandidate(item, latestRun)).length,
    discovered: candidates.filter(isDiscoveredRadarCandidate).length,
    enriched: candidates.filter(isEnrichedPendingRadarCandidate).length,
    ready: candidates.filter(isReadyRadarCandidate).length,
    ingesting: candidates.filter((item) => ["queued", "running"].includes(String(item.ingestStatus || ""))).length,
    published: candidates.filter(isPublishedRadarCandidate).length,
    linked: candidates.filter(isLinkedOnlyCandidate).length,
    archived: candidates.filter(isArchivedRadarCandidate).length,
    failed: candidates.filter(isFailedRadarCandidate).length
  };
}

function isPublishedRadarCandidate(item = {}) {
  if (item.status === "entity_review_required" || item.entityReviewStatus === "required") return false;
  return item.status === "published_new" || Boolean(item.publishedEntryId || item.publishedUsCompanyId);
}

function isLinkedOnlyCandidate(item = {}) {
  if (item.status === "entity_review_required" || item.entityReviewStatus === "required") return false;
  return item.status === "linked_existing" || (Boolean(item.linkedEntryId) && !isPublishedRadarCandidate(item));
}

function isArchivedRadarCandidate(item = {}) {
  return /^archived/.test(String(item.status || ""));
}

function isReadyRadarCandidate(item = {}) {
  if (item.workflowProjection) return item.workflowProjection.mainState === "ready";
  return item.status === "auto_publish_ready" && !isFailedRadarCandidate(item)
    && !["queued", "running", "cancelled"].includes(String(item.ingestStatus || ""))
    && !item.ingestRetryExhaustedAt;
}

function isFailedRadarCandidate(item = {}) {
  if (item.workflowProjection) return ["retry_wait", "budget_exhausted"].includes(item.workflowProjection.mainState);
  return item.status === "failed" || item.enrichmentStatus === "failed" || item.ingestStatus === "failed";
}

function isDiscoveredRadarCandidate(item = {}) {
  return ["discovered", "discovered_weak", "enrichment_pending", "evidence_pending", "low_confidence"].includes(String(item.status || "discovered"));
}

function isEnrichedPendingRadarCandidate(item = {}) {
  return item.enrichmentStatus === "succeeded"
    && !isPublishedRadarCandidate(item)
    && !isLinkedOnlyCandidate(item)
    && !isArchivedRadarCandidate(item);
}

function isActiveRadarCandidate(item = {}) {
  return !isPublishedRadarCandidate(item) && !isLinkedOnlyCandidate(item) && !isArchivedRadarCandidate(item);
}

function filterRadarCandidates(candidates = [], filter = "active", latestRun = null) {
  const normalized = String(filter || "active");
  if (normalized === "active") return candidates.filter(isActiveRadarCandidate);
  if (normalized === "latest") return candidates.filter((item) => isLatestRunCandidate(item, latestRun));
  if (normalized === "discovered") return candidates.filter(isDiscoveredRadarCandidate);
  if (normalized === "enriched") return candidates.filter(isEnrichedPendingRadarCandidate);
  if (normalized === "ready") return candidates.filter(isReadyRadarCandidate);
  if (normalized === "ingesting") return candidates.filter((item) => ["queued", "running"].includes(String(item.ingestStatus || "")));
  if (normalized === "published") return candidates.filter(isPublishedRadarCandidate);
  if (normalized === "linked") return candidates.filter(isLinkedOnlyCandidate);
  if (normalized === "archived") return candidates.filter(isArchivedRadarCandidate);
  if (normalized === "failed") return candidates.filter(isFailedRadarCandidate);
  return candidates;
}

function filterBySearch(candidates = [], query = "") {
  const tokens = String(query || "").toLowerCase().split(/\s+/).map((item) => item.trim()).filter(Boolean);
  if (!tokens.length) return candidates;
  return candidates.filter((item) => {
    const haystack = buildCandidateSearchText(item).toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

function buildCandidateSearchText(item = {}) {
  return [
    item.nameEn,
    item.companyName,
    item.website,
    item.oneLinerZh,
    item.oneLinerEn,
    item.descriptionZh,
    item.fundingRound,
    item.fundingAmount,
    item.investors,
    item.headquartersText,
    item.sourceTitle,
    item.sourceUrl,
    item.discoverySourceLabel,
    item.linkedEntryTitle,
    item.publishedEntryTitle
  ].filter(Boolean).join(" ");
}

function isLatestRunCandidate(item = {}, latestRun = null) {
  const runId = String(latestRun?.id || "");
  if (!runId) return false;
  return String(item.lastSeenRunId || "") === runId;
}

function candidateStatusText(item = {}) {
  const parts = [candidateMainStatusText(item.status)];
  if (item.enrichmentStatus === "succeeded") parts.push("已整理");
  if (item.ingestStatus) parts.push(ingestStatusText(item));
  if (item.publishedEntryId) parts.push(`条目 ${item.publishedEntryTitle || item.publishedEntryId}`);
  else if (item.publishedUsCompanyId) parts.push(`US公司 ${item.publishedEntryTitle || item.publishedUsCompanyId}`);
  if (item.enrichmentStatus === "failed") parts.push(`处理失败：${item.enrichmentError || "未知"}`);
  if (item.ingestStatus === "failed" && item.ingestError) parts.push(`入库失败：${item.ingestError}`);
  return parts.join(" · ");
}

function matchStatusText(item = {}) {
  if (item.matchStatus === "linked_existing" || item.status === "linked_existing") {
    return `已链接：${item.linkedEntryTitle || item.linkedEntryId || ""}`.trim();
  }
  if (item.matchStatus === "linked_existing_candidate") {
    return `匹配已有：${item.linkedEntryTitle || item.linkedEntryId || ""} ${item.matchConfidence ? `(${item.matchConfidence})` : ""}`.trim();
  }
  if (item.matchStatus === "possible_duplicate") {
    const best = Array.isArray(item.matchCandidates) ? item.matchCandidates[0] : null;
    return `疑似重复：${best?.entryTitle || "待核验"} ${item.matchConfidence ? `(${item.matchConfidence})` : ""}`.trim();
  }
  if (item.matchStatus === "no_match") return "未匹配已有公司";
  return "";
}

function buildCandidateMainStatusBadge(item = {}) {
  if (item.workflowProjection) return { label: item.workflowProjection.label, tone: item.workflowProjection.tone,
    title: item.workflowProjection.blockingReason || item.workflowProjection.message };
  const status = String(item.status || "discovered");
  if (status === "entity_review_required" || item.entityReviewStatus === "required") {
    return { label: "实体待核验", tone: "danger", title: item.entityReviewReason || "候选实体关联存在冲突" };
  }
  if (item.publishedEntryId || item.publishedUsCompanyId || status === "published_new") {
    return { label: "已生成", tone: "success", title: item.publishedEntryTitle || item.publishedEntryId || item.publishedUsCompanyId || "已生成公司条目" };
  }
  if (item.linkedEntryId || status === "linked_existing") {
    return { label: "已链接", tone: "success", title: item.linkedEntryTitle || item.linkedEntryId || "已链接已有公司" };
  }
  const holdStatus = buildCandidateHoldStatus(item);
  if (holdStatus) return holdStatus;
  const labels = {
    discovered: ["已发现", "idle"],
    discovered_weak: ["待核验", "warning"],
    enrichment_pending: ["待整理", "running"],
    evidence_pending: ["等待新证据", "warning"],
    entity_review_required: ["实体待核验", "danger"],
    low_confidence: ["低置信", "warning"],
    enriched: ["已整理", "success"],
    auto_publish_ready: ["可生成", "success"],
    linked_existing_candidate: ["待确认链接", "warning"],
    archived_low_confidence: ["已忽略", "idle"],
    archived_china_company: ["中国公司归档", "warning"],
    archived_deleted: ["已删除", "idle"],
    failed: ["失败", "danger"]
  };
  const [label, tone] = labels[status] || [candidateMainStatusText(status), "idle"];
  return { label, tone, title: candidateMainStatusText(status) };
}

function buildEnrichmentStatusBadge(item = {}) {
  const status = String(item.enrichmentStatus || "");
  if (!status || status === "pending") return null;
  if (status === "succeeded") return item.status === "enriched" ? null : { label: "已整理", tone: "success" };
  if (status === "running") return { label: "整理中", tone: "running" };
  if (status === "failed") return { label: "整理失败", tone: "danger", title: item.enrichmentError || "整理失败" };
  return { label: status, tone: "idle" };
}

function buildIngestStatusBadge(item = {}) {
  const status = String(item.ingestStatus || "");
  if (!status) return null;
  const map = {
    queued: ["排队", "running"],
    running: ["入库中", "running"],
    completed: ["入库完成", "success"],
    failed: ["入库失败", "danger"],
    cancelled: ["已取消", "idle"],
    missing: ["任务缺失", "warning"]
  };
  const [label, tone] = map[status] || [ingestStatusText(item), "idle"];
  return { label, tone, title: item.ingestError || ingestStatusText(item) };
}

function buildMatchStatusBadge(item = {}) {
  if (!item.matchStatus) return null;
  if (item.matchStatus === "linked_existing" || item.status === "linked_existing") return null;
  if (item.matchStatus === "linked_existing_candidate") return { label: "待确认链接", tone: "warning", title: matchStatusText(item) };
  if (item.matchStatus === "possible_duplicate") return { label: "疑似重复", tone: "warning", title: matchStatusText(item) };
  if (item.matchStatus === "no_match") return { label: "未匹配", tone: "idle" };
  return { label: item.matchStatus, tone: "idle" };
}

function buildDecisionStatusBadge(item = {}) {
  const decision = item.automationDecision || item.decision;
  if (!decision || item.status === "auto_publish_ready" || item.status === "published_new") return null;
  if (decision.action === "auto_publish_ready") return { label: "候选达标", tone: "success" };
  if (decision.action === "hold") return null;
  return null;
}

function buildCandidateHoldStatus(item = {}) {
  const decision = item.automationDecision || item.decision;
  if (decision?.action !== "hold") return null;
  const missing = Array.isArray(decision.missing) ? decision.missing.map((value) => String(value || "").trim()).filter(Boolean) : [];
  const title = decisionText(decision) || "自动入库门禁未通过";
  const categories = new Set(missing.map(classifyHoldReason).filter(Boolean));
  if (categories.size > 1) return { label: "待补多项资料", tone: "warning", title };
  const category = categories.values().next().value;
  const labels = {
    positioning: "待补公司定位",
    funding: "待补融资信息",
    source: "待补来源",
    identity: "待核验主体",
    name: "待补公司名",
    confidence: "置信度不足"
  };
  return { label: labels[category] || "待人工核验", tone: "warning", title };
}

function classifyHoldReason(reason = "") {
  const text = String(reason || "");
  if (/公司定位|业务定位|产品定位|业务\/产品/.test(text)) return "positioning";
  if (/融资字段|融资轮次|融资金额|投资方|融资/.test(text)) return "funding";
  if (/独立来源|强来源|来源/.test(text)) return "source";
  if (/实体|目标公司|身份|匹配/.test(text)) return "identity";
  if (/英文公司名|公司名称|公司名/.test(text)) return "name";
  if (/置信度/.test(text)) return "confidence";
  return "review";
}

function candidateNextStepText(item = {}) {
  if (item.workflowProjection) return [item.workflowProjection.message, item.workflowProjection.blockingReason,
    item.workflowProjection.nextRetryAt ? `下次重试：${item.workflowProjection.nextRetryAt}` : ""].filter(Boolean).join(" · ");
  if (item.publishedEntryId || item.publishedUsCompanyId || item.status === "published_new") return "入库已完成";
  if (item.linkedEntryId || item.status === "linked_existing") return "已链接已有公司";
  if (item.ingestStatus === "queued") return "等待入库任务执行";
  if (item.ingestStatus === "running") return "正在生成公司条目";
  if (item.ingestStatus === "failed") return item.ingestError || "入库失败，等待重试或忽略";
  if (item.enrichmentStatus === "failed") return item.enrichmentError || "整理失败，等待重试或忽略";
  if (item.status === "auto_publish_ready") return "自动发布门禁已达标";
  if (item.status === "evidence_pending") {
    const retryAt = item.evidenceNextRetryAt ? `，下次重试 ${item.evidenceNextRetryAt}` : "";
    return `${item.evidencePendingReason || "当前来源不足，已保留候选等待自动补充"}${retryAt}`;
  }
  const decision = item.automationDecision || item.decision;
  if (decision?.action === "hold") return decisionText(decision) || "等待更多独立来源";
  if (item.status === "low_confidence") return "可信度不足，等待补充来源";
  if (item.status === "enrichment_pending" || item.status === "discovered" || item.status === "discovered_weak") return "等待抓取和 AI 整理";
  if (["archived_low_confidence", "archived_china_company", "archived_deleted"].includes(item.status)) return item.archiveReason || "已忽略";
  return candidateStatusText(item) || "等待处理";
}

function buildCandidateIngestPreviewText(candidate = {}) {
  const evidence = Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : [];
  return [
    `公司名称：${candidate.nameEn || candidate.companyName || ""}`,
    candidate.website ? `官网：${candidate.website}` : "",
    candidate.oneLinerEn ? `英文一句话：${candidate.oneLinerEn}` : "",
    candidate.oneLinerZh ? `中文一句话：${candidate.oneLinerZh}` : "",
    candidate.descriptionZh ? `中文描述：${candidate.descriptionZh}` : "",
    candidate.headquartersText ? `总部/办公地：${candidate.headquartersText}` : "",
    Array.isArray(candidate.founders) && candidate.founders.length ? `创始人：${candidate.founders.join("、")}` : "",
    `融资轮次：${candidate.fundingRound || "未披露"}`,
    `融资金额：${candidate.fundingAmount || "未披露"}`,
    `融资日期：${candidate.fundingDate || candidate.sourcePublishedAt || "未披露"}`,
    `投资方：${candidate.investors || "未披露"}`,
    candidate.sourceTitle ? `发现来源标题：${candidate.sourceTitle}` : "",
    candidate.sourceUrl ? `发现来源链接：${candidate.sourceUrl}` : "",
    evidence.length ? "字段证据：" : "",
    ...evidence.slice(0, 6).map((item, index) => `[E${index + 1}] ${item.field}: ${formatEvidenceValue(item.value)}\n来源：${item.sourceUrl || item.sourceTitle || "未披露"}\n强度：${item.sourceStrength || "未标注"}`)
  ].filter(Boolean).join("\n");
}

function decisionText(decision = {}) {
  if (decision.action === "auto_publish_ready") return "自动发布候选已达标";
  if (Array.isArray(decision.missing) && decision.missing.length) return `待补：${decision.missing.slice(0, 3).join("、")}`;
  return decision.action || "";
}

  const api = { buildCandidateHoldStatus, buildCandidateIngestPreviewText, buildCandidateMainStatusBadge, buildDecisionStatusBadge, buildEnrichmentStatusBadge, buildIngestStatusBadge, buildMatchStatusBadge, buildRadarCandidateMetrics, candidateNextStepText, candidateStatusText, classifyHoldReason, decisionText, filterBySearch, filterRadarCandidates, isActiveRadarCandidate, isArchivedRadarCandidate, isDiscoveredRadarCandidate, isEnrichedPendingRadarCandidate, isFailedRadarCandidate, isLatestRunCandidate, isLinkedOnlyCandidate, isPublishedRadarCandidate, matchStatusText, buildCandidateSearchText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarCandidateModel = api;
})(typeof window !== "undefined" ? window : globalThis);
