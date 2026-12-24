"use strict";

const LAYOUT_SENSITIVE_PATTERN = /財務|财务|收入|收益|毛利|虧損|亏损|利潤|利润|現金流|现金流|資產負債|资产负债|股權|股权|股東|股东|持股|關聯交易|关联交易|financial|revenue|cash flow|balance sheet|shareholding|capitalization/i;

function inspectProspectusPageText(page = {}, { expectsChinese = true, documentChineseReadable = false } = {}) {
  const text = String(page.text || "");
  const meaningful = text.replace(/\s+/g, "");
  const cjkCount = (meaningful.match(/[\u3400-\u9fff]/g) || []).length;
  const cjkRatio = meaningful.length ? cjkCount / meaningful.length : 0;
  const replacementCount = (meaningful.match(/[\uFFFD□■]/g) || []).length;
  const replacementRatio = meaningful.length ? replacementCount / meaningful.length : 0;
  const numericCount = (meaningful.match(/[0-9%.,]/g) || []).length;
  const numericRatio = meaningful.length ? numericCount / meaningful.length : 0;
  const pageChineseReadable = cjkCount >= 12 && cjkRatio >= 0.03;
  const minimumReadableChars = documentChineseReadable && pageChineseReadable ? 40 : 80;
  const textLayerReadable = meaningful.length >= minimumReadableChars
    && replacementRatio < 0.03
    && (!expectsChinese || documentChineseReadable || pageChineseReadable);
  const layoutSensitive = LAYOUT_SENSITIVE_PATTERN.test(text);
  const tableCandidate = layoutSensitive && (numericRatio >= 0.06 || /\|[^\n]+\|/u.test(text));
  return {
    page: Number(page.page || 0),
    textChars: meaningful.length,
    cjkCount,
    cjkRatio,
    replacementRatio,
    numericRatio,
    textLayerReadable,
    layoutSensitive,
    tableCandidate,
    needsLayoutReview: tableCandidate,
    requiresDocling: !textLayerReadable
  };
}

function buildProspectusOcrBatches(pageNumbers = [], batchSize = 12) {
  const sorted = Array.from(new Set(pageNumbers.map(Number).filter((page) => page > 0))).sort((left, right) => left - right);
  const size = Math.max(1, Math.floor(Number(batchSize) || 12));
  const batches = [];
  let run = [];
  for (const page of sorted) {
    if (run.length && page !== run[run.length - 1] + 1) {
      appendRunBatches(batches, run, size);
      run = [];
    }
    run.push(page);
  }
  appendRunBatches(batches, run, size);
  return batches.map((pages, index) => ({
    index,
    startPage: pages[0],
    endPage: pages[pages.length - 1],
    pageNumbers: pages
  }));
}

function selectProspectusDoclingTargetPages(pageQuality = [], { maxTablePages = 0 } = {}) {
  return planProspectusDoclingRouting(pageQuality, { maxTablePages }).targetPages;
}

function planProspectusDoclingRouting(pageQuality = [], {
  maxTablePages = 0,
  maxTrailingNonTextPages = 2,
  minimumReadablePages = 12
} = {}) {
  const skippedTrailingPages = selectIgnorableTrailingPages(pageQuality, {
    maxTrailingNonTextPages,
    minimumReadablePages
  });
  const skipped = new Set(skippedTrailingPages);
  const unreadable = pageQuality
    .filter((quality) => !quality.textLayerReadable && !skipped.has(quality.page))
    .map((quality) => quality.page);
  const tables = pageQuality
    .filter((quality) => quality.textLayerReadable && quality.tableCandidate && quality.page > 12)
    .sort((left, right) => right.numericRatio - left.numericRatio)
    .slice(0, Math.max(0, Math.floor(Number(maxTablePages) || 0)))
    .map((quality) => quality.page);
  return {
    targetPages: Array.from(new Set([...unreadable, ...tables])).sort((left, right) => left - right),
    skippedTrailingPages
  };
}

function selectIgnorableTrailingPages(pageQuality = [], {
  maxTrailingNonTextPages = 2,
  minimumReadablePages = 12
} = {}) {
  const ordered = [...pageQuality].sort((left, right) => Number(left.page || 0) - Number(right.page || 0));
  const readableCount = ordered.filter((quality) => quality.textLayerReadable).length;
  if (readableCount < Math.max(1, Number(minimumReadablePages) || 12)) return [];
  const limit = Math.max(0, Math.floor(Number(maxTrailingNonTextPages) || 0));
  const skipped = [];
  for (let index = ordered.length - 1; index >= 0 && skipped.length < limit; index -= 1) {
    const quality = ordered[index];
    if (!isIgnorableTrailingPage(quality)) break;
    skipped.unshift(Number(quality.page));
  }
  if (!skipped.length) return [];
  const precedingIndex = ordered.length - skipped.length - 1;
  if (precedingIndex < 0 || !ordered[precedingIndex]?.textLayerReadable) return [];
  return skipped;
}

function isIgnorableTrailingPage(quality = {}) {
  return quality.textLayerReadable === false
    && Number(quality.textChars || 0) < 40
    && !quality.layoutSensitive
    && !quality.tableCandidate;
}

function appendRunBatches(target, run, batchSize) {
  for (let index = 0; index < run.length; index += batchSize) {
    target.push(run.slice(index, index + batchSize));
  }
}

module.exports = {
  LAYOUT_SENSITIVE_PATTERN,
  inspectProspectusPageText,
  buildProspectusOcrBatches,
  planProspectusDoclingRouting,
  selectProspectusDoclingTargetPages
};
