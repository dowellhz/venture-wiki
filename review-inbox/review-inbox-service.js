"use strict";

const { Result } = require("../shared/result.js");
const {
  draftRequiresHumanReview,
  draftReviewReasons
} = require("../entry/draft-review-context.js");
const { normalizeEntryCompanyLookupName } = require("../shared/company-name-normalizer.js");
const { isDraftActionable } = require("../entry/draft-actionability-policy.js");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
function createReviewInboxService({
  readDrafts = async () => [],
  readPersonDuplicateReviews = async () => [],
  getDraftPublicationFreshnessConfig = () => ({}),
  getDraftReviewRetentionConfig = () => ({}),
  now = () => new Date().toISOString()
} = {}) {
  async function query(options = {}) {
    const sources = await Promise.all([
      readSource("draft", readDrafts),
      readSource("person_duplicate", readPersonDuplicateReviews)
    ]);
    const warnings = sources.flatMap((source) => source.warning ? [source.warning] : []);
    const reviewRetentionConfig = getDraftReviewRetentionConfig();
    const draftProjection = projectDraftItems(sources[0].items, {
      ...getDraftPublicationFreshnessConfig(),
      draftReviewRetentionDays: reviewRetentionConfig.maxAgeDays,
      now
    });
    const personProjection = projectPersonDuplicateItems(sources[1].items);
    const allItems = [
      ...draftProjection.items,
      ...personProjection.items
    ].sort(compareReviewItems);
    const kinds = normalizeKinds(options.kinds || options.kind);
    const severity = String(options.severity || "").trim().toLowerCase();
    const queryText = String(options.query || "").trim().toLowerCase();
    const filtered = allItems
      .filter((item) => !kinds.length || kinds.includes(item.kind))
      .filter((item) => !severity || item.severity === severity)
      .filter((item) => !queryText || reviewSearchText(item).includes(queryText));
    const limit = boundedInteger(options.limit, DEFAULT_LIMIT, MAX_LIMIT);
    const offset = Math.max(0, Number(options.offset) || 0);
    return Result.ok({
      summary: buildSummary(allItems, {
        autoManaged: draftProjection.autoManaged,
        discarded: draftProjection.discarded + personProjection.discarded,
        collapsed: draftProjection.collapsed
      }),
      items: filtered.slice(offset, offset + limit),
      page: {
        total: filtered.length,
        limit,
        offset,
        hasMore: offset + limit < filtered.length
      },
      warnings
    });
  }

  return { query };
}

async function readSource(kind, reader) {
  try {
    const value = await reader();
    return { kind, items: Array.isArray(value) ? value : [] };
  } catch (error) {
    return {
      kind,
      items: [],
      warning: { kind, error: error?.message || String(error || "读取失败") }
    };
  }
}

function projectDraftItems(drafts = [], actionabilityOptions = {}) {
  const candidates = [];
  let autoManaged = 0;
  let discarded = 0;
  for (const draft of Array.isArray(drafts) ? drafts : []) {
    const disposition = draftInboxDisposition(draft, actionabilityOptions);
    if (disposition === "human_review") candidates.push(draft);
    else if (disposition === "automation_owned") autoManaged += 1;
    else discarded += 1;
  }
  const selected = selectLatestDraftPerTarget(candidates);
  return {
    items: selected.map(toDraftItem).filter((item) => item.target.refId),
    autoManaged,
    discarded,
    collapsed: candidates.length - selected.length
  };
}

function toDraftItem(draft = {}) {
    const reasons = draftReviewReasons(draft);
    return {
      id: `draft:${draft.id}`,
      kind: "draft",
      title: draft.title || "未命名草稿",
      summary: reasons.join("；"),
      reasons,
      severity: String(draft.quality?.status || draft.status || "").trim().toLowerCase() === "blocked" ? "high" : "medium",
      status: draft.status || "pending",
      createdAt: draft.createdAt || draft.updatedAt || "",
      target: { refType: "wiki_draft", refId: draft.id, label: draft.title || "" },
      actions: [{ command: "open_draft", label: "前往草稿审核", targetView: "review" }]
    };
}

function isActionableDraft(draft = {}, options = {}) {
  return draftInboxDisposition(draft, options) === "human_review";
}

function draftInboxDisposition(draft = {}, actionabilityOptions = {}) {
  if (!isDraftActionable(draft, actionabilityOptions)) return "discarded";
  const status = String(draft.status || "").trim().toLowerCase();
  if (draftRequiresHumanReview(draft)) return "human_review";
  const qualityStatus = String(draft.quality?.status || "").trim().toLowerCase();
  const reviewStatus = String(draft.reviewStatus || "").trim().toLowerCase();
  if (["blocked", "review"].includes(qualityStatus) || reviewStatus || status === "blocked") {
    return "automation_owned";
  }
  return "discarded";
}

function projectPersonDuplicateItems(reviews = []) {
  const source = Array.isArray(reviews) ? reviews : [];
  const actionable = source.filter(isActionablePersonDuplicateReview);
  return {
    items: actionable.map((review) => {
    const left = review.left?.title || review.left?.name || "";
    const right = review.right?.title || review.right?.name || "";
    return {
      id: `person_duplicate:${review.id}`,
      kind: "person_duplicate",
      title: [left, right].filter(Boolean).join(" / ") || "人物重复核验",
      summary: review.reviewReason || review.decision?.reason || "需要确认是否为同一人物",
      severity: Number(review.decision?.confidence || 0) >= 0.85 ? "high" : "medium",
      status: "pending",
      createdAt: review.createdAt || review.queuedAt || "",
      target: { refType: "person_duplicate_review", refId: review.id, label: left || right },
      actions: [{ command: "open_person_duplicate", label: "核验人物", targetView: "review" }]
    };
    }),
    discarded: source.length - actionable.length
  };
}

function isActionablePersonDuplicateReview(review = {}) {
  const id = String(review.id || "").trim();
  const leftId = String(review.left?.id || "").trim();
  const rightId = String(review.right?.id || "").trim();
  return Boolean(id && leftId && rightId && leftId !== rightId);
}

function buildSummary(items = [], triage = {}) {
  const byKind = {};
  const bySeverity = {};
  for (const item of items) {
    byKind[item.kind] = (byKind[item.kind] || 0) + 1;
    bySeverity[item.severity] = (bySeverity[item.severity] || 0) + 1;
  }
  return {
    total: items.length,
    byKind,
    bySeverity,
    triage: {
      autoManaged: Number(triage.autoManaged || 0),
      discarded: Number(triage.discarded || 0),
      collapsed: Number(triage.collapsed || 0)
    }
  };
}

function selectLatestDraftPerTarget(drafts = []) {
  const selected = new Map();
  for (const draft of drafts) {
    const key = draftTargetKey(draft);
    const current = selected.get(key);
    if (!current || compareDraftRecency(draft, current) > 0) selected.set(key, draft);
  }
  return Array.from(selected.values());
}

function draftTargetKey(draft = {}) {
  const entryId = String(draft.entryId || draft.existingEntryId || draft.targetEntryId || "").trim();
  if (entryId) return `entry:${entryId}`;
  const title = normalizeEntryCompanyLookupName(draft.title || "");
  return title ? `${String(draft.type || "").trim()}:${title}` : `draft:${draft.id || ""}`;
}

function compareDraftRecency(left = {}, right = {}) {
  return String(left.updatedAt || left.createdAt || "").localeCompare(String(right.updatedAt || right.createdAt || ""));
}

function compareReviewItems(left, right) {
  const severity = (SEVERITY_ORDER[left.severity] ?? 99) - (SEVERITY_ORDER[right.severity] ?? 99);
  if (severity) return severity;
  return String(right.createdAt || "").localeCompare(String(left.createdAt || ""));
}

function reviewSearchText(item = {}) {
  return [item.title, item.summary, item.target?.label, item.target?.refId]
    .map((value) => String(value || "").toLowerCase())
    .join(" ");
}

function normalizeKinds(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(",");
  return Array.from(new Set(values.map((item) => String(item || "").trim()).filter(Boolean)));
}

function normalizeSeverity(value) {
  const severity = String(value || "").trim().toLowerCase();
  if (Object.hasOwn(SEVERITY_ORDER, severity)) return severity;
  if (severity === "error" || severity === "fatal") return "high";
  if (severity === "warning" || severity === "warn") return "medium";
  return "low";
}

function boundedInteger(value, fallback, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(parsed)));
}

module.exports = {
  createReviewInboxService,
  buildSummary,
  draftInboxDisposition,
  isActionableDraft,
  isActionablePersonDuplicateReview,
  normalizeSeverity
};
