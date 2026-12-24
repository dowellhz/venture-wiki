(function initWikiReviewModel(global) {
  function buildLegacyReviewModel({ drafts, sources, ingestPending, selectedDraftId, syncCompanyIntroSection }) {
    const pendingCard = ingestPending ? [ingestPending] : [];
    const visibleDrafts = [...pendingCard, ...drafts];
    const nextSelectedDraftId = selectedDraftId || visibleDrafts[0]?.id || "";
    if (ingestPending && nextSelectedDraftId === ingestPending.id) {
      return {
        selectedDraftId: nextSelectedDraftId,
        kind: "pending",
        ingestPending,
        visibleDrafts,
        draftCount: visibleDrafts.length
      };
    }
    const draft = drafts.find((item) => item.id === nextSelectedDraftId) || null;
    if (!draft) {
      return {
        selectedDraftId: nextSelectedDraftId,
        kind: nextSelectedDraftId ? "missing" : "empty",
        draft: null,
        visibleDrafts,
        draftCount: visibleDrafts.length
      };
    }
    const draftCompanyIntro = draft.companyIntro || draft.summary || "";
    const draftSections = Object.fromEntries(
      Object.entries(syncCompanyIntroSection(draft.type, draft.sections || {}, draftCompanyIntro))
        .filter(([title]) => draft.type !== "公司" || title !== "公司简介")
    );
    return {
      selectedDraftId: nextSelectedDraftId,
      kind: "draft",
      draft,
      draftCompanyIntro,
      draftSections,
      draftPages: draftPublicPages(draft, sources),
      visibleDrafts,
      draftCount: visibleDrafts.length
    };
  }

  function draftPublicPages(draft, sources) {
    const seen = new Set();
    return (draft.sourceIds || [])
      .map((sourceId) => sources.find((source) => source.id === sourceId))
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

  const api = { buildLegacyReviewModel, draftPublicPages };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
