async function hydrateSourceContent(source, sourceContentStore) {
  if (!source || typeof source !== "object" || !sourceContentStore?.readContent) return source;
  const next = { ...source };
  await hydrateTextField(next, sourceContentStore, "parsedText", "parsedTextRef");
  await hydrateTextField(next, sourceContentStore, "extractedMarkdown", "extractedMarkdownRef");
  if (Array.isArray(next.publicPages)) {
    next.publicPages = await Promise.all(next.publicPages.map((page) => hydratePublicPageContent(page, sourceContentStore)));
  }
  return next;
}

async function hydrateSourcesContent(sources = [], sourceContentStore) {
  return Promise.all((sources || []).map((source) => hydrateSourceContent(source, sourceContentStore)));
}

async function hydratePublicPageContent(page, sourceContentStore) {
  if (!page || typeof page !== "object") return page;
  const next = { ...page };
  await hydrateTextField(next, sourceContentStore, "rawText", "rawTextRef");
  await hydrateTextField(next, sourceContentStore, "rawMarkdown", "rawMarkdownRef");
  return next;
}

async function hydrateTextField(record, sourceContentStore, field, refField) {
  const ref = String(record?.[refField] || "").trim();
  if (!ref) return;
  try {
    record[field] = await sourceContentStore.readContent(ref);
    record[`${field}Hydrated`] = true;
  } catch (error) {
    record[`${field}HydrateError`] = error?.message || String(error || "");
  }
}

module.exports = {
  hydrateSourceContent,
  hydrateSourcesContent
};
