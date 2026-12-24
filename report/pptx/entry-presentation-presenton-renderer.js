"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { inspectPptxBuffer } = require("../../presentation/index.js");
const {
  buildPresentonInstructions,
  buildPresentonSlidesMarkdown
} = require("./entry-presentation-presenton-markdown.js");
const {
  inspectPresentonPptxGrounding
} = require("./presenton-pptx-grounding-inspector.js");
const {
  VC_PRESENTATION_DESIGN_VERSION
} = require("./presentation-vc-design-playbook.js");

function createEntryPresentationPresentonRenderer({
  config = {},
  fetchImpl = globalThis.fetch,
  inspect = inspectPptxBuffer,
  inspectGrounding = inspectPresentonPptxGrounding,
  appendAuditEvent = async () => {}
} = {}) {
  const enabled = Boolean(config.enabled && config.baseUrl && typeof fetchImpl === "function");
  const audit = createAuditRecorder(appendAuditEvent);

  async function render(plan, context = {}) {
    if (!enabled) return Result.fail("Presenton renderer is disabled");
    const slidesMarkdown = buildPresentonSlidesMarkdown(plan);
    if (slidesMarkdown.length !== plan.slides?.length) {
      return Result.fail("Presenton 页面大纲不完整");
    }
    try {
      // Presenton does not expose a verified idempotency contract for generation.
      // Retrying this POST after a lost response can create and charge for a second deck.
      // The persistent presentation pipeline reserves one external attempt before calling
      // this renderer and falls back to the deterministic renderer on any uncertainty.
      const generated = await generateAndDownload(plan, slidesMarkdown, context);
      const inspection = inspect(generated.buffer, { expectedSlideCount: slidesMarkdown.length });
      if (!inspection.ok) throw new PresentonValidationError(inspection.error);
      const grounding = await inspectGrounding(generated.buffer, plan);
      if (!grounding.ok) throw new PresentonValidationError(grounding.error);
      await safeAudit(audit, "presentation.presenton.success", {
        entryId: plan.entryId || "",
        presentationId: generated.presentationId,
        slideCount: inspection.slideCount,
        template: config.template || "executive",
        designPlaybookVersion: plan.designPlaybookVersion || VC_PRESENTATION_DESIGN_VERSION
      });
      return Result.ok({ ...generated, inspection });
    } catch (error) {
      await safeAudit(audit, "presentation.presenton.fallback", {
        entryId: plan.entryId || "",
        error: error?.message || String(error)
      });
      return Result.fail(error);
    }
  }

  async function generateAndDownload(plan, slidesMarkdown, context) {
    const signal = createRequestSignal(config.timeoutMs, context.signal);
    const response = await fetchImpl(`${config.baseUrl}/api/v1/ppt/presentation/generate`, {
      method: "POST",
      headers: requestHeaders(config),
      body: JSON.stringify({
        content: plan.title || "Enterprise Wiki 报告",
        slides_markdown: slidesMarkdown,
        instructions: buildPresentonInstructions(plan),
        tone: "professional",
        verbosity: "concise",
        web_search: false,
        n_slides: slidesMarkdown.length,
        language: "Chinese",
        template: config.template || "executive",
        include_table_of_contents: false,
        include_title_slide: false,
        export_as: "pptx"
      }),
      signal
    });
    const payload = await readJsonResponse(response, "Presenton 生成失败");
    const downloadUrl = resolvePresentonDownloadUrl(config.baseUrl, payload.path);
    const download = await fetchImpl(downloadUrl, {
      headers: requestHeaders(config, false),
      signal
    });
    if (!download.ok) throw httpError(download.status, `Presenton 下载失败：HTTP ${download.status}`);
    return {
      buffer: Buffer.from(await download.arrayBuffer()),
      presentationId: String(payload.presentation_id || ""),
      editPath: normalizeSameOriginPath(config.baseUrl, payload.edit_path),
      downloadPath: downloadUrl.pathname
    };
  }

  return { isEnabled: () => enabled, render };
}

async function readJsonResponse(response, fallback) {
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    if (response.ok) throw new Error(`${fallback}：响应不是 JSON`);
  }
  if (!response.ok) {
    throw httpError(response.status, payload.detail || payload.error || `${fallback}：HTTP ${response.status}`);
  }
  if (!payload.path) throw new PresentonValidationError(`${fallback}：响应缺少下载路径`);
  return payload;
}

function resolvePresentonDownloadUrl(baseUrl, value) {
  const source = String(value || "").trim();
  const normalizedPath = normalizePresentonExportPath(source);
  const url = new URL(normalizedPath, `${baseUrl}/`);
  if (url.origin !== new URL(baseUrl).origin) {
    throw new PresentonValidationError("Presenton 返回了非同源下载地址");
  }
  return url;
}

function normalizePresentonExportPath(value) {
  const normalized = String(value || "").replaceAll("\\", "/");
  const marker = "/exports/";
  const markerIndex = normalized.lastIndexOf(marker);
  if (markerIndex <= 0 || /^https?:\/\//i.test(normalized)) return normalized;
  const filename = normalized.slice(markerIndex + marker.length).split("/").pop();
  if (!filename) throw new PresentonValidationError("Presenton 返回了无效导出路径");
  return `/app_data/exports/${encodeURIComponent(filename)}`;
}

function normalizeSameOriginPath(baseUrl, value) {
  if (!value) return "";
  const url = new URL(String(value), `${baseUrl}/`);
  return url.origin === new URL(baseUrl).origin ? `${url.pathname}${url.search}` : "";
}

function requestHeaders(config, json = true) {
  const headers = json ? { "Content-Type": "application/json" } : {};
  if (config.username || config.password) {
    headers.Authorization = `Basic ${Buffer.from(`${config.username || ""}:${config.password || ""}`).toString("base64")}`;
  }
  return headers;
}

function createRequestSignal(timeoutMs = 180_000, signal = null) {
  const timeout = AbortSignal.timeout(Math.max(1, Number(timeoutMs) || 180_000));
  return signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : timeout;
}

function httpError(status, message) {
  const error = new Error(String(message || "Presenton request failed"));
  error.status = Number(status || 0);
  return error;
}

function isRetryablePresentonError(error) {
  if (error instanceof PresentonValidationError) return false;
  return !error?.status || [429, 502, 503, 504].includes(Number(error.status));
}

class PresentonValidationError extends Error {}

async function safeAudit(audit, type, detail) {
  try {
    await audit.record(type, detail);
  } catch {
    // 审计不可用不应阻断 PPT 自动回退。
  }
}

module.exports = {
  PresentonValidationError,
  createEntryPresentationPresentonRenderer,
  isRetryablePresentonError,
  normalizePresentonExportPath,
  normalizeSameOriginPath,
  resolvePresentonDownloadUrl
};
