const {
  evaluateEntryRegression
} = require("./entry-regression-signal-service.js");

function buildEntryVersionSnapshot(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    type: entry.type || "",
    status: entry.status || "",
    summary: entry.summary || "",
    companyIntro: entry.companyIntro || "",
    companyIntroData: entry.companyIntroData || null,
    sections: entry.sections || {},
    formattedSections: entry.formattedSections || {},
    citations: entry.citations || {},
    directoryCategoryClassification: entry.directoryCategoryClassification || null,
    sourceIds: Array.isArray(entry.sourceIds) ? entry.sourceIds : [],
    companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    createdAt: entry.createdAt || "",
    ingestedAt: entry.ingestedAt || "",
    updatedAt: entry.updatedAt || ""
  };
}

function summarizeEntryVersionDiff(previous = null, next = {}) {
  if (!previous) {
    return {
      type: "initial",
      changedFields: ["initial"],
      summary: "初始版本",
      details: []
    };
  }

  const details = [];
  addScalarChange(details, previous, next, "title", "标题");
  addScalarChange(details, previous, next, "type", "类型");
  addScalarChange(details, previous, next, "status", "状态");
  addScalarChange(details, previous, next, "summary", "摘要");
  addScalarChange(details, previous, next, "companyIntro", "公司介绍");
  addCompanyIntroDataChanges(details, previous.companyIntroData, next.companyIntroData);
  addArrayChange(details, previous.sourceIds, next.sourceIds, "sourceIds", "来源");
  addArrayChange(details, previous.companyAliases, next.companyAliases, "companyAliases", "别名");
  addArrayChange(details, previous.tags, next.tags, "tags", "标签");
  addObjectKeyChanges(details, previous.sections, next.sections, "sections", "正文栏目");
  addObjectKeyChanges(details, previous.formattedSections, next.formattedSections, "formattedSections", "结构化栏目");
  addObjectKeyChanges(details, previous.citations, next.citations, "citations", "引用");
  addJsonChange(
    details,
    previous.directoryCategoryClassification,
    next.directoryCategoryClassification,
    "directoryCategoryClassification",
    "公司目录分类"
  );
  const regression = evaluateEntryRegression({ previous, next });

  return {
    type: details.length ? "update" : "unchanged",
    changedFields: details.map((item) => item.field),
    summary: details.length ? details.map((item) => item.label).join("、") : "无内容变化",
    details,
    regressionSignals: regression.signals,
    regressionBlocking: regression.blocking,
    regressionMetrics: {
      previous: regression.previousMetrics,
      next: regression.nextMetrics
    }
  };
}

function buildEntryRegenerationCompareReport({
  previous = null,
  next = {},
  quality = {},
  preservedFields = [],
  generatedAt = new Date().toISOString()
} = {}) {
  const previousSnapshot = previous ? buildEntryVersionSnapshot(previous) : null;
  const nextSnapshot = buildEntryVersionSnapshot(next);
  const diff = summarizeEntryVersionDiff(previousSnapshot, nextSnapshot);
  const findings = Array.isArray(quality.findings) ? quality.findings : [];
  return {
    kind: "entry_regeneration_compare",
    title: nextSnapshot.title || previousSnapshot?.title || "",
    entryId: nextSnapshot.id || previousSnapshot?.id || "",
    generatedAt,
    diff,
    preservedFields: normalizePreservedFields(preservedFields),
    quality: {
      status: quality.status || "",
      score: Number(quality.score || 0),
      findings: findings.map((finding) => ({
        severity: finding.severity || "info",
        category: finding.category || "",
        title: finding.title || "",
        message: finding.message || ""
      })).filter((finding) => finding.category || finding.title || finding.message)
    },
    autoActions: buildCompareAutoActions({ diff, findings, preservedFields })
  };
}

function normalizePreservedFields(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      if (typeof item === "string") return { field: item, reason: "" };
      if (!item || typeof item !== "object") return null;
      return {
        field: String(item.field || item.name || "").trim(),
        reason: String(item.reason || "").trim()
      };
    })
    .filter((item) => item?.field)
    .slice(0, 50);
}

function buildCompareAutoActions({ diff = {}, findings = [], preservedFields = [] } = {}) {
  const actions = [];
  const categories = new Set((findings || []).map((finding) => finding.category).filter(Boolean));
  if (categories.has("material_evidence_weak") || categories.has("company_evidence_current_snapshot_only")) {
    actions.push({ type: "supplement_evidence", label: "自动补充关键字段证据" });
  }
  if (categories.has("company_evidence_conflict")) {
    actions.push({ type: "rerun_conflicted_fields", label: "自动重跑冲突字段" });
  }
  if (normalizePreservedFields(preservedFields).length) {
    actions.push({ type: "rerun_preserved_fields", label: "自动重跑保留旧值字段" });
  }
  if (diff.type === "unchanged") {
    actions.push({ type: "no_content_change", label: "内容无变化，无需处理" });
  }
  return actions;
}

function addScalarChange(details, previous, next, field, label) {
  const before = normalizeScalar(previous?.[field]);
  const after = normalizeScalar(next?.[field]);
  if (before === after) return;
  details.push({
    field,
    label,
    before: truncateForDiff(before),
    after: truncateForDiff(after)
  });
}

function addJsonChange(details, previous, next, field, label) {
  if (stableStringify(previous || null) === stableStringify(next || null)) return;
  details.push({ field, label, before: "已变更", after: "已变更" });
}

function addCompanyIntroDataChanges(details, previous, next) {
  if (stableStringify(previous || null) === stableStringify(next || null)) return;
  const before = flattenIntroData(previous);
  const after = flattenIntroData(next);
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).sort((left, right) => {
    return introDataSortKey(left).localeCompare(introDataSortKey(right), "zh-Hans-CN");
  });
  let changed = 0;
  for (const key of keys) {
    const beforeValue = normalizeScalar(before[key]);
    const afterValue = normalizeScalar(after[key]);
    if (beforeValue === afterValue) continue;
    changed += 1;
    if (changed > 20) break;
    details.push({
      field: `companyIntroData.${key}`,
      label: `顶部信息 / ${formatIntroDataLabel(key)}`,
      before: truncateForDiff(beforeValue),
      after: truncateForDiff(afterValue)
    });
  }
  if (changed > 20) {
    details.push({
      field: "companyIntroData",
      label: "顶部信息",
      before: "还有更多字段变更",
      after: `已展示前 20 项，共 ${changed} 项以上`
    });
  }
  if (!changed) addJsonChange(details, previous, next, "companyIntroData", "顶部信息");
}

function flattenIntroData(value, prefix = "", output = {}) {
  if (value == null) return output;
  if (Array.isArray(value)) {
    const compact = value.map((item) => valueToComparableText(item)).filter(Boolean).join("；");
    if (prefix && compact) output[prefix] = compact;
    return output;
  }
  if (typeof value !== "object") {
    if (prefix) output[prefix] = valueToComparableText(value);
    return output;
  }
  for (const [key, raw] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (raw == null || raw === "") continue;
    if (isComparableLeaf(raw)) {
      const text = valueToComparableText(raw);
      if (text) output[path] = text;
      continue;
    }
    flattenIntroData(raw, path, output);
  }
  return output;
}

function isComparableLeaf(value) {
  if (value == null) return true;
  if (Array.isArray(value)) return true;
  if (typeof value !== "object") return true;
  const keys = Object.keys(value);
  if (!keys.length) return true;
  return keys.every((key) => ["value", "text", "content", "name", "url", "title"].includes(key));
}

function valueToComparableText(value) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim();
  if (Array.isArray(value)) return value.map(valueToComparableText).filter(Boolean).join("、");
  if (typeof value === "object") {
    for (const key of ["value", "text", "content", "name", "url", "title"]) {
      const text = valueToComparableText(value[key]);
      if (text) return text;
    }
  }
  return "";
}

function formatIntroDataLabel(path) {
  const parts = String(path || "").split(".").filter(Boolean);
  const normalized = parts.map((part) => INTRO_DATA_LABELS[part] || part);
  return normalized.join(" / ");
}

function introDataSortKey(path) {
  const value = String(path || "");
  const order = [
    "oneLine",
    "basicInfo",
    "basicInfo.公司名称",
    "basicInfo.成立时间",
    "basicInfo.所属行业",
    "basicInfo.公司阶段",
    "basicInfo.官网 / 产品链接",
    "basicInfo.CEO",
    "basicInfo.总部地址",
    "foundingTeam",
    "positioning",
    "products",
    "technology",
    "market",
    "financing",
    "progress"
  ];
  const index = order.findIndex((prefix) => value === prefix || value.startsWith(`${prefix}.`));
  return `${String(index === -1 ? 999 : index).padStart(3, "0")}:${value}`;
}

const INTRO_DATA_LABELS = {
  oneLine: "一句话简介",
  basicInfo: "公司基本信息",
  foundingTeam: "创始团队",
  positioning: "公司定位",
  products: "产品与服务",
  technology: "技术与能力",
  market: "市场与竞争",
  financing: "融资信息",
  progress: "经营进展",
  financial: "财务信息"
};

function addArrayChange(details, previous = [], next = [], field, label) {
  const before = Array.isArray(previous) ? previous.map(String) : [];
  const after = Array.isArray(next) ? next.map(String) : [];
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const added = after.filter((item) => !beforeSet.has(item));
  const removed = before.filter((item) => !afterSet.has(item));
  if (!added.length && !removed.length) return;
  details.push({
    field,
    label,
    added: added.slice(0, 10),
    removed: removed.slice(0, 10),
    beforeCount: before.length,
    afterCount: after.length
  });
}

function addObjectKeyChanges(details, previous = {}, next = {}, field, label) {
  const before = previous && typeof previous === "object" ? previous : {};
  const after = next && typeof next === "object" ? next : {};
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).sort();
  const added = [];
  const removed = [];
  const changed = [];
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(before, key)) {
      added.push(key);
    } else if (!Object.prototype.hasOwnProperty.call(after, key)) {
      removed.push(key);
    } else if (stableStringify(before[key]) !== stableStringify(after[key])) {
      changed.push(key);
    }
  }
  if (!added.length && !removed.length && !changed.length) return;
  details.push({
    field,
    label,
    added: added.slice(0, 10),
    removed: removed.slice(0, 10),
    changed: changed.slice(0, 10),
    beforeCount: Object.keys(before).length,
    afterCount: Object.keys(after).length
  });
}

function normalizeScalar(value) {
  if (value == null) return "";
  return String(value).trim();
}

function truncateForDiff(value, max = 160) {
  const text = normalizeScalar(value).replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function stableStringify(value) {
  return JSON.stringify(sortJson(value));
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((result, key) => {
    result[key] = sortJson(value[key]);
    return result;
  }, {});
}

module.exports = {
  buildEntryVersionSnapshot,
  summarizeEntryVersionDiff,
  buildEntryRegenerationCompareReport
};
