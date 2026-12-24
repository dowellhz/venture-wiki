(function initWikiEntryRelationViewModel(global) {
  function create() {
    function buildGroups(payload = {}, options = {}) {
      const feedbackByRelation = new Map((payload.feedback || []).map((item) => [String(item.relationId || ""), item]));
      const normalizeOptions = { ...options, feedbackByRelation };
      const serverGroups = payload.groups && typeof payload.groups === "object"
        ? payload.groups
        : null;
      if (serverGroups) {
        return [
          groupFromServer("entity_fact", "主体关系"),
          groupFromServer("related_content", "相关内容"),
          groupFromServer("incoming_content", "被哪些内容覆盖")
        ].filter((item) => item.items.length);
      }
      const directed = legacyDirectedRelations(payload);
      return [
        group("entity_fact", "主体关系"),
        group("related_content", "相关内容"),
        group("incoming_content", "被哪些内容覆盖"),
        group("outgoing", "直接关系"),
        group("incoming", "被哪些内容关联")
      ].filter((item) => item.items.length);

      function groupFromServer(key, title) {
        const source = serverGroups[key] || {};
        return {
          key,
          title,
          total: Number(source.total || 0),
          page: source.page || null,
          items: normalizeItems(source.items || [], normalizeOptions)
        };
      }

      function group(key, title) {
        return {
          key,
          title,
          items: normalizeItems(
            directed.filter((item) => item.resolvedQueryGroup === key),
            normalizeOptions
          )
        };
      }
    }

    function normalizeItems(items = [], options = {}) {
      const normalized = (Array.isArray(items) ? items : []).map((item) => ({
        id: item.id || "",
        label: item.label || item.predicate || "关联",
        labels: [item.label || item.predicate || "关联"],
        predicate: item.predicate || "",
        predicates: [item.predicate || ""].filter(Boolean),
        trustTier: item.trustTier || "",
        acceptanceMode: item.acceptanceMode || "",
        confidence: item.confidence,
        supportCount: Number(item.supportCount || 0),
        conflictCount: Number(item.conflictCount || 0),
        reviewStatus: item.reviewStatus || "",
        relationClass: item.relationClass || "",
        queryGroup: item.queryGroup || item.resolvedQueryGroup || "",
        visibilityPolicy: item.visibilityPolicy || "",
        displayEligible: item.displayEligible === true,
        displayReason: item.displayReason || "",
        sourceSubtype: item.sourceSubtype || "",
        reason: String(item.data?.reason || "").trim(),
        feedback: options.feedbackByRelation?.get(String(item.id || "")) || null,
        sourceCoverage: item.sourceCoverage || {},
        role: String(item.data?.role || "").trim(),
        evidenceCount: Number.isFinite(Number(item.evidenceCount))
          ? Number(item.evidenceCount)
          : (Array.isArray(item.evidence) ? item.evidence.length : 0),
        evidence: (Array.isArray(item.evidence) ? item.evidence : []).map((evidence) => ({
          id: evidence.id || "",
          section: evidence.section || "",
          quote: evidence.quote || "",
          url: evidence.url || "",
          sourceId: evidence.sourceId || "",
          evidenceType: evidence.evidenceType || ""
        })),
        target: {
          label: item.target?.label || "",
          type: item.target?.type || "",
          refType: item.target?.refType || "",
          refId: item.target?.refId || ""
        }
      })).filter((item) => item.target.label)
        .filter(hasNavigableTarget)
        .filter((item) => !options.excludeCompanyTargets || item.target.type !== "company");
      return mergeItemsByTarget(normalized.filter(hasDisplayableEvidence));
    }

    function buildRecommendationGroup(payload = {}) {
      const items = (Array.isArray(payload.items) ? payload.items : []).map((item) => ({
        id: `${payload.generationId || "recommendation"}:${item.candidateRefId || ""}`,
        label: "推荐",
        reason: (item.reasons || []).map((reason) => reason.label || "").filter(Boolean).join("；"),
        recommendation: true,
        target: {
          label: item.title || "",
          type: item.type || "",
          refType: item.refType || item.candidateRefType || "",
          refId: item.candidateRefId || ""
        }
      })).filter((item) => item.target.label && item.target.refId);
      return {
        key: "recommendations",
        title: "推荐阅读",
        total: items.length,
        items
      };
    }

    return { buildGroups, buildRecommendationGroup, normalizeItems };
  }

  function legacyDirectedRelations(payload = {}) {
    return [
      ...(Array.isArray(payload.outgoing) ? payload.outgoing : []).map((item) => ({
        ...item,
        resolvedQueryGroup: item.queryGroup || "outgoing"
      })),
      ...(Array.isArray(payload.incoming) ? payload.incoming : []).map((item) => ({
        ...item,
        resolvedQueryGroup: item.queryGroup || "incoming"
      }))
    ];
  }

  function hasDisplayableEvidence(item = {}) {
    return item.displayEligible === true;
  }

  function hasNavigableTarget(item = {}) {
    const target = item.target || {};
    return ["wiki_entry", "us_company"].includes(String(target.refType || "").trim())
      && Boolean(String(target.refId || "").trim());
  }

  function mergeItemsByTarget(items = []) {
    const merged = new Map();
    for (const item of items) {
      const key = targetKey(item.target) || `relation:${item.id}`;
      const current = merged.get(key);
      if (!current) {
        merged.set(key, item);
        continue;
      }
      const labels = uniqueText([...(current.labels || [current.label]), ...(item.labels || [item.label])]);
      const predicates = uniqueText([...(current.predicates || [current.predicate]), ...(item.predicates || [item.predicate])]);
      const evidence = dedupeEvidence([...(current.evidence || []), ...(item.evidence || [])]);
      const hiddenEvidenceCount = Math.max(0, Number(current.evidenceCount || 0) - current.evidence.length)
        + Math.max(0, Number(item.evidenceCount || 0) - item.evidence.length);
      current.labels = labels;
      current.label = labels.join("、");
      current.predicates = predicates;
      current.predicate = predicates.join(",");
      current.evidence = evidence;
      current.evidenceCount = evidence.length + hiddenEvidenceCount;
      current.supportCount += Number(item.supportCount || 0);
      current.conflictCount += Number(item.conflictCount || 0);
      current.sourceCoverage = mergeCoverage(current.sourceCoverage, item.sourceCoverage);
      current.reviewStatus = current.conflictCount > 0 ? "conflicted" : current.reviewStatus || item.reviewStatus;
      current.trustTier = strongestTrustTier(current.trustTier, item.trustTier);
      if (!current.role && item.role) current.role = item.role;
    }
    return Array.from(merged.values());
  }

  function targetKey(target = {}) {
    if (target.refType && target.refId) return `${target.refType}:${target.refId}`;
    return target.type && target.label ? `${target.type}:${String(target.label).trim().toLowerCase()}` : "";
  }

  function uniqueText(values = []) {
    return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
  }

  function dedupeEvidence(evidence = []) {
    const seen = new Set();
    return evidence.filter((item) => {
      const key = item.id || [item.section, item.quote, item.url, item.sourceId].join(":");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function mergeCoverage(left = {}, right = {}) {
    return {
      assertionCount: Number(left.assertionCount || 0) + Number(right.assertionCount || 0),
      evidenceCount: Number(left.evidenceCount || 0) + Number(right.evidenceCount || 0),
      sourceCount: Math.max(Number(left.sourceCount || 0), Number(right.sourceCount || 0)),
      entryCount: Math.max(Number(left.entryCount || 0), Number(right.entryCount || 0)),
      urlCount: Math.max(Number(left.urlCount || 0), Number(right.urlCount || 0)),
      ownerCount: Math.max(Number(left.ownerCount || 0), Number(right.ownerCount || 0))
    };
  }

  function strongestTrustTier(left = "", right = "") {
    const rank = { authoritative: 4, curated: 3, extracted: 2, derived: 1 };
    return Number(rank[right] || 0) > Number(rank[left] || 0) ? right : left;
  }

  const api = { create, hasDisplayableEvidence, hasNavigableTarget, mergeItemsByTarget };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryRelationViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
