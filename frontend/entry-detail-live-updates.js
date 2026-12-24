(function () {
  function create(deps = {}) {
    const {
      getEntries = () => [],
      getIngestPending = () => null,
      normalizeCompanyLookupName = defaultNormalizeLookupName,
      parseCompanyAliases = defaultParseCompanyAliases,
      now = () => new Date().toISOString()
    } = deps;
    let liveEntryUpdates = {};

    function entries() {
      const value = typeof getEntries === "function" ? getEntries() : [];
      return Array.isArray(value) ? value : [];
    }

    function applyLiveJobProgressEvents(events = []) {
      let changed = false;
      for (const event of Array.isArray(events) ? events : []) {
        if (event?.stage !== "field-update" || !String(event.after || "").trim()) continue;
        const entryId = resolveLiveUpdateEntryId(event);
        if (!entryId) continue;
        const key = liveFieldKey(event.fieldKind, event.field);
        liveEntryUpdates = {
          ...liveEntryUpdates,
          [entryId]: {
            ...(liveEntryUpdates[entryId] || {}),
            [key]: {
              fieldKind: event.fieldKind || "",
              field: event.field || "",
              before: event.before || "",
              after: event.after || "",
              status: event.status || "ready",
              updatedAt: event.updatedAt || now()
            }
          }
        };
        changed = true;
      }
      return changed;
    }

    function resolveLiveUpdateEntryId(event = {}) {
      const explicit = String(event.entryId || "").trim();
      if (explicit && entries().some((entry) => entry.id === explicit)) return explicit;
      const title = String(event.entryTitle || getIngestPending()?.companyName || "").trim();
      if (!title) return "";
      const normalized = normalizeCompanyLookupName(title);
      const entry = entries().find((item) => {
        const names = [item.title, ...parseCompanyAliases(item.companyAliases || "")];
        return names.some((name) => normalizeCompanyLookupName(name) === normalized);
      });
      return entry?.id || "";
    }

    function liveFieldKey(kind, field) {
      return `${String(kind || "").trim()}::${String(field || "").trim()}`;
    }

    function applyLiveEntryUpdates(entry) {
      const updates = liveEntryUpdates[entry?.id] || {};
      if (!Object.keys(updates).length) return entry;
      const next = {
        ...entry,
        sections: { ...(entry.sections || {}) }
      };
      for (const update of Object.values(updates)) {
        if (update.fieldKind === "summary") next.summary = update.after;
        else if (update.fieldKind === "personIntro") {
          next.personProfile = { ...(next.personProfile || {}), profileText: update.after };
          next.companyIntro = "";
          next.sections.人物简介 = update.after || next.sections.人物简介 || "";
        }
        else if (update.fieldKind === "companyIntro") next.companyIntro = update.after;
        else if (update.fieldKind === "section" && update.field) next.sections[update.field] = update.after;
      }
      return next;
    }

    function getLiveEntryUpdates(entryId) {
      return Object.values(liveEntryUpdates[String(entryId || "")] || {});
    }

    function clearLiveEntryUpdates() {
      liveEntryUpdates = {};
    }

    return {
      applyLiveEntryUpdates,
      applyLiveJobProgressEvents,
      clearLiveEntryUpdates,
      getLiveEntryUpdates
    };
  }

  function defaultNormalizeLookupName(value) {
    const normalizer = resolveCompanyNameNormalizer();
    return normalizer.normalizeCompanyLookupName(value);
  }

  function defaultParseCompanyAliases(value) {
    return String(value || "").split(/[,，、;\s]+/).map((item) => item.trim()).filter(Boolean);
  }

  function resolveCompanyNameNormalizer() {
    const root = typeof globalThis !== "undefined" ? globalThis : {};
    if (root.CompanyNameNormalizer?.normalizeCompanyLookupName) return root.CompanyNameNormalizer;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../shared/company-name-normalizer.js");
    }
    return { normalizeCompanyLookupName: (value) => String(value || "").trim().toLowerCase() };
  }

  const api = { create, defaultNormalizeLookupName, defaultParseCompanyAliases };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiEntryDetailLiveUpdates = api;
})();
