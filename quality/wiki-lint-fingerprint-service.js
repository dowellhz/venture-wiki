const { stableHash } = require("./wiki-lint-hash-utils.js");

const WIKI_LINT_RULESET_VERSION = "wiki-lint-ruleset:v3";

function computeLintContentFingerprint(state, { relationRevision = "" } = {}) {
  const hash = require("node:crypto").createHash("sha1");
  updateHashJson(hash, WIKI_LINT_RULESET_VERSION);
  updateHashJson(hash, "entries");
  for (const entry of state.entries || []) {
    const entryHash = entry.lintContentHash || entry.contentHash || "";
    updateHashJson(hash, entryHash ? {
      id: entry.id,
      title: entry.title,
      type: entry.type,
      updatedAt: entry.updatedAt || "",
      contentHash: entryHash,
      sourceIds: entry.sourceIds || [],
      citations: entry.citations || {}
    } : {
      id: entry.id,
      title: entry.title,
      type: entry.type,
      updatedAt: entry.updatedAt || "",
      summary: textFingerprint(entry.summary || ""),
      companyIntro: textFingerprint(entry.companyIntro || ""),
      sections: objectTextFingerprint(entry.sections || {}),
      sourceIds: entry.sourceIds || [],
      citations: entry.citations || {}
    });
  }
  updateHashJson(hash, "sources");
  for (const source of state.sources || []) {
    const sourceHash = source.lintContentHash || source.contentHash || "";
    updateHashJson(hash, sourceHash ? {
      id: source.id,
      title: source.title,
      path: source.path || "",
      originalPath: source.originalPath || "",
      sourceFingerprint: source.sourceFingerprint || "",
      contentHash: sourceHash,
      usedBy: source.usedBy || [],
      ignoredForIngest: Boolean(source.ignoredForIngest)
    } : {
      id: source.id,
      title: source.title,
      path: source.path || "",
      originalPath: source.originalPath || "",
      sourceFingerprint: source.sourceFingerprint || "",
      parsedText: textFingerprint(source.parsedText || ""),
      summary: textFingerprint(source.summary || ""),
      publicPages: (source.publicPages || []).map((page) => ({
        url: page.url || "",
        rawText: textFingerprint(page.rawText || ""),
        rawMarkdown: textFingerprint(page.rawMarkdown || "")
      })),
      usedBy: source.usedBy || [],
      ignoredForIngest: Boolean(source.ignoredForIngest)
    });
  }
  updateHashJson(hash, { relationRevision: String(relationRevision || "") });
  return hash.digest("hex");
}

function updateHashJson(hash, value) {
  hash.update(JSON.stringify(value));
  hash.update("\n");
}

function objectTextFingerprint(value = {}) {
  return Object.fromEntries(Object.entries(value || {}).map(([key, text]) => [key, textFingerprint(text)]));
}

function textFingerprint(value) {
  const text = String(value || "");
  return {
    bytes: Buffer.byteLength(text),
    hash: stableHash(text)
  };
}

module.exports = {
  computeLintContentFingerprint,
  textFingerprint,
  objectTextFingerprint
};
