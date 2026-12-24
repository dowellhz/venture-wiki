"use strict";

const { resultFail } = require("../shared/result.js");
const { digestPaths } = require("./weekly-financing-service-utils.js");
const {
  renderWeeklyDigestSummaryMarkdown,
  renderWeeklyDigestSummaryHtml
} = require("./weekly-financing-email-summary-renderer.js");
const { renderWeeklyDigestPdf } = require("./weekly-financing-pdf-renderer.js");
const { createLogger } = require("../shared/logger.js");

const defaultLogger = createLogger({ name: "weekly-financing-email-delivery" });

function createWeeklyFinancingEmailDeliveryService({
  storage,
  emailSender,
  subscriptionService,
  pdfRenderer = renderWeeklyDigestPdf,
  logger = defaultLogger
} = {}) {
  async function writeDigestEmailAssets({ digest, markdown, paths }) {
    const emailSummaryMarkdown = renderWeeklyDigestSummaryMarkdown(digest);
    const emailSummaryHtml = renderWeeklyDigestSummaryHtml(digest);
    await storage.writeText(paths.emailSummaryMarkdown, emailSummaryMarkdown);
    await storage.writeText(paths.emailSummaryHtml, emailSummaryHtml);
    await writeDigestPdf({ digest, markdown, pdfPath: paths.digestPdf });
    return { emailSummaryMarkdown, emailSummaryHtml };
  }

  async function readOrRenderEmailSummary({ digest, paths }) {
    const markdown = renderWeeklyDigestSummaryMarkdown(digest);
    const html = renderWeeklyDigestSummaryHtml(digest);
    await storage.writeText(paths.emailSummaryMarkdown, markdown);
    await storage.writeText(paths.emailSummaryHtml, html);
    return {
      markdown,
      html
    };
  }

  async function ensureDigestPdf({ digest, markdown, paths, force = false }) {
    const existing = force ? null : await readDigestPdf(paths.digestPdf);
    return existing || writeDigestPdf({ digest, markdown, pdfPath: paths.digestPdf });
  }

  async function sendDigestEmail({ digest, markdown, html, outputDir, test = false }) {
    const paths = digestPaths(outputDir, storage);
    try {
      const subscribers = test ? [] : await subscriptionService.listActiveEmails();
      const pdfBuffer = await readDigestPdf(paths.digestPdf);
      const result = await emailSender.sendWeeklyDigestEmail({
        subject: digest.subject,
        markdown,
        html,
        recipients: subscribers,
        attachments: buildPdfAttachments(digest, pdfBuffer),
        test
      });
      return persistEmailResult(paths.emailResult, result);
    } catch (error) {
      const failed = resultFail(error, { status: "failed" });
      return persistEmailResult(paths.emailResult, failed);
    }
  }

  async function persistEmailResult(path, result) {
    try {
      await storage.writeJson(path, result);
      return result;
    } catch (error) {
      logger.error("email result persistence failed", {
        path,
        deliveryStatus: result?.status || "",
        error: error?.message || String(error)
      });
      return {
        ...result,
        receiptPersisted: false,
        persistenceError: error?.message || String(error)
      };
    }
  }

  async function writeDigestPdf({ digest, markdown, pdfPath }) {
    const buffer = await pdfRenderer({ digest, markdown });
    if (storage.writeBuffer) await storage.writeBuffer(pdfPath, buffer);
    else await storage.writeText(pdfPath, buffer.toString("base64"));
    return buffer;
  }

  async function readDigestPdf(pdfPath) {
    if (storage.readBuffer) return storage.readBuffer(pdfPath, null);
    const text = await storage.readText(pdfPath, "");
    return text ? Buffer.from(text, "base64") : null;
  }

  return {
    writeDigestEmailAssets,
    readOrRenderEmailSummary,
    ensureDigestPdf,
    sendDigestEmail,
    readDigestPdf
  };
}

function buildPdfAttachments(digest = {}, pdfBuffer = null) {
  if (!pdfBuffer?.length) return [];
  return [{
    filename: `${safeFilename(digest.title || digest.id || "weekly-financing-digest")}.pdf`,
    contentType: "application/pdf",
    content: pdfBuffer
  }];
}

function safeFilename(value = "") {
  return String(value || "weekly-financing-digest")
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80) || "weekly-financing-digest";
}

module.exports = {
  createWeeklyFinancingEmailDeliveryService,
  buildPdfAttachments,
  safeFilename
};
