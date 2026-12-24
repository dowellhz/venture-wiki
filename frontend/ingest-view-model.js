(function () {
  const pendingStateAccessApi = typeof require === "function"
    ? require("./ingest-pending-state-access.js")
    : window.WikiIngestPendingStateAccess;
  const configApi = typeof require === "function" ? require("./ingest-view-model-config.js") : window.WikiIngestViewModelConfig;
  const {
    INDUSTRY_RESEARCH_TEMPLATES, createSelectedDraftSetter, selectedIndustryResearchTemplate,
    industryResearchTemplateLabel, getIngestFormConfig
  } = configApi;

  function create(deps = {}) {
    const {
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      now = () => new Date().toISOString(),
      getIngestPending,
      setIngestPending,
      setSelectedDraftId
    } = deps;
    const { pending, setPending, getPending } = pendingStateAccessApi.create({ getIngestPending, setIngestPending });
    const setSelectedDraft = createSelectedDraftSetter(setSelectedDraftId);

    function validateIngestForm(input = {}) {
      const entryType = String(input.entryType || "公司").trim() || "公司";
      const entryName = String(input.entryName || "").trim();
      const files = Array.isArray(input.files) ? input.files : [];
      const pasted = String(input.pasted || "").trim();
      if (entryType === "公司" && !entryName) {
        return { ok: false, focus: "name", message: "请先填写公司名称。" };
      }
      if (entryType === "行业" && !entryName) {
        return { ok: false, focus: "name", message: "请选择行业时必须填写条目名称，系统会用条目名称执行 Open Deep Research。" };
      }
      if (entryType === "人物" && !entryName) {
        return { ok: false, focus: "name", message: "请先填写人物姓名。" };
      }
      if (entryType !== "公司" && !entryName && !files.length && !pasted) {
        return { ok: false, focus: "name", message: "请填写条目名称，或上传/粘贴一份资料。" };
      }
      if (entryType === "人物" && !files.length && !pasted) {
        return { ok: false, focus: "name", message: "请上传或粘贴人物资料，不能只用姓名生成人物条目。" };
      }
      return { ok: true };
    }

    function buildSubmitMessage({ entryType = "公司", usesIndustryDeepResearch = false, researchTemplate = "" } = {}) {
      if (usesIndustryDeepResearch) {
        return `正在提交行业 Deep Research（${industryResearchTemplateLabel(researchTemplate)}），系统会用条目名称生成带来源的研究报告...`;
      }
      if (entryType === "公司") return "正在读取资料，并通过互联网搜索抓取公开信息，随后交给 DeepSeek 整理草稿...";
      if (entryType === "人物") return "正在读取人物资料，并交给 DeepSeek 整理人物草稿...";
      return "正在读取资料并提取 Markdown，随后发布到对应栏目...";
    }

    function createIngestPending({ companyName, uploader, channel, fileCount, hasText, entryType = "公司", deepResearch = false }) {
      const jobId = id("job_ingest");
      const title = entryType === "公司" ? `${companyName} 入库处理中` : `${companyName} ${deepResearch ? "Deep Research" : "入库"}处理中`;
      const nextPending = {
        id: jobId,
        jobId,
        title,
        companyName,
        entryType,
        uploader,
        channel,
        fileCount,
        hasText,
        startedAt: now(),
        status: "running",
        message: deepResearch
          ? "正在提交 Open Deep Research，系统会自动搜索、压缩资料并生成行业研究报告。"
          : "正在读取资料、通过互联网搜索抓取公开信息，并交给 DeepSeek 整理成待更新内容。",
        steps: deepResearch ? [
          { name: "准备行业研究任务", state: "running" },
          { name: "Open Deep Research 检索", state: "pending" },
          { name: "生成行业研究报告", state: "pending" },
          { name: "写入 Wiki 草稿", state: "pending" }
        ] : [
          { name: "读取上传资料", state: "running" },
          { name: entryType === "公司" ? "互联网搜索公开信息" : "整理 Markdown 原文", state: "pending" },
          { name: entryType === "公司" ? "DeepSeek 整理结构化草稿" : "生成条目章节", state: "pending" },
          { name: "写入更新队列", state: "pending" }
        ]
      };
      setPending(nextPending);
      setSelectedDraft(nextPending.id);
      return nextPending;
    }

    function createGenericPending({ prefix, title, companyName = "", uploader = "当前用户", channel, fileCount = 0, hasText = false, message, steps }) {
      const jobId = id(prefix || "job");
      const nextPending = {
        id: jobId,
        jobId,
        title,
        companyName,
        uploader,
        channel,
        fileCount,
        hasText,
        startedAt: now(),
        status: "running",
        message,
        steps
      };
      setPending(nextPending);
      setSelectedDraft(nextPending.id);
      return nextPending;
    }

    function setPendingStage(index, message) {
      const current = pending();
      if (!current) return null;
      const nextPending = {
        ...current,
        steps: (current.steps || []).map((step, stepIndex) => ({
          ...step,
          state: stepIndex < index ? "done" : stepIndex === index ? "running" : "pending"
        })),
        message
      };
      setPending(nextPending);
      return nextPending;
    }

    function failPending(message, sanitizeFailureMessage = (value) => String(value || "")) {
      const current = pending();
      if (!current) return null;
      const nextPending = {
        ...current,
        status: "failed",
        message: sanitizeFailureMessage(message),
        steps: (current.steps || []).map((step) => step.state === "done" ? step : { ...step, state: "failed" })
      };
      setPending(nextPending);
      setSelectedDraft(nextPending.id);
      return nextPending;
    }

    function cancelPending() {
      const current = pending();
      if (!current || current.status !== "running") return null;
      const nextPending = {
        ...current,
        status: "cancelled",
        message: "任务已终止，后端会停止搜索、抓取和模型整理。",
        steps: (current.steps || []).map((step) => step.state === "done" ? step : { ...step, state: "failed" })
      };
      setPending(nextPending);
      setSelectedDraft(nextPending.id);
      return nextPending;
    }

    function setBackendProgress(events) {
      const current = pending();
      if (!current) return null;
      const nextPending = { ...current, backendProgress: retainProgressEventsForPreview(events) };
      setPending(nextPending);
      return nextPending;
    }

    function patchPending(patch = {}) {
      const current = pending();
      if (!current) return null;
      const nextPending = { ...current, ...patch };
      setPending(nextPending);
      return nextPending;
    }

    function clearPending() {
      setPending(null);
    }

    function buildJobStatusProgressEvent({ stage, stageIndex = 2, message, detail = "", updatedAt = now() } = {}) {
      return {
        stage,
        stageIndex,
        message,
        detail,
        updatedAt
      };
    }

    function buildRecoverProgressEvent({ stageIndex = 2, detail = "", updatedAt = now() } = {}) {
      return buildJobStatusProgressEvent({
        stage: "recover",
        stageIndex,
        message: "检测到服务重启导致旧任务失效，正在自动重新提交后台任务。",
        detail: detail || "任务不存在或已过期",
        updatedAt
      });
    }

    function buildExpiredProgressEvent({ stageIndex = 2, detail = "", updatedAt = now() } = {}) {
      return buildJobStatusProgressEvent({
        stage: "expired",
        stageIndex,
        message: "后台任务不存在或已过期，通常是服务重启后旧任务 ID 已失效。",
        detail: detail || "任务不存在或已过期",
        updatedAt
      });
    }

    function buildPollingRetryPatch({ pollFailures = 0, detail = "", updatedAt = now() } = {}) {
      const message = `后端连接暂时中断，正在重试轮询（第 ${pollFailures} 次）。任务可能仍在后台运行。`;
      return {
        pollFailures,
        message,
        backendProgress: [buildJobStatusProgressEvent({
          stage: "polling",
          stageIndex: 2,
          message,
          detail: detail || "Failed to fetch",
          updatedAt
        })]
      };
    }

    function retainProgressEventsForPreview(events) {
      const list = Array.isArray(events) ? events : [];
      const fieldEvents = list.filter((event) => event?.stage === "field-update");
      const recentEvents = list.slice(-60);
      const seen = new Set();
      return [...fieldEvents, ...recentEvents].filter((event) => {
        const key = [
          event?.updatedAt || "",
          event?.stage || "",
          event?.fieldKind || "",
          event?.field || "",
          event?.message || ""
        ].join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(-120);
    }

    return {
      selectedIndustryResearchTemplate,
      industryResearchTemplateLabel,
      getIngestFormConfig,
      validateIngestForm,
      buildSubmitMessage,
      createIngestPending,
      createGenericPending,
      setPendingStage,
      failPending,
      cancelPending,
      setBackendProgress,
      patchPending,
      getPending,
      clearPending,
      buildJobStatusProgressEvent,
      buildRecoverProgressEvent,
      buildExpiredProgressEvent,
      buildPollingRetryPatch,
      retainProgressEventsForPreview
    };
  }

  const api = { create, INDUSTRY_RESEARCH_TEMPLATES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiIngestViewModel = api;
})();
