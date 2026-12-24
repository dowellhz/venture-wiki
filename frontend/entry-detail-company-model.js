(function () {
  const evidenceSourceMatcherApi = resolveModule("./entry-evidence-source-matcher.js", "WikiEntryEvidenceSourceMatcher");

  function create(deps = {}) {
    const {
      getEntrySourceRows = () => [],
      getSources = () => []
    } = deps;

    function sources() {
      const value = typeof getSources === "function" ? getSources() : [];
      return Array.isArray(value) ? value : [];
    }

    function sourceRowsFor(entry) {
      const value = typeof getEntrySourceRows === "function" ? getEntrySourceRows(entry) : [];
      return Array.isArray(value) ? value : [];
    }

    function getCompanyEvidenceOverview(entry) {
      if (entry?.type !== "公司") return { fields: [], gaps: [], metrics: { sourceCount: 0, pendingCount: 0, weakCount: 0 } };
      const sourceRows = sourceRowsFor(entry).filter((row) => row?.ref || row?.source);
      const hasSavedEvidence = Array.isArray(entry.fieldEvidence) && entry.fieldEvidence.length;
      const fields = hasSavedEvidence
        ? buildSavedCompanyEvidenceFields(entry.fieldEvidence, sourceRows)
        : buildCompanyEvidenceFields(entry, sourceRows);
      const gaps = fields
        .filter((field) => field.status !== "verified")
        .map((field) => ({ field: field.label, status: field.status, reason: field.reason }));
      return {
        fields,
        gaps,
        mode: hasSavedEvidence ? "saved" : "derived",
        metrics: {
          sourceCount: sourceRows.length,
          pendingCount: fields.filter((field) => field.status === "pending").length,
          weakCount: fields.filter((field) => field.status === "weak").length,
          conflictCount: fields.filter((field) => field.status === "conflict").length
        }
      };
    }

    function buildSavedCompanyEvidenceFields(fieldEvidence = [], sourceRows = []) {
      return fieldEvidence.map((item) => {
        const evidenceSources = Array.isArray(item.sources) ? item.sources : [];
        const matchedRows = evidenceSources.map((evidence) => matchSavedEvidenceSourceRow(evidence, sourceRows)).filter(Boolean);
        return {
          key: item.fieldKey || item.fieldLabel || "",
          label: item.fieldLabel || item.fieldKey || "字段",
          value: item.valuePreview || "",
          status: item.status || "weak",
          reason: Array.isArray(item.reasons) && item.reasons.length ? item.reasons.join("；") : evidenceStatusReason(item.status || "weak"),
          sourceRows: matchedRows,
          confidence: item.confidence || 0,
          conflicts: item.conflicts || []
        };
      });
    }

    function matchSavedEvidenceSourceRow(evidence = {}, sourceRows = []) {
      const row = evidenceSourceMatcherApi?.matchSavedEvidenceSourceRow?.({ evidence, sourceRows });
      if (row) return row;
      const source = sources().find((item) => item?.id && item.id === evidence.sourceId) || {
        id: evidence.sourceId || "",
        title: evidence.sourceTitle || "来源",
        path: evidence.sourcePath || ""
      };
      return {
        source,
        ref: {
          sourceTitle: evidence.sourceTitle || source.title || "来源",
          summary: evidence.quote || evidence.claim || "",
          href: evidence.url || "",
          label: evidence.claim || evidence.quote || ""
        }
      };
    }

    return { getCompanyEvidenceOverview };
  }

  function buildCompanyEvidenceFields(entry, sourceRows) {
    const sections = entry?.sections || {};
    const candidates = [
      { key: "summary", label: "摘要", value: entry.summary, keywords: ["摘要", "公司", "简介"] },
      { key: "companyIntro", label: "公司介绍", value: entry.companyIntro, keywords: ["公司介绍", "官网", "产品", "业务"] },
      ...Object.entries(sections).map(([label, value]) => ({
        key: `section:${label}`,
        label,
        value,
        keywords: evidenceKeywordsForSection(label)
      }))
    ].filter((field) => String(field.value || "").trim());
    return candidates.slice(0, 12).map((field) => {
      const matchedRows = matchEvidenceRows(field, sourceRows);
      const pending = hasPendingEvidenceText(field.value);
      const status = pending ? "pending" : (matchedRows.length >= 2 ? "verified" : (matchedRows.length === 1 ? "single" : "weak"));
      return {
        ...field,
        status,
        reason: evidenceStatusReason(status),
        sourceRows: matchedRows.slice(0, 4)
      };
    });
  }

  function matchEvidenceRows(field, sourceRows = []) {
    const keywords = Array.from(new Set([field.label, ...(field.keywords || [])]
      .map(normalizeEvidenceText)
      .filter((item) => item.length >= 2)));
    if (!keywords.length) return [];
    return sourceRows.filter((row) => {
      const text = normalizeEvidenceText([
        row?.source?.title,
        row?.source?.summary,
        row?.ref?.sourceTitle,
        row?.ref?.summary,
        row?.ref?.label,
        row?.ref?.href
      ].filter(Boolean).join(" "));
      return keywords.some((keyword) => text.includes(keyword));
    });
  }

  function evidenceKeywordsForSection(label) {
    const text = String(label || "");
    if (/融资|投资方|轮次|股东/.test(text)) return ["融资", "投资方", "轮次", "金额"];
    if (/产品|业务|技术|服务/.test(text)) return ["产品", "业务", "技术", "服务"];
    if (/团队|CEO|创始/.test(text)) return ["CEO", "创始人", "团队"];
    if (/财务|收入|营收|利润/.test(text)) return ["财务", "收入", "营收", "利润"];
    if (/竞品|竞争/.test(text)) return ["竞品", "竞争", "同行"];
    return [text];
  }

  function evidenceStatusReason(status) {
    if (status === "verified") return "多来源支撑";
    if (status === "single") return "单来源支撑";
    if (status === "pending") return "含待核验信息";
    if (status === "conflict") return "来源存在冲突";
    return "证据不足";
  }

  function hasPendingEvidenceText(value) {
    return /待核验|未公开|未披露|暂无|不详|无法确认|缺少来源|来源不足/.test(String(value || ""));
  }

  function normalizeEvidenceText(value) {
    return String(value || "").trim().toLowerCase().replace(/\s+/g, "");
  }

  function resolveModule(path, globalName) {
    if (typeof require === "function") return require(path);
    return globalThis[globalName];
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiEntryDetailCompanyModel = api;
})();
