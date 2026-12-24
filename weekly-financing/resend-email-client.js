"use strict";

const { withRetry } = require("../shared/retry.js");

const DEFAULT_RESEND_API_URL = "https://api.resend.com";

async function sendResendMail({
  apiKey = "",
  baseUrl = DEFAULT_RESEND_API_URL,
  from = "",
  to = [],
  subject = "",
  text = "",
  html = "",
  attachments = [],
  idempotencyKey = "",
  timeoutMs = 20000,
  maxAttempts = 2,
  retryDelayMs = 500,
  sleep,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!apiKey) throw new Error("RESEND_API_KEY required");
  if (!from) throw new Error("Resend sender required");
  if (!normalizeRecipients(to).length) throw new Error("Resend recipients required");
  if (!fetchImpl) throw new Error("fetch implementation required");
  const attempts = idempotencyKey ? Math.max(1, Number(maxAttempts) || 1) : 1;
  const send = withRetry(() => sendResendRequest({
    apiKey,
    baseUrl,
    from,
    to,
    subject,
    text,
    html,
    attachments,
    idempotencyKey,
    timeoutMs,
    fetchImpl
  }), {
    maxAttempts: attempts,
    baseDelayMs: Math.max(0, Number(retryDelayMs) || 0),
    backoff: "fixed",
    shouldRetry: isRetryableResendError,
    ...(typeof sleep === "function" ? { sleep } : {})
  });
  return send();
}

async function sendResendRequest({
  apiKey,
  baseUrl,
  from,
  to,
  subject,
  text,
  html,
  attachments,
  idempotencyKey,
  timeoutMs,
  fetchImpl
}) {
  const safeTimeoutMs = Math.max(1, Number(timeoutMs) || 20000);
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), safeTimeoutMs) : null;
  try {
    const response = await fetchImpl(`${String(baseUrl || DEFAULT_RESEND_API_URL).replace(/\/+$/, "")}/emails`, {
      method: "POST",
      headers: buildHeaders({ apiKey, idempotencyKey }),
      body: JSON.stringify(buildResendPayload({ from, to, subject, text, html, attachments })),
      signal: controller?.signal
    });
    const body = await readJsonResponse(response);
    if (!response.ok) {
      const error = new Error(`Resend send failed ${response.status}: ${formatResendError(body)}`);
      error.status = Number(response.status) || 0;
      throw error;
    }
    return { ok: true, messageId: body?.id || "" };
  } catch (error) {
    if (controller?.signal.aborted && error?.name === "AbortError") {
      const timeoutError = new Error(`Resend request timed out after ${safeTimeoutMs}ms`);
      timeoutError.code = "ETIMEDOUT";
      timeoutError.cause = error;
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isRetryableResendError(error) {
  const status = Number(error?.status || error?.statusCode || 0);
  if (!status) return true;
  if (status === 408 || status === 429) return true;
  return status >= 500;
}

function buildHeaders({ apiKey = "", idempotencyKey = "" } = {}) {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  return headers;
}

function buildResendPayload({ from = "", to = [], subject = "", text = "", html = "", attachments = [] } = {}) {
  const payload = {
    from,
    to: normalizeRecipients(to),
    subject: subject || "本周投融资观察",
    html: String(html || "").trim() || `<pre>${escapeHtml(text)}</pre>`,
    text: String(text || "").trim()
  };
  const normalizedAttachments = normalizeResendAttachments(attachments);
  if (normalizedAttachments.length) payload.attachments = normalizedAttachments;
  return payload;
}

function normalizeResendAttachments(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const filename = String(item?.filename || item?.name || "").trim();
      const raw = item?.content ?? item?.buffer ?? "";
      const content = Buffer.isBuffer(raw)
        ? raw
        : Buffer.from(String(raw || ""), item?.encoding === "base64" ? "base64" : "utf8");
      if (!filename || !content.length) return null;
      return {
        filename,
        content: content.toString("base64")
      };
    })
    .filter(Boolean);
}

function normalizeRecipients(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[,\n;]/);
  return Array.from(new Set(raw.map((item) => String(item || "").trim()).filter(Boolean)));
}

async function readJsonResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function formatResendError(body = {}) {
  return body?.message || body?.error || JSON.stringify(body);
}

function escapeHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

module.exports = {
  sendResendMail,
  buildResendPayload,
  isRetryableResendError,
  normalizeResendAttachments
};
