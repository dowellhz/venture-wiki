(function initWikiIngestActionProspectusAnalysis(global) {
  const domUtils = typeof module !== "undefined" && module.exports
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
      switchView = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      pollBackgroundJob = () => {},
      postJsonWithNetworkRetry = async () => ({}),
      alertUser = (message) => global.alert?.(message)
    } = deps;

    async function processProspectusAnalysis(event) {
      event.preventDefault();
      const submitButton = $("#prospectusAnalysisSubmitBtn");
      const message = $("#prospectusAnalysisMessage");
      const submitLabel = submitButton?.textContent || "生成 IPO 深度尽调";
      const uploader = $("#uploaderInput")?.value.trim() || "研究员 A";
      const companyName = $("#prospectusAnalysisCompanyInput")?.value.trim() || "";
      const url = $("#prospectusAnalysisUrlInput")?.value.trim() || "";
      const file = $("#prospectusAnalysisFileInput")?.files?.[0] || null;
      const userFocus = $("#prospectusAnalysisFocusInput")?.value.trim() || "";
      const documentVersion = $("#prospectusAnalysisVersionInput")?.value || "";
      const analysisAsOf = $("#prospectusAnalysisAsOfInput")?.value || "";
      const validation = validateProspectusAnalysisInput({ url, file });
      if (!validation.ok) {
        if (message) message.textContent = validation.message;
        $(validation.focus)?.focus?.();
        return;
      }
      if (!apiBase) {
        if (message) message.textContent = "招股书解读必须连接后端服务。";
        return;
      }
      domUtils.setSubmitButtonLoading(submitButton, true, "提交中...");
      if (message) message.textContent = "正在提交 IPO 招股书解读任务。";
      createIngestPending({
        companyName: companyName || "待从招股书识别",
        uploader,
        channel: "招股书解读",
        fileCount: file ? 1 : 0,
        hasText: Boolean(url),
        entryType: "行业",
        deepResearch: true
      });
      render();
      try {
        const payload = await buildProspectusAnalysisPayload({
          jobId: ingestViewModel.getPending()?.jobId,
          uploader,
          companyName,
          url,
          file,
          userFocus,
          documentVersion,
          analysisAsOf
        });
        const accepted = await postJsonWithNetworkRetry("/api/industry-prospectuses", payload);
        if (!accepted.ok && !accepted.accepted) throw new Error(accepted.error || "招股书解读任务提交失败");
        rememberUploader(uploader);
        appViewModel.setBackendAvailable(true);
        clearProspectusInputs($, syncIngestForms);
        if (message) message.textContent = "招股书解读任务已提交，通过事实与质量检查后将自动发布。";
        alertUser("招股书解读任务已提交，系统会先检查 PDF 解析质量。");
        switchView("wiki");
        render();
        pollBackgroundJob(accepted.jobId || payload.jobId, {
          stageIndex: 2,
          runningMessage: "后台正在解析招股书、补充外部证据并生成基本面判断。",
          failurePrefix: "招股书解读失败",
          onCompleted: (result) => {
            const completion = resolveProspectusCompletion(result);
            if (message) message.textContent = completion.message;
            return completion.view;
          }
        });
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        if (message) message.textContent = `招股书解读失败：${error.message}`;
        failIngestPending(`招股书解读失败：${error.message}`);
      } finally {
        domUtils.setSubmitButtonLoading(submitButton, false, submitLabel);
      }
    }

    return { processProspectusAnalysis };
  }

  function validateProspectusAnalysisInput({ url = "", file = null } = {}) {
    if (!url && !file) return { ok: false, focus: "#prospectusAnalysisUrlInput", message: "请上传招股书 PDF 或填写公开 URL。" };
    if (file && !/pdf/i.test(file.type || file.name || "")) return { ok: false, focus: "#prospectusAnalysisFileInput", message: "招股书文件必须是 PDF。" };
    return { ok: true };
  }

  function resolveProspectusCompletion(result = {}) {
    if (result.status === "published" && result.entryId) {
      return { view: "wiki", message: "招股书解读已自动发布，可在行业·招股书解读中查看。" };
    }
    if (result.reviewDisposition?.approvalBlocked) {
      return { view: "review", message: "招股书解读存在事实或结构阻断项，已保留草稿。" };
    }
    if (result.autoPublishError) {
      return { view: "review", message: `招股书解读已生成，但自动发布失败：${result.autoPublishError}` };
    }
    if (result.status === "draft" && result.draftId) {
      return { view: "review", message: "招股书解读已保留为草稿，等待系统自动恢复发布。" };
    }
    return { view: "wiki", message: "招股书解读已完成。" };
  }

  async function buildProspectusAnalysisPayload({ jobId, uploader, companyName, url, file, userFocus, documentVersion, analysisAsOf }) {
    return {
      jobId,
      background: true,
      actor: uploader,
      uploader,
      companyName,
      sourceType: file ? "upload" : "url",
      url,
      filename: file?.name || "prospectus.pdf",
      mime: file?.type || "application/pdf",
      size: file?.size || 0,
      dataBase64: file ? await readFileAsBase64(file) : "",
      userFocus,
      documentVersion,
      analysisAsOf
    };
  }

  function clearProspectusInputs($, syncIngestForms) {
    ["#prospectusAnalysisCompanyInput", "#prospectusAnalysisUrlInput", "#prospectusAnalysisFocusInput"].forEach((selector) => {
      const element = $(selector);
      if (element) element.value = "";
    });
    const fileInput = $("#prospectusAnalysisFileInput");
    if (fileInput) fileInput.value = "";
    const versionInput = $("#prospectusAnalysisVersionInput");
    if (versionInput) versionInput.value = "";
    syncIngestForms();
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",").pop() || "");
      reader.onerror = () => reject(reader.error || new Error("文件读取失败"));
      reader.readAsDataURL(file);
    });
  }

  const api = { create, validateProspectusAnalysisInput, buildProspectusAnalysisPayload, resolveProspectusCompletion };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionProspectusAnalysis = api;
})(typeof window !== "undefined" ? window : globalThis);
