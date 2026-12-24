(function () {
  function create(deps = {}) {
    const {
      getSources = () => [],
      getUiState = () => ({}),
      setUiState = null,
      entryDetailModel = null,
      buildEntrySourceRows = null,
      entrySourceTypeLabel = defaultEntrySourceTypeLabel
    } = deps;

    function ui() {
      const value = typeof getUiState === "function" ? getUiState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function sources() {
      const value = typeof getSources === "function" ? getSources() : [];
      return Array.isArray(value) ? value : [];
    }

    function deriveEntryRenderMetadata(entry) {
      if (!entry) return entry;
      if (entry.renderMode === "markdown") return entry;
      const linkedSources = getEntrySources(entry);
      if (!linkedSources.some(isMarkdownReportSource)) return entry;
      const source = linkedSources.find(isMarkdownReportSource) || linkedSources[0];
      return {
        ...entry,
        renderMode: "markdown",
        researchTemplate: entry.researchTemplate || source.researchTemplate || source.researchPlan?.template || "",
        researchPlan: entry.researchPlan || source.researchPlan || null
      };
    }

    function getEntrySources(entry) {
      const ids = Array.isArray(entry?.sourceIds) ? entry.sourceIds : [];
      return ids
        .map((sourceId) => sources().find((source) => source?.id === sourceId))
        .filter(Boolean);
    }

    function getVisibleEntrySections(entry) {
      return entryDetailModel?.getVisibleEntrySections?.(entry) || [];
    }

    function getEntrySourceRows(entry) {
      const linkedSources = getEntrySources(entry);
      if (typeof buildEntrySourceRows === "function") return buildEntrySourceRows(linkedSources, entry);
      return entryDetailModel?.buildEntrySourceRows?.(linkedSources, {}) || [];
    }

    function getEntrySourceTabs(sourceRows) {
      const counts = new Map([["all", sourceRows.length]]);
      const labels = new Map([["all", "全部"]]);
      sourceRows.forEach((row) => {
        const key = entrySourceTypeKey(row);
        counts.set(key, (counts.get(key) || 0) + 1);
        if (!labels.has(key)) labels.set(key, entrySourceTypeLabel(row));
      });
      const tabs = [{ key: "all", label: "全部", count: sourceRows.length }];
      Array.from(counts.entries())
        .filter(([key]) => key !== "all")
        .sort((a, b) => String(labels.get(a[0]) || a[0]).localeCompare(String(labels.get(b[0]) || b[0]), "zh-Hans-CN"))
        .forEach(([key, count]) => tabs.push({ key, label: labels.get(key) || key, count }));
      if (!tabs.some((tab) => tab.key === ui().activeEntrySourceType) && typeof setUiState === "function") {
        setUiState({ ...ui(), activeEntrySourceType: "all" });
      }
      return tabs;
    }

    function getFilteredEntrySourceRows(sourceRows) {
      const activeType = ui().activeEntrySourceType || "all";
      return activeType === "all"
        ? sourceRows
        : sourceRows.filter((row) => entrySourceTypeKey(row) === activeType);
    }

    function setEntrySourceTypeFilter(type) {
      if (typeof setUiState !== "function") return;
      setUiState({
        ...ui(),
        activeEntrySourceType: String(type || "all").trim() || "all"
      });
    }

    function entrySourceTypeKey(row) {
      return entrySourceTypeLabel(row).replace(/\s+/g, " ");
    }

    return {
      deriveEntryRenderMetadata,
      entrySourceTypeKey,
      getEntrySources,
      getEntrySourceRows,
      getEntrySourceTabs,
      getFilteredEntrySourceRows,
      getVisibleEntrySections,
      setEntrySourceTypeFilter
    };
  }

  function isMarkdownReportSource(source = {}) {
    return source.renderMode === "markdown"
      || source.type === "Open Deep Research"
      || source.researchPlan?.engine === "open_deep_research";
  }

  function defaultEntrySourceTypeLabel(row = {}) {
    const { source, ref } = row || {};
    return String(ref?.typeLabel || source?.type || source?.channel || "其他").trim() || "其他";
  }

  const api = { create, defaultEntrySourceTypeLabel, isMarkdownReportSource };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiEntryDetailSourceState = api;
})();
