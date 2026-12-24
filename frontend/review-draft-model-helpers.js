(function initReviewDraftModelHelpers(global) {
  function create({
    entryStates = { PUBLISHED: "已发布" },
    syncCompanyIntroSection = (_type, sections) => sections || {}
  } = {}) {
    function buildDraftApprovalPlan(options = {}) {
      const {
        draft,
        existingEntry = null,
        editedTitle = draft?.title || "",
        editedType = draft?.type || "",
        editedSummary = draft?.summary || "",
        editedCompanyIntro = draft?.companyIntro || editedSummary,
        sections = draft?.sections || {},
        approvedAt = "",
        entryId = "",
        entryCreatedAt = draft?.createdAt || approvedAt,
        currentYear = new Date().getFullYear().toString(),
        reviewer = "更新人"
      } = options;
      if (!draft) return null;
      const draftSections = draft.sections || {};
      const hasManualEdit = editedTitle !== draft.title
        || editedType !== draft.type
        || editedSummary !== draft.summary
        || editedCompanyIntro !== (draft.companyIntro || "")
        || JSON.stringify(sections) !== JSON.stringify(draftSections);
      const reason = hasManualEdit ? "人工确认并编辑 AI 更新" : "确认 AI 更新";
      const draftSourceIds = Array.isArray(draft.sourceIds) ? draft.sourceIds : [];
      const draftTags = Array.isArray(draft.tags) ? draft.tags : [];

      if (existingEntry) {
        const entry = {
          ...existingEntry,
          summary: editedSummary,
          companyIntro: editedCompanyIntro,
          sections: { ...(existingEntry.sections || {}), ...sections },
          renderMode: draft.renderMode || existingEntry.renderMode || "",
          researchTemplate: draft.researchTemplate || existingEntry.researchTemplate || "",
          researchPlan: draft.researchPlan || existingEntry.researchPlan || null,
          sourceIds: Array.from(new Set([...(existingEntry.sourceIds || []), ...draftSourceIds])),
          tags: Array.from(new Set([...(existingEntry.tags || []), ...draftTags])),
          updatedAt: approvedAt,
          versions: [
            { at: approvedAt, by: reviewer, reason: `${reason}并更新条目` },
            ...((existingEntry.versions || []))
          ]
        };
        return { action: "update", entry, reason, hasManualEdit };
      }

      const entry = {
        id: entryId,
        title: editedTitle,
        type: editedType,
        status: entryStates.PUBLISHED,
        owner: "待分配",
        createdAt: entryCreatedAt,
        ingestedAt: entryCreatedAt,
        updatedAt: approvedAt,
        watch: editedType === "公司" || editedType === "行业",
        summary: editedSummary,
        companyIntro: editedCompanyIntro,
        renderMode: draft.renderMode || "",
        researchTemplate: draft.researchTemplate || "",
        researchPlan: draft.researchPlan || null,
        tags: Array.from(new Set([editedType, ...draftTags.filter((tag) => tag !== "AI 草稿" && tag !== draft.type)])),
        sections,
        timeline: [{ date: String(currentYear), text: "由上传资料自动生成初版并发布更新" }],
        sourceIds: draftSourceIds,
        versions: [{ at: approvedAt, by: reviewer, reason: `${reason}并发布初版` }]
      };
      return { action: "create", entry, reason, hasManualEdit };
    }

    function markDraftSourcesApproved(sourceList = [], draft, entryId) {
      const sourceIds = new Set(Array.isArray(draft?.sourceIds) ? draft.sourceIds : []);
      if (!sourceIds.size || !entryId) return sourceList;
      return sourceList.map((source) => {
        if (!sourceIds.has(source?.id)) return source;
        return {
          ...source,
          usedBy: Array.from(new Set([...(source.usedBy || []), entryId])),
          verified: "人工确认通过"
        };
      });
    }

    function markDraftSourcesRejected(sourceList = [], draft) {
      const sourceIds = new Set(Array.isArray(draft?.sourceIds) ? draft.sourceIds : []);
      if (!sourceIds.size) return sourceList;
      return sourceList.map((source) => (
        sourceIds.has(source?.id)
          ? { ...source, verified: "草稿已归档" }
          : source
      ));
    }

    function markDraftPipelinePublished(pipeline = [], sourceList = [], draft) {
      const sourceIds = new Set(Array.isArray(draft?.sourceIds) ? draft.sourceIds : []);
      if (!sourceIds.size) return pipeline;
      const sourceTitles = new Set(
        sourceList
          .filter((source) => sourceIds.has(source?.id))
          .map((source) => source?.title)
          .filter(Boolean)
      );
      if (!sourceTitles.size) return pipeline;
      return pipeline.map((pipe) => {
        if (!sourceTitles.has(pipe?.title)) return pipe;
        return { ...pipe, status: "已发布", stepsDone: 6 };
      });
    }

    function draftPublicPages(draft, sourceList = []) {
      const seen = new Set();
      return (draft?.sourceIds || [])
        .map((sourceId) => sourceList.find((source) => source.id === sourceId))
        .filter(Boolean)
        .flatMap((source) => Array.isArray(source.publicPages) ? source.publicPages : [])
        .filter((page) => page?.url)
        .filter((page) => {
          if (seen.has(page.url)) return false;
          seen.add(page.url);
          return true;
        })
        .map((page) => ({
          url: page.url,
          title: page.title || page.url,
          intent: page.intent || "",
          query: page.query || "",
          rawText: String(page.rawText || "").trim(),
          searchSummary: String(page.searchSummary || "").trim(),
          hasRawText: String(page.rawText || "").trim().length >= 20
        }));
    }

    function buildDraftSections(draft = {}) {
      const draftCompanyIntro = draft.companyIntro || draft.summary || "";
      const draftSections = Object.fromEntries(
        Object.entries(syncCompanyIntroSection(draft.type, draft.sections || {}, draftCompanyIntro))
          .filter(([title]) => draft.type !== "公司" || title !== "公司简介")
      );
      return { draftCompanyIntro, draftSections };
    }

    return {
      buildDraftApprovalPlan,
      buildDraftSections,
      draftPublicPages,
      markDraftPipelinePublished,
      markDraftSourcesApproved,
      markDraftSourcesRejected
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (global) global.WikiReviewDraftModelHelpers = api;
})(typeof window !== "undefined" ? window : globalThis);
