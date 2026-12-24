"use strict";

const { createHash } = require("node:crypto");
const { sendSmtpMail } = require("../shared/smtp-mailer.js");
const { sendResendMail } = require("./resend-email-client.js");

function createWeeklyFinancingEmailSender({
  env = {},
  smtpClient = sendSmtpMail,
  resendClient = sendResendMail,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return env.WEEKLY_FINANCING_EMAIL_ENABLED === "1";
  }

  async function sendWeeklyDigestEmail({
    subject,
    markdown,
    html,
    recipients = [],
    attachments = [],
    idempotencyKey = "",
    test = false
  } = {}) {
    const configuredRecipients = readRecipients(env, test);
    const to = normalizeRecipients([
      ...configuredRecipients,
      ...normalizeRecipients(recipients)
    ]);
    const from = String(env.WEEKLY_FINANCING_EMAIL_FROM || "").trim();
    if (!isEnabled()) {
      return { ok: false, skipped: true, status: "skipped", error: "WEEKLY_FINANCING_EMAIL_ENABLED 未开启" };
    }
    if (!from) return { ok: false, status: "failed", error: "缺少 WEEKLY_FINANCING_EMAIL_FROM" };
    if (!to.length) return { ok: false, status: "failed", error: "缺少收件人 WEEKLY_FINANCING_EMAIL_TO" };
    const provider = readEmailProvider(env);
    const subjectLine = test ? `[TEST] ${subject || "本周投融资观察"}` : subject;
    const deliveryKey = idempotencyKey || buildEmailDeliveryKey({
      from, to, subject: subjectLine, markdown, html, attachments, test
    });
    if (provider === "resend") {
      return sendWeeklyDigestEmailWithResend({
        env,
        resendClient,
        from,
        to,
        subject: subjectLine,
        markdown,
        html,
        attachments,
        idempotencyKey: deliveryKey,
        now
      });
    }
    const smtp = readSmtpConfig(env);
    if (!smtp.host) return { ok: false, status: "failed", error: "缺少 SMTP_HOST" };
    const message = buildMimeMessage({
      from,
      to,
      subject: subjectLine,
      markdown,
      html,
      attachments,
      messageId: deliveryKey,
      generatedAt: now()
    });
    const result = await smtpClient({
      ...smtp,
      from,
      to,
      message
    });
    return {
      ok: true,
      status: "sent",
      provider: "smtp",
      recipients: to,
      attachments: normalizeAttachments(attachments).map((item) => ({
        filename: item.filename,
        contentType: item.contentType,
        size: item.content.length
      })),
      messageId: result?.messageId || "",
      idempotencyKey: deliveryKey,
      sentAt: now()
    };
  }

  return {
    isEnabled,
    sendWeeklyDigestEmail
  };
}

async function sendWeeklyDigestEmailWithResend({
  env = {},
  resendClient,
  from = "",
  to = [],
  subject = "",
  markdown = "",
  html = "",
  attachments = [],
  idempotencyKey = "",
  now = () => new Date().toISOString()
} = {}) {
  const resend = readResendConfig(env);
  if (!resend.apiKey) return { ok: false, status: "failed", error: "缺少 RESEND_API_KEY" };
  const normalizedAttachments = normalizeAttachments(attachments);
  const result = await resendClient({
    ...resend,
    from,
    to,
    subject,
    text: String(markdown || "").trim() || stripHtml(html),
    html,
    attachments: normalizedAttachments,
    idempotencyKey
  });
  return {
    ok: true,
    status: "sent",
    provider: "resend",
    recipients: to,
    attachments: normalizedAttachments.map((item) => ({
      filename: item.filename,
      contentType: item.contentType,
      size: item.content.length
    })),
    messageId: result?.messageId || "",
    idempotencyKey,
    sentAt: now()
  };
}

function readRecipients(env = {}, test = false) {
  const raw = test && env.WEEKLY_FINANCING_EMAIL_TEST_TO
    ? env.WEEKLY_FINANCING_EMAIL_TEST_TO
    : env.WEEKLY_FINANCING_EMAIL_TO;
  return normalizeRecipients(raw || "");
}

function readSmtpConfig(env = {}) {
  const port = Number(env.SMTP_PORT || 587) || 587;
  return {
    host: String(env.SMTP_HOST || "").trim(),
    port,
    secure: env.SMTP_SECURE === "1" || port === 465,
    startTls: env.SMTP_STARTTLS === "1" || (!env.SMTP_SECURE && port === 587),
    username: String(env.SMTP_USER || "").trim(),
    password: String(env.SMTP_PASS || "").trim(),
    timeoutMs: Number(env.SMTP_TIMEOUT_MS || 20000) || 20000,
    servername: String(env.SMTP_SERVERNAME || env.SMTP_HOST || "").trim()
  };
}

function readEmailProvider(env = {}) {
  const provider = String(env.WEEKLY_FINANCING_EMAIL_PROVIDER || "").trim().toLowerCase();
  if (provider) return provider;
  return env.RESEND_API_KEY ? "resend" : "smtp";
}

function readResendConfig(env = {}) {
  return {
    apiKey: String(env.RESEND_API_KEY || "").trim(),
    baseUrl: String(env.RESEND_API_URL || "https://api.resend.com").trim(),
    timeoutMs: Number(env.RESEND_TIMEOUT_MS || 20000) || 20000
  };
}

function buildMimeMessage({
  from = "", to = [], subject = "", markdown = "", html = "", attachments = [], generatedAt = "", messageId = ""
} = {}) {
  const alternativeBoundary = `weekly-financing-alt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const mixedBoundary = `weekly-financing-mixed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const text = String(markdown || "").trim() || stripHtml(html);
  const safeHtml = String(html || "").trim() || `<pre>${escapeHtml(text)}</pre>`;
  const normalizedAttachments = normalizeAttachments(attachments);
  const headers = [
    `From: ${formatAddressHeader(from)}`,
    `To: ${normalizeRecipients(to).map(formatAddressHeader).join(", ")}`,
    `Subject: ${encodeHeader(subject || "本周投融资观察")}`,
    "MIME-Version: 1.0",
    `Date: ${new Date(generatedAt || Date.now()).toUTCString()}`,
    ...(messageId ? [`Message-ID: <${sanitizeMessageId(messageId)}@enterprise-wiki.local>`] : []),
    "X-Enterprise-Wiki-Module: weekly-financing",
    normalizedAttachments.length
      ? `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`
      : `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`
  ];
  const alternativeParts = [
    normalizedAttachments.length ? `--${mixedBoundary}` : "",
    normalizedAttachments.length ? `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"` : "",
    normalizedAttachments.length ? "" : "",
    `--${alternativeBoundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    text,
    "",
    `--${alternativeBoundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    safeHtml,
    "",
    `--${alternativeBoundary}--`
  ].filter((line, index) => !(index < 3 && line === ""));
  const attachmentParts = normalizedAttachments.flatMap((attachment) => [
    "",
    `--${mixedBoundary}`,
    `Content-Type: ${attachment.contentType}; name="${escapeHeaderParam(attachment.filename)}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${escapeHeaderParam(attachment.filename)}"`,
    "",
    toBase64Lines(attachment.content)
  ]);
  const message = [
    ...headers,
    "",
    ...alternativeParts,
    ...attachmentParts
  ];
  if (normalizedAttachments.length) {
    message.push("", `--${mixedBoundary}--`);
  }
  message.push("");
  return normalizeCrlf(message.join("\n"));
}

function buildEmailDeliveryKey({
  from = "", to = [], subject = "", markdown = "", html = "", attachments = [], test = false
} = {}) {
  const attachmentIdentity = normalizeAttachments(attachments).map((attachment) => ({
    filename: attachment.filename,
    contentType: attachment.contentType,
    hash: createHash("sha256").update(attachment.content).digest("hex")
  }));
  const identity = JSON.stringify({
    from: String(from).trim(),
    to: normalizeRecipients(to).sort(),
    subject: String(subject || "").trim(),
    markdown: String(markdown || ""),
    html: String(html || ""),
    attachments: attachmentIdentity,
    test: Boolean(test)
  });
  return `weekly-financing-${createHash("sha256").update(identity).digest("hex").slice(0, 32)}`;
}

function sanitizeMessageId(value) {
  return String(value || "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 120) || "weekly-financing";
}

function normalizeRecipients(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[,\n;]/);
  return Array.from(new Set(raw.map((item) => String(item || "").trim()).filter(Boolean)));
}

function normalizeAttachments(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const filename = String(item?.filename || item?.name || "").trim();
      const raw = item?.content ?? item?.buffer ?? "";
      const content = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), item?.encoding === "base64" ? "base64" : "utf8");
      if (!filename || !content.length) return null;
      return {
        filename,
        content,
        contentType: String(item?.contentType || item?.mimeType || "application/octet-stream").trim()
      };
    })
    .filter(Boolean);
}

function formatAddressHeader(value = "") {
  return String(value || "").trim();
}

function extractEmailAddress(value = "") {
  const text = String(value || "").trim();
  const match = text.match(/<([^<>@\s]+@[^<>@\s]+)>/) || text.match(/([^<>\s,;]+@[^<>\s,;]+)/);
  if (!match) throw new Error(`Invalid email address: ${value}`);
  return match[1];
}

function encodeHeader(value = "") {
  const text = String(value || "");
  return /^[\x00-\x7F]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function escapeHeaderParam(value = "") {
  return String(value || "").replace(/["\r\n]/g, "_");
}

function toBase64Lines(buffer) {
  return Buffer.from(buffer || "").toString("base64").replace(/.{1,76}/g, "$&\n").trim();
}

function normalizeCrlf(value = "") {
  return String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
}

function stripHtml(value = "") {
  return String(value || "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function escapeHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

module.exports = {
  createWeeklyFinancingEmailSender,
  buildEmailDeliveryKey,
  buildMimeMessage,
  normalizeRecipients,
  normalizeAttachments,
  formatAddressHeader,
  extractEmailAddress,
  readSmtpConfig,
  readEmailProvider,
  readResendConfig
};
