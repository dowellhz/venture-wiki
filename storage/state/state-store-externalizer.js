const { externalizeEntryContent } = require("../../entry/entry-content-store.js");

async function externalizeStateContent({
  state,
  sourceContentStore = null,
  entryContentStore = null,
  sourceContentInlineMaxChars = 2000
} = {}) {
  const withEntries = entryContentStore?.writeContent
    ? await externalizeEntryRecords(state, entryContentStore)
    : state;
  if (!sourceContentStore?.writeContent) return withEntries;
  return externalizeSourceContent(withEntries, sourceContentStore, sourceContentInlineMaxChars);
}

async function externalizeSourceContent(state, sourceContentStore, inlineMaxChars) {
  const maxChars = Math.max(500, Number(inlineMaxChars) || 2000);
  return {
    ...state,
    sources: await Promise.all((state.sources || []).map((source) => externalizeSourceRecord(source, sourceContentStore, maxChars)))
  };
}

async function externalizeEntryRecords(state, entryContentStore) {
  return {
    ...state,
    entries: await Promise.all((state.entries || []).map((entry) => externalizeEntryContent(entry, entryContentStore)))
  };
}

async function externalizeSourceRecord(source, sourceContentStore, inlineMaxChars) {
  if (!source || typeof source !== "object") return source;
  const sourceId = source.id || source.sourceFingerprint || source.title || "unknown-source";
  const next = { ...source };
  await externalizeTextField(next, {
    sourceContentStore,
    sourceId,
    field: "parsedText",
    refField: "parsedTextRef",
    bytesField: "parsedTextBytes",
    path: "parsedText.txt",
    inlineMaxChars
  });
  await externalizeTextField(next, {
    sourceContentStore,
    sourceId,
    field: "extractedMarkdown",
    refField: "extractedMarkdownRef",
    bytesField: "extractedMarkdownBytes",
    path: "extractedMarkdown.md",
    inlineMaxChars
  });
  if (Array.isArray(next.publicPages)) {
    next.publicPages = await Promise.all(next.publicPages.map((page, index) => externalizePublicPage(page, {
      sourceContentStore,
      sourceId,
      index,
      inlineMaxChars
    })));
  }
  return next;
}

async function externalizePublicPage(page, options) {
  if (!page || typeof page !== "object") return page;
  const next = { ...page };
  const pageKey = `public-pages/page-${String(options.index + 1).padStart(2, "0")}`;
  await externalizeTextField(next, {
    ...options,
    field: "rawText",
    refField: "rawTextRef",
    bytesField: "rawTextBytes",
    path: `${pageKey}/rawText.txt`
  });
  await externalizeTextField(next, {
    ...options,
    field: "rawMarkdown",
    refField: "rawMarkdownRef",
    bytesField: "rawMarkdownBytes",
    path: `${pageKey}/rawMarkdown.md`
  });
  return next;
}

async function externalizeTextField(record, options) {
  const value = String(record[options.field] || "");
  if (!value || value.length <= options.inlineMaxChars) return;
  const storage = await options.sourceContentStore.writeContent(options.sourceId, options.path, value);
  record[options.field] = value.slice(0, options.inlineMaxChars);
  record[options.refField] = storage.ref;
  record[options.bytesField] = storage.bytes;
  record[`${options.field}Truncated`] = true;
}

module.exports = { externalizeStateContent };
