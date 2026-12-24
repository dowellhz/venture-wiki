(function initWikiIngestActionSubmitController(global) {
  const ingestActionDomUtils = typeof require === "function"
    ? require("./ingest-action-dom-utils.js")
    : global.WikiIngestActionDomUtils;

  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      ingestClient = null,
      appViewModel,
      ingestViewModel,
      createIngestPending = () => {},
      setIngestPendingStage = () => {},
      failIngestPending = () => {},
      rememberUploader = () => {},
      syncIngestForms = () => {},
      selectedIndustryResearchTemplate = () => "industry_overview",
      industryResearchTemplateLabel = () => "行业概览",
      openIndustryHome = () => {},
      findExistingEntryForIngest = () => null,
      selectEntryRoute = () => {},
      selectCompletedEntryRoute = () => false,
      createDraftFromMaterial = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      switchView = () => {},
      pollBackgroundJob = () => {},
      postJsonWithNetworkRetry = async () => ({ ok: false })
    } = deps;

    async function processIngestion(event) {
      event.preventDefault();
      const formConfig = ingestViewModel.getIngestFormConfig(event?.currentTarget?.id || "");
      const submitButton = $(formConfig.submitSelector);
      const message = $(formConfig.messageSelector);
      const uploader = $("#uploaderInput")?.value.trim() || "未知员工";
      const channel = $("#channelInput")?.value || "网页上传";
      const entryType = formConfig.entryType;
      const nameInput = $(formConfig.nameSelector);
      const fileInput = formConfig.fileSelector ? $(formConfig.fileSelector) : null;
      const pasteInput = formConfig.pasteSelector ? $(formConfig.pasteSelector) : null;
      const entryName = nameInput?.value.trim() || "";
      const companyName = entryType === "公司" ? entryName : "";
      const files = Array.from(fileInput?.files || []);
      const pasted = pasteInput?.value.trim() || "";
      const items = [];
      const usesIndustryDeepResearch = entryType === "行业";
      const researchTemplate = usesIndustryDeepResearch ? selectedIndustryResearchTemplate() : "";
      const researchTemplateLabel = usesIndustryDeepResearch ? industryResearchTemplateLabel(researchTemplate) : "";
      const researchRequirements = usesIndustryDeepResearch ? ($("#researchReportRequirementsInput")?.value.trim() || "") : "";
      const validation = ingestViewModel.validateIngestForm({ entryType, entryName, files, pasted });
      if (!validation.ok) {
        nameInput?.focus();
        if (message) message.textContent = validation.message;
        return;
      }
      const submitLabel = submitButton?.textContent || "";
      ingestActionDomUtils.setSubmitButtonLoading(submitButton, true, usesIndustryDeepResearch ? "提交中..." : "处理中...");
      if (message) message.textContent = ingestViewModel.buildSubmitMessage({ entryType, usesIndustryDeepResearch, researchTemplate });
      createIngestPending({
        companyName: entryName || `${entryType}资料`,
        uploader,
        channel,
        fileCount: usesIndustryDeepResearch ? 0 : files.length,
        hasText: usesIndustryDeepResearch ? false : Boolean(pasted),
        entryType,
        deepResearch: usesIndustryDeepResearch
      });
      const existingEntry = findExistingEntryForIngest(entryType, entryName);
      if (!usesIndustryDeepResearch) {
        if (existingEntry) {
          selectEntryRoute(existingEntry.id);
          switchView("wiki");
        } else {
          switchView("review");
        }
        render();
      }

      try {
        if (usesIndustryDeepResearch && !apiBase) throw new Error("选择行业时必须连接后端和 Open Deep Research，不能在浏览器本地生成草稿。");
        await collectIngestItems({ usesIndustryDeepResearch, files, pasted, items });
        setIngestPendingStage(1, usesIndustryDeepResearch
          ? `行业名称已提交，后台正在启动 Open Deep Research（${researchTemplateLabel}）。`
          : apiBase ? "资料已上传，后台正在解析文件。" : "资料已读取，正在通过互联网搜索抓取公司公开信息。");

        if (apiBase) {
          await submitBackendIngest({
            message,
            fileInput,
            pasteInput,
            nameInput,
            uploader,
            channel,
            companyName,
            entryName,
            entryType,
            researchTemplate,
            researchRequirements,
            researchTemplateLabel,
            usesIndustryDeepResearch,
            items
          });
          return;
        }

        submitLocalIngest({ items, companyName, entryName, entryType, uploader, channel, fileInput, pasteInput, nameInput, message, usesIndustryDeepResearch });
      } catch (error) {
        if (error.name === "AbortError" || ingestViewModel.getPending()?.status === "cancelled") {
          render();
          return;
        }
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        if (message) message.textContent = `入库失败：${error.message}`;
        failIngestPending(`入库失败：${error.message}`);
      } finally {
        ingestActionDomUtils.setSubmitButtonLoading(submitButton, false, submitLabel);
      }
    }

    async function collectIngestItems({ usesIndustryDeepResearch, files, pasted, items }) {
      if (!usesIndustryDeepResearch && apiBase) {
        for (const file of files) {
          items.push({
            title: file.name,
            text: "",
            file,
            ...(await global.WikiIngestClient.stageUploadedFile(file, apiClient)),
            dataBase64: "",
            mime: file.type || "",
            size: file.size
          });
        }
      } else if (!usesIndustryDeepResearch) {
        for (const file of files) {
          const extracted = await ingestClient.extractUploadedFile(file);
          items.push({ title: file.name, text: extracted.markdown, file, extracted });
        }
      }
      if (!usesIndustryDeepResearch && pasted) items.push({ title: "粘贴资料", text: pasted, file: null });
    }

    async function submitBackendIngest(input) {
      const ingestPayload = buildBackendIngestPayload(input);
      const payload = await postJsonWithNetworkRetry("/api/ingest-materials", ingestPayload);
      if (!payload.ok) throw new Error(payload.error || "入库失败");
      if (!payload.accepted) throw new Error("后台任务未接受");
      rememberUploader(input.uploader);
      appViewModel.setBackendAvailable(true);
      ingestActionDomUtils.clearIngestInputs({ fileInput: input.fileInput, pasteInput: input.pasteInput, nameInput: input.nameInput, requirementsInput: $("#researchReportRequirementsInput") });
      syncIngestForms();
      if (input.usesIndustryDeepResearch) {
        if (input.message) input.message.textContent = `已加入行业研究任务：${input.entryName}。后台正在生成「${input.researchTemplateLabel}」报告。`;
        openIndustryHome();
        render();
      } else {
        if (input.message) input.message.textContent = "资料已上传，后台正在处理。可以在更新页等待结果。";
        switchView("review");
        render();
      }
      pollBackgroundJob(payload.jobId, {
        stageIndex: 2,
        runningMessage: input.usesIndustryDeepResearch
          ? `后台正在处理行业 Deep Research（${input.researchTemplateLabel}）研究结果。`
          : "后台正在检索公开资料、执行 RAG 召回并交给 DeepSeek 整理草稿。",
        failurePrefix: input.usesIndustryDeepResearch ? "行业 Deep Research 失败" : "入库失败",
        onMissingJob: async () => postJsonWithNetworkRetry("/api/ingest-materials", ingestPayload, { retries: 2 }),
        onCompleted: (result) => completedIngestView(result, input, ingestPayload)
      });
    }

    function buildBackendIngestPayload(input) {
      return {
        jobId: ingestViewModel.getPending()?.jobId,
        background: true,
        uploader: input.uploader,
        channel: input.channel,
        companyName: input.companyName,
        entryName: input.entryName,
        entryType: input.entryType,
        researchTemplate: input.researchTemplate,
        researchRequirements: input.researchRequirements,
        sourceType: input.channel === "互联网抓取" ? "互联网检索资料" : "员工上传资料",
        materials: input.items.map((item) => ({
          title: item.title,
          text: item.text,
          assets: item.extracted?.assets || [],
          dataBase64: item.dataBase64 || "",
          stagedPath: item.stagedPath || "",
          mime: item.mime || "",
          size: item.size || 0,
          companyName: input.companyName,
          entryName: input.entryName,
          entryType: input.entryType,
          researchTemplate: input.researchTemplate,
          sourceType: item.file ? "上传文件" : (input.channel === "互联网抓取" ? "互联网检索资料" : "员工上传资料"),
          path: item.file ? `browser-local://${item.file.name}` : "pasted://manual-input",
          version: "v1"
        }))
      };
    }

    function completedIngestView(result, input, ingestPayload) {
      if (input.usesIndustryDeepResearch) {
        openIndustryHome();
        if (input.message) input.message.textContent = "行业研究报告已发布，已返回行业首页。";
        return "wiki";
      }
      const routeFallbackName = ingestPayload.entryName || ingestPayload.companyName;
      if (selectCompletedEntryRoute(result, "", routeFallbackName)) {
        if (input.message) input.message.textContent = "条目已入库，正在打开详情页。";
        return "wiki";
      }
      if (input.message) input.message.textContent = `已生成 ${result.addedDrafts || 0} 个更新，正在进入更新工作台。`;
      return "review";
    }

    function submitLocalIngest({ items, companyName, entryName, entryType, uploader, channel, fileInput, pasteInput, nameInput, message, usesIndustryDeepResearch }) {
      if (!items.length) {
        throw new Error(usesIndustryDeepResearch
          ? "只填写行业名称时必须连接后端和 Open Deep Research，不能在浏览器本地生成草稿。"
          : "只填写公司名称时必须通过后端互联网搜索，不能在浏览器本地生成草稿。");
      }
      setIngestPendingStage(2, "后端未连接，正在用浏览器本地规则整理上传资料。");
      items.forEach((item) => createDraftFromMaterial({ ...item, companyName, entryName, entryType }, uploader, channel));
      rememberUploader(uploader);
      ingestViewModel.clearPending();
      ingestActionDomUtils.clearIngestInputs({ fileInput, pasteInput, nameInput, requirementsInput: $("#researchReportRequirementsInput") });
      syncIngestForms();
      if (message) message.textContent = "后端不可用，已用本地规则根据上传资料生成草稿。";
      switchView("review");
      render();
    }

    return { processIngestion };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionSubmitController = api;
})(typeof window !== "undefined" ? window : globalThis);
