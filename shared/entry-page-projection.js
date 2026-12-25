"use strict";

// Only the reader-facing response is projected. Keep the stored entry intact for editing and audit.
function projectCompanyEntryForPage(entry) {
  const { companyProfile, claims, ...page } = entry;
  if (Array.isArray(page.fieldEvidence)) {
    page.fieldEvidence = page.fieldEvidence.map((field) => {
      if (!Array.isArray(field?.sources)) return field;
      const sources = field.sources.map((source) => {
        if (!source?.originalExcerpt || !String(source.quote || "").trim()) return source;
        const { originalExcerpt, ...citation } = source;
        return citation;
      });
      return { ...field, sources };
    });
  }
  return page;
}

module.exports = { projectCompanyEntryForPage };
