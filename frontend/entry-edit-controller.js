(function initWikiEntryEditController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      $$ = () => [],
      apiBase = "",
      apiClient = null,
      getState = () => ({}),
      setState = () => {},
      templates = {},
      entryDetailViewModel,
      syncCompanyIntroSection = (_type, sections) => sections || {},
      formatEditorText = (value) => String(value || ""),
      escapeHtml = (value) => String(value || ""),
      parseCompanyAliases = defaultParseCompanyAliases,
      formatCompanyAliasesForEdit = (entry) => parseCompanyAliases(entry?.companyAliases || "").join("\n"),
      inlineEditLabel = defaultInlineEditLabel,
      now = () => new Date().toISOString(),
      saveState = () => {},
      render = () => {},
      bindEntryCompanyIntroSync = () => {},
      mountEntryCompanyIntroEditor = () => {},
      mountEntrySectionEditors = () => {},
      alertUser = (message) => global.alert?.(message),
      appViewModel = {},
      refreshUsCompanyDetail = null,
      refreshEntryRelations = null,
      setSelectedEntryId = () => {},
      setWikiDirectoryType = () => {},
      entryEditView = global.WikiEntryEditView?.create?.({ query: $, escapeHtml, formatEditorText })
    } = deps;
    const { state, entries, usCompanyEntries } = createEntryEditStateAccess(getState);

    function findEntry(entryId) {
      return entries().find((item) => item?.id === entryId)
        || usCompanyEntries().find((item) => entryMatchesId(item, entryId));
    }

    function isUsCompanyEntry(entry = {}) {
      if (!entry || entry.type !== "公司") return false;
      if (entry.__usCompanyEntryLike || entry.usCompanyNative) return true;
      const tags = Array.isArray(entry.tags) ? entry.tags : [];
      return entry.origin === "us_company_radar"
        || entry.channel === "US雷达"
        || entry.sourceType === "US公司雷达"
        || tags.includes("US")
        || usCompanyEntries().some((item) => entryMatchesId(item, entry.id));
    }

    function entryMatchesId(entry = {}, entryId = "") {
      const id = String(entryId || "").trim();
      if (!id) return false;
      return [entry.id, entry.entryId, entry.companyId].some((value) => String(value || "").trim() === id);
    }

    function renderEntryEditor(entryId) {
      const entry = findEntry(entryId);
      if (!entry) return;
      const entrySections = syncCompanyIntroSection(entry.type, entry.sections || {}, entry.companyIntro || "");
      const bodyLabel = entry.type === "人物" ? "人物档案" : "公司介绍";
      const aliasesLabel = entry.type === "人物" ? "别名" : "公司别名";
      const entryBody = entry.type === "人物" ? getPersonIntro(entry) : (entry.companyIntro || "");
      entryEditView?.renderEntryEditor?.({
        entry,
        entrySections,
        templates,
        aliasesLabel,
        bodyLabel,
        entryBody,
        formattedAliases: formatCompanyAliasesForEdit(entry)
      });
      bindEntryCompanyIntroSync();
      mountEntryCompanyIntroEditor(entryBody);
      mountEntrySectionEditors();
    }

    function readDraftForm(draft) {
      const editedTitle = $("#draftTitleInput")?.value.trim() || draft.title;
      const editedType = $("#draftTypeInput")?.value || draft.type;
      const editedSummary = $("#draftSummaryInput")?.value.trim() || draft.summary;
      const editedCompanyIntro = $("#draftCompanyIntroInput")?.value.trim() || draft.companyIntro || editedSummary;
      return {
        title: editedTitle,
        type: editedType,
        summary: editedSummary,
        companyIntro: editedCompanyIntro,
        sections: readSectionEditors(draft.sections || {})
      };
    }

    function readSectionEditors(fallback = {}) {
      const sections = {};
      $$("[data-section-title]").forEach((field) => {
        const title = field.dataset.sectionTitle;
        if (title) sections[title] = field.value.trim() || fallback[title] || "";
      });
      return Object.keys(sections).length ? sections : fallback;
    }

    async function saveEntryInlineEdit(entryId, kind, sectionTitle = "") {
      const entry = findEntry(entryId);
      if (!entry) return;
      const value = $("[data-inline-entry-value]")?.value.trim() || "";
      const patch = {};
      if (kind === "summary") entry.summary = value;
      else if (kind === "aliases") entry.companyAliases = parseCompanyAliases(value);
      else if (kind === "companyIntro") {
        entry.companyIntro = value;
        entry.sections = syncCompanyIntroSection(entry.type, entry.sections || {}, value);
      } else if (kind === "personIntro") {
        entry.personProfile = { ...(entry.personProfile || {}), profileText: value };
        entry.companyIntro = "";
        entry.sections = { ...(entry.sections || {}), 人物简介: value || entry.sections?.人物简介 || "" };
      } else if (kind === "section" && sectionTitle) {
        const sections = syncCompanyIntroSection(entry.type, entry.sections || {}, entry.companyIntro || "");
        sections[sectionTitle] = value;
        entry.sections = syncCompanyIntroSection(entry.type, sections, entry.companyIntro || "");
      }
      if (kind === "summary") patch.summary = entry.summary;
      else if (kind === "aliases") patch.companyAliases = entry.companyAliases;
      else if (kind === "companyIntro") {
        patch.companyIntro = entry.companyIntro;
        patch.sections = entry.sections;
      } else if (kind === "personIntro") {
        patch.personProfile = entry.personProfile;
        patch.companyIntro = "";
        patch.sections = entry.sections;
      } else if (kind === "section" && sectionTitle) {
        patch.sections = entry.sections;
      }
      entry.updatedAt = now();
      entry.versions = entry.versions || [];
      const reason = `单项编辑：${kind === "section" ? sectionTitle : entryInlineEditLabel(entry, kind)}`;
      entry.versions.unshift({ at: now(), by: "当前用户", reason });
      entryDetailViewModel?.cancelInlineEdit?.();
      selectEntryAfterSave(entry);
      await persistEntryPatch(entryId, patch, reason);
      render();
    }

    async function saveEntryEdit(entryId) {
      const entry = findEntry(entryId);
      if (!entry) return;
      const title = $("#entryEditTitleInput")?.value.trim() || entry.title;
      const type = $("#entryEditTypeInput")?.value || entry.type;
      const aliases = parseCompanyAliases($("#entryEditAliasesInput")?.value || "");
      const summary = $("#entryEditSummaryInput")?.value.trim() || "";
      const companyIntro = $("#entryEditCompanyIntroInput")?.value.trim() || "";
      const sections = {};
      $$("[data-entry-section-title]").forEach((field) => {
        const sectionTitle = field.dataset.entrySectionTitle;
        if (sectionTitle) sections[sectionTitle] = field.value.trim();
      });
      entry.title = title;
      entry.type = type;
      entry.companyAliases = aliases;
      entry.summary = summary;
      if (type === "人物") {
        entry.personProfile = { ...(entry.personProfile || {}), profileText: companyIntro };
        entry.companyIntro = "";
        entry.sections = Object.keys(sections).length ? { ...sections, 人物简介: companyIntro || sections.人物简介 || "" } : { ...(entry.sections || {}), 人物简介: companyIntro || entry.sections?.人物简介 || "" };
      } else {
        entry.companyIntro = companyIntro;
        entry.sections = Object.keys(sections).length ? syncCompanyIntroSection(type, sections, companyIntro) : syncCompanyIntroSection(type, entry.sections, companyIntro);
      }
      entry.tags = Array.from(new Set([type, ...(entry.tags || []).filter((tag) => tag !== entry.type)]));
      entry.updatedAt = now();
      entry.versions = entry.versions || [];
      const reason = "人工编辑已发布内容";
      entry.versions.unshift({ at: now(), by: "当前用户", reason });
      selectEntryAfterSave(entry);
      await persistEntryPatch(entryId, {
        title,
        type,
        companyAliases: aliases,
        summary,
        companyIntro: entry.companyIntro,
        personProfile: entry.personProfile,
        sections: entry.sections,
        tags: entry.tags
      }, reason);
      render();
    }

    async function persistEntryPatch(entryId, patch, reason) {
      if (apiBase && apiClient) {
        try {
          const entry = findEntry(entryId);
          const route = isUsCompanyEntry(entry) ? "/api/us-company/update" : "/api/entries/update";
          const body = isUsCompanyEntry(entry)
            ? { companyId: entryId, patch, actor: "当前用户", reason }
            : { entryId, patch, actor: "当前用户", reason };
          const payload = await apiClient.postJson(route, body);
          if (!payload.ok) throw new Error(payload.error || "保存失败");
          if (payload.state) setState(payload.state);
          else if (payload.detail?.entry) mergeUsCompanyEntryIntoState(payload.detail);
          if (payload.detail?.company?.id && typeof refreshUsCompanyDetail === "function") {
            await refreshUsCompanyDetail(payload.detail.company.id);
          }
          if (typeof refreshEntryRelations === "function") {
            await refreshEntryRelations(findEntry(entryId) || entry);
          }
          return;
        } catch (error) {
          alertUser(`保存失败：${error.message}`);
          return;
        }
      }
      saveState();
    }

    function mergeUsCompanyEntryIntoState(detail = {}) {
      const entry = detail.entry || null;
      if (!entry?.id) return;
      const current = state();
      const list = Array.isArray(current.usCompanyEntries) ? current.usCompanyEntries : [];
      const nextList = [entry, ...list.filter((item) => item?.id !== entry.id)];
      setState({ ...current, usCompanyEntries: nextList });
    }

    function selectEntryAfterSave(entry = {}) {
      if (isUsCompanyEntry(entry)) return;
      selectPublishedEntry(entry.id, entry.type);
    }

    function selectPublishedEntry(entryId, fallbackType = "") {
      if (typeof appViewModel?.selectPublishedEntryRoute === "function") {
        appViewModel.selectPublishedEntryRoute(entryId, fallbackType);
        return;
      }
      setSelectedEntryId(entryId);
      if (fallbackType) setWikiDirectoryType(fallbackType);
    }

    function entryInlineEditLabel(entry, kind) {
      if (kind === "personIntro") return "人物档案";
      if (kind === "companyIntro" && entry?.type === "人物") return "人物档案";
      if (kind === "aliases" && entry?.type === "人物") return "别名";
      return inlineEditLabel(kind);
    }

    return {
      renderEntryEditor,
      readDraftForm,
      readSectionEditors,
      saveEntryInlineEdit,
      saveEntryEdit
    };
  }

  function createEntryEditStateAccess(getState) {
    const state = () => {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    };
    return {
      state,
      entries: () => Array.isArray(state().entries) ? state().entries : [],
      usCompanyEntries: () => Array.isArray(state().usCompanyEntries) ? state().usCompanyEntries : []
    };
  }

  function defaultParseCompanyAliases(value) {
    return Array.from(new Set(String(value || "")
      .split(/[、,，;；\n\r/｜|]/)
      .map((item) => item.trim())
      .filter(Boolean)));
  }

  function defaultInlineEditLabel(kind) {
    return { summary: "摘要", aliases: "公司别名", companyIntro: "公司介绍" }[kind] || "内容";
  }

  function getPersonIntro(entry = {}) {
    return String(entry.personProfile?.profileText || entry.sections?.人物简介 || "").trim();
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryEditController = api;
})(typeof window !== "undefined" ? window : globalThis);
