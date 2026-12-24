"use strict";

const { Result } = require("../shared/result.js");
const { renderMarkdownEmailHtml } = require("../shared/markdown-email-renderer.js");

function createMonthlyFinancingPublicationEmailAdapter({
  readEntryVersion,
  listRecipients,
  sendEmail,
  renderEntryPdf = null
} = {}) {
  if (typeof readEntryVersion !== "function") throw new Error("readEntryVersion is required");
  if (typeof listRecipients !== "function") throw new Error("listRecipients is required");
  if (typeof sendEmail !== "function") throw new Error("sendEmail is required");

  return async function deliverMonthlyFinancingPublication(message = {}) {
    const entryId = String(message.entryId || "").trim();
    const entryRevision = Number(message.entryRevision || 0);
    if (!entryId || !Number.isSafeInteger(entryRevision) || entryRevision < 1) {
      return Result.fail("entryId and entryRevision are required");
    }
    const entry = await readEntryVersion(entryId, entryRevision);
    if (!entry) return Result.fail("frozen monthly financing entry version unavailable", {
      entryId, entryRevision, retained: true
    });
    if (!isMonthlyFinancingEntry(entry)) {
      return Result.ok({ skipped: true, reason: "not_monthly_financing_entry", entryId, entryRevision });
    }
    const markdown = String(entry.companyIntro || entry.summary || "").trim();
    if (!markdown) return Result.fail("monthly financing report body unavailable", {
      entryId, entryRevision, retained: true
    });
    const recipients = normalizeRecipients(await listRecipients());
    if (!recipients.length) return Result.fail("monthly financing recipients unavailable", {
      entryId, entryRevision, retained: true
    });
    const pdf = typeof renderEntryPdf === "function" ? await renderEntryPdf(entryId, entryRevision) : null;
    const result = await sendEmail({
      subject: entry.title,
      markdown,
      html: renderMarkdownEmailHtml({ title: entry.title, markdown }),
      recipients,
      attachments: pdf?.length ? [{
        filename: `${safeFilename(entry.title)}.pdf`,
        contentType: "application/pdf",
        content: pdf
      }] : [],
      idempotencyKey: `monthly-financing:${entryId}:revision-${entryRevision}`,
      test: false
    });
    if (result?.ok === false) return Result.fail(result.error || "Monthly financing delivery failed", {
      entryId, entryRevision, retained: true
    });
    return Result.ok({ entryId, entryRevision, recipients: recipients.length, email: result });
  };
}

function isMonthlyFinancingEntry(entry = {}) {
  return entry?.type === "速递"
    && Boolean(String(entry?.financingTrend?.outputDir || "").trim())
    && !String(entry?.weeklyFinancing?.outputDir || "").trim();
}

function normalizeRecipients(values = []) {
  return [...new Set((Array.isArray(values) ? values : []).map((item) => (
    typeof item === "string" ? item : item?.status === "active" ? item.email : ""
  )).map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
}

function safeFilename(value) {
  return String(value || "融资月报").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "融资月报";
}

module.exports = { createMonthlyFinancingPublicationEmailAdapter, isMonthlyFinancingEntry };
