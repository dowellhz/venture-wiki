(function () {
  const entryState = (typeof window !== "undefined" ? window.WikiEntryStateMachine : null)
    || optionalRequire("../entry/entry-state-machine.js")
    || {};
  const draftModelHelpersFactory = (typeof window !== "undefined" ? window.WikiReviewDraftModelHelpers : null)
    || optionalRequire("./review-draft-model-helpers.js");
  const ENTRY_STATES = entryState.ENTRY_STATES || { DRAFT: "草稿", PUBLISHED: "已发布", ARCHIVED: "已归档" };

  function create(deps = {}) {
    const {
      getDrafts = () => [],
      getEntries = () => [],
      getSources = () => [],
      getIngestPending = () => null,
      getPersonDuplicateReviewQueue = () => [],
      getSelectedDraftId = () => "",
      setSelectedDraftId = () => {},
      normalizeEntryName = defaultNormalizeEntryName,
      syncCompanyIntroSection = (_type, sections) => sections || {}
    } = deps;
    const draftModelHelpers = draftModelHelpersFactory?.create?.({
      entryStates: ENTRY_STATES,
      syncCompanyIntroSection
    }) || {};
    const { drafts, entries, sources, ingestPending, personDuplicateReviewQueue } = createReviewStateAccess({
      getDrafts,
      getEntries,
      getSources,
      getIngestPending,
      getPersonDuplicateReviewQueue
    });

    function buildVisibleReviewItems() {
      const pending = ingestPending();
      const duplicateReviews = personDuplicateReviewQueue().map((item) => ({ ...item, reviewItemKind: "person_duplicate_review" }));
      const persistedDrafts = drafts().map((item) => ({ ...item, reviewItemKind: "draft" }));
      return pending ? [pending, ...duplicateReviews, ...persistedDrafts] : [...duplicateReviews, ...persistedDrafts];
    }

    function getVisibleDrafts() {
      return buildVisibleReviewItems();
    }

    function resolveSelectedDraftId() {
      const selectedDraftId = String(getSelectedDraftId() || "");
      if (selectedDraftId) return selectedDraftId;
      const pending = ingestPending();
      if (!pending?.id) return "";
      setSelectedDraftId(pending.id);
      return pending.id;
    }

    function selectDraft(draftId) {
      const selected = String(draftId || "");
      setSelectedDraftId(selected);
      return selected;
    }

    function getFirstDraftId() {
      return drafts()[0]?.id || "";
    }

    function getFirstVisibleItemId() {
      return buildVisibleReviewItems()[0]?.id || "";
    }

    function selectFirstDraft() {
      return selectDraft(getFirstDraftId());
    }

    function selectFirstVisibleItem() {
      return selectDraft("");
    }

    function selectExistingOrFirstDraft(preferredDraftId = "") {
      const preferred = String(preferredDraftId || "");
      const next = drafts().some((draft) => draft?.id === preferred)
        ? preferred
        : getFirstDraftId();
      return selectDraft(next);
    }

    function selectExistingOrFirstVisibleItem(preferredDraftId = "") {
      const preferred = String(preferredDraftId || "");
      const visibleItems = buildVisibleReviewItems();
      const next = visibleItems.some((item) => item?.id === preferred)
        ? preferred
        : "";
      return selectDraft(next);
    }

    function selectExistingOrClear(preferredDraftId = getSelectedDraftId()) {
      const preferred = String(preferredDraftId || "");
      const next = buildVisibleReviewItems().some((item) => item?.id === preferred)
        ? preferred
        : "";
      return selectDraft(next);
    }

    function getSelectedDraft() {
      const selectedDraftId = String(getSelectedDraftId() || "");
      return drafts().find((draft) => draft?.id === selectedDraftId) || null;
    }

    function getSelectedReviewItem() {
      const selectedDraftId = String(getSelectedDraftId() || "");
      return buildVisibleReviewItems().find((item) => item?.id === selectedDraftId) || null;
    }

    function getDraftSources(draft, sourceList = sources()) {
      const sourceIds = new Set(Array.isArray(draft?.sourceIds) ? draft.sourceIds : []);
      if (!sourceIds.size) return [];
      return sourceList.filter((source) => sourceIds.has(source?.id));
    }

    function sourceHasEvidence(source) {
      if (!source || source.requireSourceVerification) return false;
      const parsedText = String(source.parsedText || "").trim();
      const summary = String(source.summary || "").trim();
      const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
      const hasRawPage = publicPages.some((page) => String(page.rawText || "").trim().length >= 20);
      const hasParsedText = parsedText.length >= 20 && !parsedText.includes("未解析到正文") && !parsedText.includes("未获得可用内容");
      const hasUsefulSummary = summary.length >= 20 && !summary.includes("正文解析服务接入后") && !summary.includes("暂无可用信息");
      return hasRawPage || hasParsedText || hasUsefulSummary;
    }

    function hasDraftEvidence(draft, sourceList = sources()) {
      const linkedSources = getDraftSources(draft, sourceList);
      return linkedSources.length > 0 && linkedSources.some(sourceHasEvidence);
    }

    function normalizeDraftTitleCandidates(title) {
      const raw = String(title || "").trim();
      if (!raw) return [];
      const withoutExtension = raw.replace(/\.md$/i, "").trim();
      return Array.from(new Set([
        raw,
        withoutExtension,
        withoutExtension.replace(/\s+行业\s+Deep Research$/i, "").trim(),
        withoutExtension.replace(/\s+Deep Research$/i, "").trim()
      ].filter(Boolean)));
    }

    function findPublishedEntryForDraftTitle(type, title, entryList = entries()) {
      const candidates = normalizeDraftTitleCandidates(title);
      if (!candidates.length) return null;
      return entryList.find((entry) => {
        if (entry?.status !== "已发布") return false;
        if (type && entry.type !== type) return false;
        const normalizedEntryTitle = normalizeEntryName(entry.title);
        return candidates.some((candidate) => normalizeEntryName(candidate) === normalizedEntryTitle);
      }) || null;
    }

    function buildDraftApprovalPlan(options = {}) {
      return draftModelHelpers.buildDraftApprovalPlan?.(options) || null;
    }

    function markDraftSourcesApproved(sourceList = sources(), draft, entryId) {
      return draftModelHelpers.markDraftSourcesApproved?.(sourceList, draft, entryId) || sourceList;
    }

    function markDraftSourcesRejected(sourceList = sources(), draft) {
      return draftModelHelpers.markDraftSourcesRejected?.(sourceList, draft) || sourceList;
    }

    function markDraftPipelinePublished(pipeline = [], sourceList = sources(), draft) {
      return draftModelHelpers.markDraftPipelinePublished?.(pipeline, sourceList, draft) || pipeline;
    }

    function getSelectedDraftModel() {
      const pending = ingestPending();
      const selectedDraftId = resolveSelectedDraftId();
      if (pending && selectedDraftId === pending.id) {
        return {
          selectedDraftId,
          kind: "pending",
          ingestPending: pending,
          visibleDrafts: getVisibleDrafts()
        };
      }
      const selectedItem = getSelectedReviewItem();
      if (selectedItem?.reviewItemKind === "person_duplicate_review") {
        return {
          selectedDraftId,
          kind: "person_duplicate_review",
          review: selectedItem,
          visibleDrafts: getVisibleDrafts()
        };
      }
      const draft = drafts().find((item) => item?.id === selectedDraftId) || null;
      if (!draft) {
        return {
          selectedDraftId,
          kind: selectedDraftId ? "missing" : "empty",
          draft: null,
          visibleDrafts: getVisibleDrafts()
        };
      }
      const { draftCompanyIntro, draftSections } = draftModelHelpers.buildDraftSections?.(draft) || {
        draftCompanyIntro: draft.companyIntro || draft.summary || "",
        draftSections: draft.sections || {}
      };
      return {
        selectedDraftId,
        kind: "draft",
        draft,
        draftCompanyIntro,
        draftSections,
        draftPages: draftPublicPages(draft, sources()),
        visibleDrafts: getVisibleDrafts()
      };
    }

    function getReviewModel() {
      const selected = getSelectedDraftModel();
      return {
        ...selected,
        visibleDrafts: selected.visibleDrafts || getVisibleDrafts(),
        draftCount: (selected.visibleDrafts || getVisibleDrafts()).length,
        ingestPending: ingestPending()
      };
    }

    function draftPublicPages(draft, sourceList) {
      return draftModelHelpers.draftPublicPages?.(draft, sourceList) || [];
    }

    return {
      getVisibleDrafts,
      resolveSelectedDraftId,
      selectDraft,
      getFirstDraftId,
      getFirstVisibleItemId,
      selectFirstDraft,
      selectFirstVisibleItem,
      selectExistingOrFirstDraft,
      selectExistingOrFirstVisibleItem,
      selectExistingOrClear,
      getSelectedDraft,
      getSelectedReviewItem,
      getDraftSources,
      sourceHasEvidence,
      hasDraftEvidence,
      normalizeDraftTitleCandidates,
      findPublishedEntryForDraftTitle,
      buildDraftApprovalPlan,
      markDraftSourcesApproved,
      markDraftSourcesRejected,
      markDraftPipelinePublished,
      getSelectedDraftModel,
      getReviewModel,
      draftPublicPages
    };
  }

  function createReviewStateAccess({ getDrafts, getEntries, getSources, getIngestPending, getPersonDuplicateReviewQueue }) {
    const list = (read) => {
      const value = read();
      return Array.isArray(value) ? value : [];
    };
    return {
      drafts: () => list(getDrafts),
      entries: () => list(getEntries),
      sources: () => list(getSources),
      ingestPending: () => getIngestPending() || null,
      personDuplicateReviewQueue: () => list(getPersonDuplicateReviewQueue)
    };
  }

  function defaultNormalizeEntryName(value) {
    return String(value || "")
      .trim()
      .replace(/[（(].*?[）)]/g, "")
      .replace(/咖啡$/g, "")
      .replace(/\s+/g, "")
      .toLowerCase();
  }

  function optionalRequire(path) {
    try {
      if (typeof require === "function") return require(path);
    } catch {}
    return null;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiReviewViewModel = api;
})();
