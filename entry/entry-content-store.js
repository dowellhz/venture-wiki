"use strict";
const { createImmutableTextContentStore } = require("../storage/content/immutable-text-content-store.js");
function createEntryContentStore(options) {
  return createImmutableTextContentStore({ ...options, objectKind: "entries" });
}

async function externalizeEntryContent(entry, entryContentStore, inlineMaxChars = 4000) {
  if (!entry || typeof entry !== "object" || !entryContentStore?.writeContent) return entry;
  const next = { ...entry };
  if (shouldExternalizeCompanyIntro(next, inlineMaxChars)) {
    const storage = await entryContentStore.writeContent(next.id, "companyIntro.md", next.companyIntro);
    next.companyIntroRef = storage.ref;
    next.companyIntroBytes = storage.bytes;
    next.companyIntroPreview = String(next.companyIntro || "").slice(0, Math.max(500, inlineMaxChars));
    delete next.companyIntro;
  }
  return next;
}

async function hydrateEntryContent(entry, entryContentStore) {
  if (!entry || typeof entry !== "object" || !entryContentStore?.readContent) return entry;
  const next = { ...entry };
  const ref = String(next.companyIntroRef || "").trim();
  if (!ref || String(next.companyIntro || "").trim()) return next;
  try {
    next.companyIntro = await entryContentStore.readContent(ref);
    next.companyIntroHydrated = true;
  } catch (error) {
    next.companyIntro = next.companyIntroPreview || "";
    next.companyIntroHydrateError = error?.message || String(error || "");
  }
  return next;
}

function shouldExternalizeCompanyIntro(entry, inlineMaxChars) {
  if (!isMarkdownReportEntry(entry)) return false;
  const text = String(entry.companyIntro || "");
  return text.length > Math.max(500, Number(inlineMaxChars) || 4000);
}

function isMarkdownReportEntry(entry = {}) {
  const renderMode = String(entry?.renderMode || "").trim();
  return ["行业", "速递"].includes(entry?.type) && (!renderMode || renderMode === "markdown");
}

module.exports = {
  createEntryContentStore,
  externalizeEntryContent,
  hydrateEntryContent
};
