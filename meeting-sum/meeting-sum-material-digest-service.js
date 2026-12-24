"use strict";

const { Result } = require("../shared/result.js");
const { buildStableId } = require("./meeting-sum-contract.js");
const {
  MATERIAL_ITEM_KINDS,
  buildMaterialDigestAuditMessages,
  buildMaterialDigestMessages
} = require("./meeting-sum-material-digest-prompt.js");

const MAX_BATCH_CHARS = 24000;
const MAX_BATCHES = 12;

function createMeetingSumMaterialDigestService({
  structuredJsonModelService,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof structuredJsonModelService?.generateJson !== "function") {
    throw new Error("meeting-sum material digest structuredJsonModelService.generateJson is required");
  }

  async function extract({ request = {}, document = {} } = {}, context = {}) {
    const pages = normalizePages(document.pages);
    const batches = batchPages(pages).slice(0, MAX_BATCHES);
    if (!batches.length) {
      return Result.ok({
        digest: emptyDigest(document, now, {
          error: "会议 PDF 没有可整理正文"
        })
      });
    }

    const outputs = [];
    const failures = [];
    let auditedBatches = 0;
    for (const [index, batch] of batches.entries()) {
      context.reportProgress?.({
        stage: "digest-document",
        message: `正在逐页整理 PDF 会议内容：${index + 1}/${batches.length}。`
      });
      const first = await structuredJsonModelService.generateJson({
        label: "Meeting Sum PDF 内容详述",
        operation: "meeting_sum_material_digest",
        checkpointVersion: "meeting-sum-material-digest-v1",
        messages: buildMaterialDigestMessages({ request, pages: batch }),
        auditMeta: { requestId: request.requestId, batch: index + 1, batches: batches.length },
        maxTokens: 14000
      }, context);
      if (context.signal?.aborted) return Result.fail(first.error || "PDF 内容详述已取消");
      const firstItems = first.ok ? normalizeItems(first.value?.items, document, now) : [];
      if (!first.ok) failures.push({ batch: index + 1, pass: "extract", error: first.error || "内容详述失败" });
      outputs.push(...firstItems);

      const audited = await structuredJsonModelService.generateJson({
        label: "Meeting Sum PDF 内容遗漏复核",
        operation: "meeting_sum_material_digest_audit",
        checkpointVersion: "meeting-sum-material-digest-audit-v1",
        messages: buildMaterialDigestAuditMessages({
          request,
          pages: batch,
          extractedItems: firstItems
        }),
        auditMeta: { requestId: request.requestId, batch: index + 1, batches: batches.length },
        maxTokens: 14000
      }, context);
      if (context.signal?.aborted) return Result.fail(audited.error || "PDF 内容遗漏复核已取消");
      if (audited.ok) {
        outputs.push(...normalizeItems(audited.value?.items, document, now));
        auditedBatches += 1;
      } else {
        failures.push({ batch: index + 1, pass: "audit", error: audited.error || "内容遗漏复核失败" });
      }
    }

    const deduped = dedupeItems(outputs);
    const coveredPages = new Set(deduped.map((item) => item.page));
    const fallbackItems = pages
      .filter((page) => !coveredPages.has(page.page))
      .map((page) => buildFallbackItem(page, document, now));
    const items = sortItems(dedupeItems([...deduped, ...fallbackItems]));
    const expectedPages = [...new Set(pages.map((page) => page.page))].sort((left, right) => left - right);
    const itemPages = [...new Set(items.map((item) => item.page))].sort((left, right) => left - right);

    return Result.ok({
      digest: {
        items,
        coverage: {
          expectedPages,
          coveredPages: itemPages,
          missingPages: expectedPages.filter((page) => !itemPages.includes(page)),
          fallbackPages: fallbackItems.map((item) => item.page),
          ratio: expectedPages.length ? itemPages.length / expectedPages.length : 0
        },
        extraction: {
          attemptedBatches: batches.length,
          completedBatches: batches.length - new Set(failures.map((item) => item.batch)).size,
          auditedBatches,
          failures
        }
      }
    });
  }

  return { extract };
}

function emptyDigest(document, now, { error = "" } = {}) {
  return {
    items: [],
    coverage: {
      expectedPages: [],
      coveredPages: [],
      missingPages: [],
      fallbackPages: [],
      ratio: 0
    },
    extraction: {
      attemptedBatches: 0,
      completedBatches: 0,
      auditedBatches: 0,
      failures: error ? [{ batch: 0, pass: "extract", error }] : []
    },
    sourceDocumentId: document.id || "",
    generatedAt: now()
  };
}

function normalizePages(values = []) {
  return (Array.isArray(values) ? values : []).map((value, index) => ({
    page: Number(value?.page || value?.num || index + 1),
    title: clean(value?.title),
    text: cleanMultiline(value?.text || value?.rawText || value?.markdown)
  })).filter((page) => page.page > 0 && page.text);
}

function batchPages(pages = [], maxChars = MAX_BATCH_CHARS) {
  const batches = [];
  let current = [];
  let chars = 0;
  for (const page of pages) {
    if (current.length && chars + page.text.length > maxChars) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(page);
    chars += page.text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

function normalizeItems(values, document = {}, now = () => new Date().toISOString()) {
  return (Array.isArray(values) ? values : []).map((value, index) => {
    const page = Number(value?.page || 0);
    const text = cleanMultiline(value?.text || value?.summary || value?.detail);
    if (!page || !text) return null;
    const kind = MATERIAL_ITEM_KINDS.includes(value?.kind) ? value.kind : "discussion";
    return {
      id: clean(value?.id) || buildStableId("meeting_sum_material_item", [
        document.id,
        page,
        kind,
        value?.topic,
        text,
        index
      ]),
      page,
      topic: clean(value?.topic),
      kind,
      speaker: clean(value?.speaker),
      text,
      sourceRef: document.id || document.source?.id || "",
      fallback: false,
      observedAt: now()
    };
  }).filter(Boolean);
}

function buildFallbackItem(page, document, now) {
  return {
    id: buildStableId("meeting_sum_material_fallback", [document.id, page.page, page.text]),
    page: page.page,
    topic: page.title || `第 ${page.page} 页`,
    kind: "context",
    speaker: "",
    text: page.text,
    sourceRef: document.id || document.source?.id || "",
    fallback: true,
    observedAt: now()
  };
}

function dedupeItems(values = []) {
  const byKey = new Map();
  for (const item of values.filter(Boolean)) {
    const key = [item.page, item.kind, normalizeKey(item.topic), normalizeKey(item.text)].join("|");
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return [...byKey.values()];
}

function sortItems(values = []) {
  return [...values].sort((left, right) => (
    left.page - right.page
    || String(left.topic).localeCompare(String(right.topic), "zh-CN")
    || String(left.id).localeCompare(String(right.id))
  ));
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanMultiline(value) {
  return String(value || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeKey(value) {
  return clean(value).toLowerCase().replace(/[，。；：、,.!?！？\s]/g, "");
}

module.exports = {
  MAX_BATCH_CHARS,
  batchPages,
  createMeetingSumMaterialDigestService,
  dedupeItems,
  normalizeItems,
  normalizePages
};
