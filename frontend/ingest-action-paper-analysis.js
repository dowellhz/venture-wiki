(function initWikiIngestActionPaperAnalysis(global) {
  const ingestActionDomUtils = typeof require === "function"
    ? require("./ingest-action-dom-utils.js")
    : global.WikiIngestActionDomUtils;

  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      appViewModel,
      ingestViewModel,
      createIngestPending = () => {},
      failIngestPending = () => {},
      rememberUploader = () => {},
      syncIngestForms = () => {},
      openIndustryHome = () => {},
      selectEntryRoute = () => {},
      alertUser = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      pollBackgroundJob = () => {},
      postJsonWithNetworkRetry = async () => ({ ok: false })
    } = deps;

    async function processPaperAnalysis(event) {
      event.preventDefault();
      const submitButton = $("#paperAnalysisSubmitBtn");
      const message = $("#paperAnalysisMessage");
      const submitLabel = submitButton?.textContent || "";
      const uploader = $("#uploaderInput")?.value.trim() || "未知员工";
      const paperTitle = getPaperTitleInput($)?.value.trim() || "";
      const url = $("#paperAnalysisUrlInput")?.value.trim() || "";
      const file = $("#paperAnalysisFileInput")?.files?.[0] || null;
      const userFocus = $("#paperAnalysisFocusInput")?.value.trim() || "";
      const deepAnalysis = $("#paperAnalysisDeepInput")?.checked !== false;
      const validation = validatePaperAnalysisInput({ url, file });
      if (!validation.ok) {
        if (message) message.textContent = validation.message;
        $(validation.focus)?.focus();
        return;
      }
      if (!apiBase) {
        if (message) message.textContent = "论文解读必须连接后端服务。";
        return;
      }
      ingestActionDomUtils.setSubmitButtonLoading(submitButton, true, "提交中...");
      if (message) message.textContent = "正在提交论文解读任务。";
      createIngestPending({
        companyName: paperTitle || "论文解读",
        uploader,
        channel: "论文解读",
        fileCount: file ? 1 : 0,
        hasText: Boolean(url),
        entryType: "行业",
        deepResearch: true
      });
      render();
      try {
        const payload = await buildPaperAnalysisPayload({
          jobId: ingestViewModel.getPending()?.jobId,
          uploader,
          paperTitle,
          url,
          file,
          userFocus,
          deepAnalysis
        });
        const accepted = await postJsonWithNetworkRetry("/api/industry-papers", payload);
        if (!accepted.ok && !accepted.accepted) throw new Error(accepted.error || "论文解读任务提交失败");
        rememberUploader(uploader);
        appViewModel.setBackendAvailable(true);
        clearPaperAnalysisInputs($, syncIngestForms);
        const submittedMessage = "论文解读任务已提交，后台正在处理。";
        if (message) message.textContent = `${submittedMessage}已返回行业首页。`;
        alertUser(submittedMessage);
        openIndustryHome();
        render();
        pollBackgroundJob(accepted.jobId || payload.jobId, {
          stageIndex: 2,
          runningMessage: "后台正在抓取、解析并生成论文解读。",
          failurePrefix: "论文解读失败",
          onCompleted: (result) => {
            if (result.entryId) {
              selectEntryRoute(result.entryId);
              if (message) message.textContent = "论文解读已生成，正在打开详情页。";
              return "wiki";
            }
            if (result.draftId) {
              if (message) message.textContent = "论文解读草稿已生成，正在打开审核区。";
              return "review";
            }
            openIndustryHome();
            return "wiki";
          }
        });
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        if (message) message.textContent = `论文解读失败：${error.message}`;
        failIngestPending(`论文解读失败：${error.message}`);
      } finally {
        ingestActionDomUtils.setSubmitButtonLoading(submitButton, false, submitLabel);
      }
    }

    return { processPaperAnalysis, validatePaperAnalysisInput };
  }

  function validatePaperAnalysisInput({ url = "", file = null } = {}) {
    if (!url && !file) return { ok: false, focus: "#paperAnalysisUrlInput", message: "请上传 PDF 或填写论文 URL。" };
    if (file && !/pdf/i.test(file.type || file.name || "")) return { ok: false, focus: "#paperAnalysisFileInput", message: "论文文件必须是 PDF。" };
    return { ok: true };
  }

  async function buildPaperAnalysisPayload({ jobId, uploader, paperTitle, url, file, userFocus, deepAnalysis }) {
    return {
      jobId,
      background: true,
      actor: uploader,
      uploader,
      title: paperTitle || "",
      sourceType: file ? "upload" : "url",
      url,
      filename: file?.name || "",
      mime: file?.type || "application/pdf",
      size: file?.size || 0,
      dataBase64: file ? await readFileAsBase64(file) : "",
      userFocus,
      deepAnalysis
    };
  }

  function clearPaperAnalysisInputs($, syncIngestForms) {
    const titleInput = getPaperTitleInput($);
    const fileInput = $("#paperAnalysisFileInput");
    const urlInput = $("#paperAnalysisUrlInput");
    const focusInput = $("#paperAnalysisFocusInput");
    if (titleInput) titleInput.value = "";
    if (fileInput) fileInput.value = "";
    if (urlInput) urlInput.value = "";
    if (focusInput) focusInput.value = "";
    syncIngestForms();
  }

  function getPaperTitleInput($) {
    return $("#paperAnalysisTitleInput") || $("#paperAnalysisIndustryInput");
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",").pop() || "");
      reader.onerror = () => reject(reader.error || new Error("文件读取失败"));
      reader.readAsDataURL(file);
    });
  }

  const api = { create, validatePaperAnalysisInput, buildPaperAnalysisPayload };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionPaperAnalysis = api;
})(typeof window !== "undefined" ? window : globalThis);
