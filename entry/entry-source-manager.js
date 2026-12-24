{
  const entrySourceManagerGlobal = window;

  function inferTitleFromUrl(url) {
    try {
      const parsed = new URL(url);
      const hostname = parsed.hostname.replace(/^www\./, "");
      const path = decodeURIComponent(parsed.pathname || "").split("/").filter(Boolean).pop() || "";
      return path ? `${hostname} / ${path}` : hostname;
    } catch (_error) {
      return url;
    }
  }

  function buildEntryUrlSource({ id, now }, entry, rawUrl) {
    const title = inferTitleFromUrl(rawUrl);
    return {
      id: id("src"), type: "网址", title, uploader: "当前用户", channel: "人工添加 URL",
      createdAt: now(), fileVersion: "人工添加", path: rawUrl,
      summary: `人工添加的引用源：${title}`, parsedText: "",
      publicPages: [{ url: rawUrl, title, rawText: "", searchSummary: "" }],
      usedBy: [entry.id], verified: "人工添加，待重新生成"
    };
  }

  function buildEntryFileSource({ id, now, summarize }, entry, file, text, extracted = {}) {
    const pendingParse = Boolean((extracted.dataBase64 || extracted.stagedPath) && !text);
    return {
      id: id("src"), type: "上传文件", title: file.name, uploader: "当前用户",
      channel: "人工添加文件", createdAt: now(), fileVersion: "人工添加",
      path: `browser-local://${file.name}`, originalPath: `browser-local://${file.name}`,
      sourcePriority: "upload-first", requireSourceVerification: pendingParse,
      summary: pendingParse ? "文件已上传，等待后台解析并合并入库。" : summarize(text),
      parsedText: text, extractedMarkdown: text, extractionEngine: extracted.engine || "",
      uploadedFile: {
        name: file.name, type: file.type || "text/plain", size: file.size, text, markdown: text,
        extractionEngine: extracted.engine || "", dataBase64: extracted.dataBase64 || "",
        stagedPath: extracted.stagedPath || "", mime: extracted.mime || file.type || ""
      },
      stagedPath: extracted.stagedPath || "", pendingExtraction: pendingParse,
      assets: extracted.assets || [], publicPages: [], usedBy: [entry.id],
      verified: pendingParse ? "文件已上传，等待后台解析" : "人工添加，待重新生成"
    };
  }

  async function prepareSourceFileUpload({ apiBase, apiClient, ingestClient }, file) {
    if (!apiBase || !apiClient) {
      const extracted = await ingestClient.extractUploadedFile(file);
      return { markdown: extracted.markdown || "", engine: extracted.engine || "", assets: extracted.assets || [] };
    }
    const staged = await window.WikiIngestClient.stageUploadedFile(file, apiClient);
    return {
      dataBase64: "", stagedPath: staged.stagedPath || "", mime: file.type || "",
      size: file.size, engine: "pending-server-extract"
    };
  }

  function createEntrySourceInputBindings({ queryAll, getState, isEntrySourceDirty, view }) {
    const ensureTrailingUrlInput = (entryId) => view?.ensureTrailingUrlInput?.(entryId);
    const ensureTrailingFileInput = (entryId) => view?.ensureTrailingFileInput?.(entryId);
    function hasPendingEntrySourceInputs(entryId) {
      const hasUrl = queryAll(`[data-source-url-input="${CSS.escape(entryId)}"]`).some((input) => input.value.trim());
      const hasFile = queryAll(`[data-source-file-input="${CSS.escape(entryId)}"]`).some((input) => input.files?.length);
      return hasUrl || hasFile;
    }
    function updateRegenerateButtonState(entryId) {
      const entry = (getState().entries || []).find((item) => item?.id === entryId);
      const enabled = entry?.type === "人物" || isEntrySourceDirty(entryId) || hasPendingEntrySourceInputs(entryId);
      view?.setRegenerateButtonEnabled?.(entryId, enabled);
    }
    return { ensureTrailingUrlInput, ensureTrailingFileInput, hasPendingEntrySourceInputs, updateRegenerateButtonState };
  }

  function createEntrySourceManager(deps) {
    const {
      getState,
      setState,
      apiClient,
      ingestClient,
      stateClient,
      apiBase,
      selectors,
      id,
      now,
      summarize,
      citationRefsForSource,
      escapeHtml,
      saveState,
      render,
      renderBackendStatus,
      setBackendAvailable,
      markEntrySourceDirty,
      isEntrySourceDirty,
      logger = { warn: () => {} },
      entrySourceManagerView = global.WikiEntrySourceManagerView?.create?.({
        query: $,
        queryAll: $$,
        escapeHtml
      })
    } = deps;
    const $ = selectors.$;
    const $$ = selectors.$$;
    const inputBindings = createEntrySourceInputBindings({
      queryAll: $$, getState, isEntrySourceDirty, view: entrySourceManagerView
    });

    function addEntryUrlSource(entryId) {
      const sources = addPendingEntryUrlSourcesToState(entryId, { renderAfter: true, requireUrl: true });
      return sources?.[0] || null;
    }

    function addPendingEntryUrlSourcesToState(entryId, options = {}) {
      const state = getState();
      const entry = state.entries.find((item) => item.id === entryId);
      if (!entry) return [];
      const urlInputs = $$(`[data-source-url-input="${CSS.escape(entryId)}"]`);
      const rawUrls = urlInputs.map((input) => input.value.trim()).filter(Boolean);
      if (!rawUrls.length && options.requireUrl === false) return [];
      const invalidUrl = rawUrls.find((url) => !isHttpUrl(url));
      if (invalidUrl || (options.requireUrl && !rawUrls.length)) {
        alert(invalidUrl ? `URL 格式不正确：${invalidUrl}` : "请输入以 http:// 或 https:// 开头的 URL。");
        return null;
      }
      const sources = rawUrls.map((rawUrl) => createEntryUrlSource(entry, rawUrl));
      sources.reverse().forEach((source) => state.sources.unshift(source));
      if (sources.length) {
        entry.sourceIds = Array.from(new Set([...(entry.sourceIds || []), ...sources.map((source) => source.id)]));
        entry.updatedAt = now();
        markEntrySourceDirty(entry.id);
      }
      urlInputs.forEach((input) => {
        input.value = "";
      });
      if (options.renderAfter !== false) {
        saveState({ persistToServer: true });
        render();
      }
      return sources;
    }

    const createEntryUrlSource = (entry, rawUrl) => buildEntryUrlSource({ id, now }, entry, rawUrl);

    async function addEntryFileSource(entryId) {
      const sources = await addPendingEntryFileSourcesToState(entryId, { renderAfter: true, requireFile: true });
      return Boolean(sources?.length);
    }

    async function addPendingEntryFileSourcesToState(entryId, options = {}) {
      const state = getState();
      const entry = state.entries.find((item) => item.id === entryId);
      if (!entry) return [];
      const fileInputs = $$(`[data-source-file-input="${CSS.escape(entryId)}"]`);
      const files = fileInputs.flatMap((input) => Array.from(input.files || []));
      if (!files.length && options.requireFile) {
        alert("请选择一个文件。");
        return null;
      }
      if (!files.length) return [];
      const sources = [];
      try {
        for (const file of files) {
          const pendingFile = await prepareEntryFileUpload(file);
          sources.push(createEntryFileSource(entry, file, pendingFile.markdown || "", pendingFile));
        }
      } catch (error) {
        alert(`上传文件失败：${error.message}`);
        return null;
      }
      sources.reverse().forEach((source) => state.sources.unshift(source));
      entry.sourceIds = Array.from(new Set([...(entry.sourceIds || []), ...sources.map((source) => source.id)]));
      entry.updatedAt = now();
      fileInputs.forEach((input) => {
        input.value = "";
      });
      markEntrySourceDirty(entry.id);
      if (options.renderAfter !== false) {
        saveState({ persistToServer: true });
        render();
      }
      return sources;
    }

    const createEntryFileSource = (entry, file, text, extracted) =>
      buildEntryFileSource({ id, now, summarize }, entry, file, text, extracted);

    const prepareEntryFileUpload = (file) => prepareSourceFileUpload({ apiBase, apiClient, ingestClient }, file);

    async function commitPendingEntrySources(entryId, options = {}) {
      const state = getState();
      const entry = state.entries.find((item) => item.id === entryId);
      if (!entry) return false;
      const urlSources = addPendingEntryUrlSourcesToState(entryId, { renderAfter: false, requireUrl: false });
      if (urlSources === null) return false;
      const fileSources = await addPendingEntryFileSourcesToState(entryId, { renderAfter: false, requireFile: false });
      if (fileSources === null) return false;
      if (!urlSources.length && !fileSources.length) return { ok: true, sources: [] };

      saveState();
      const sources = [...urlSources, ...fileSources];
      if (apiBase && options.persistToServer !== false) {
        try {
          await stateClient.persistStateToServer(state);
          setBackendAvailable(true);
        } catch (error) {
          setBackendAvailable(false);
          renderBackendStatus();
          alert(`同步新增来源失败：${error.message}`);
          return false;
        }
      }
      return { ok: true, sources };
    }

    async function removeEntryRef(entryId, sourceId, refKind, refIndex) {
      const state = getState();
      const entry = state.entries.find((item) => item.id === entryId);
      const source = state.sources.find((item) => item.id === sourceId);
      if (!entry || !source) return;
      const index = Number(refIndex);
      const refs = citationRefsForSource(source);
      const ref = refs.find((item) => item.kind === refKind && Number(item.index) === index) || refs[0];
      const label = ref?.label || source.title;
      const confirmed = confirm(`确定删除引用源「${label}」吗？`);
      if (!confirmed) return;

      if (apiBase && apiClient) {
        try {
          const payload = await apiClient.postJson("/api/entries/source-ref/remove", {
            entryId,
            sourceId,
            refKind,
            refIndex,
            actor: "当前用户"
          });
          if (!payload.ok) throw new Error(payload.error || "删除引用失败");
          setState(payload.state);
          setBackendAvailable(true);
          renderBackendStatus();
          markEntrySourceDirty(entryId);
          saveState();
          render();
          return;
        } catch (error) {
          setBackendAvailable(false);
          renderBackendStatus();
          logger.warn("backend source ref cleanup failed, falling back to local state", error);
        }
      }

      if (ref?.kind === "url" && index >= 0 && Array.isArray(source.publicPages)) {
        source.publicPages.splice(index, 1);
      } else {
        entry.sourceIds = (entry.sourceIds || []).filter((id) => id !== sourceId);
        source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
      }

      if (!citationRefsForSource(source).length) {
        entry.sourceIds = (entry.sourceIds || []).filter((id) => id !== sourceId);
        source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
      }
      entry.updatedAt = now();
      markEntrySourceDirty(entry.id);
      saveState({ persistToServer: true });
      render();
    }

    async function ignoreEntrySourceWarning(entryId, sourceId) {
      const state = getState();
      const entry = state.entries.find((item) => item.id === entryId);
      const source = state.sources.find((item) => item.id === sourceId);
      if (!entry || !source) return;
      const confirmed = confirm(`确定忽略来源「${source.title || sourceId}」的归属警告吗？\n\n该来源会从当前条目的引用中移除，并标记为已忽略，后续不会合并污染当前条目。`);
      if (!confirmed) return;

      if (apiBase && apiClient) {
        try {
          const payload = await apiClient.postJson("/api/entries/source-warning/ignore", {
            entryId,
            sourceId,
            reason: "人工忽略来源归属警告",
            actor: "当前用户"
          });
          if (!payload.ok) throw new Error(payload.error || "忽略警告失败");
          setState(payload.state);
          setBackendAvailable(true);
          renderBackendStatus();
          saveState();
          render();
          return;
        } catch (error) {
          setBackendAvailable(false);
          renderBackendStatus();
          logger.warn("backend source warning ignore failed, falling back to local state", error);
        }
      }

      entry.sourceIds = (entry.sourceIds || []).filter((id) => id !== sourceId);
      source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
      source.ignoredForIngest = true;
      source.ignoredAt = now();
      source.ignoredReason = "人工忽略来源归属警告";
      source.verified = "已人工忽略归属警告";
      entry.updatedAt = now();
      saveState({ persistToServer: true });
      render();
    }

    return {
      addEntryUrlSource,
      addPendingEntryUrlSourcesToState,
      addEntryFileSource,
      addPendingEntryFileSourcesToState,
      commitPendingEntrySources,
      removeEntryRef,
      ignoreEntrySourceWarning,
      inferTitleFromUrl,
      ...inputBindings
    };
  }

  function isHttpUrl(value) {
    return /^https?:\/\/\S+$/i.test(String(value || "").trim());
  }

  entrySourceManagerGlobal.WikiEntrySourceManager = { create: createEntrySourceManager };
}
