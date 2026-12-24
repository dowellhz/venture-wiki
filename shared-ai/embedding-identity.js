"use strict";

function normalizeEmbeddingIdentity(identity) {
  if (!identity || typeof identity !== "object") return { provider: "legacy", model: "", dimensions: null };
  return {
    provider: String(identity.provider || "unknown"), model: String(identity.model || ""),
    dimensions: Number(identity.dimensions || 0) || null,
    ...(identity.revision ? { revision: String(identity.revision) } : {})
  };
}
function embeddingIdentityKey(identity = {}) {
  if (!identity.provider || identity.provider === "legacy") return "";
  return [identity.provider, identity.model, identity.dimensions, identity.revision]
    .filter(item => item !== null && item !== undefined && item !== "").join(":");
}
async function embedWithIdentity(service, texts, options = {}) {
  if (typeof service.embedTextsWithIdentity === "function") {
    const result = await service.embedTextsWithIdentity(texts, options);
    return { vectors: result.vectors, identity: normalizeEmbeddingIdentity(result.identity) };
  }
  const vectors = await service.embedTexts(texts, options);
  return { vectors, identity: normalizeEmbeddingIdentity(await service.resolveEmbeddingIdentity?.(options)) };
}
module.exports = { normalizeEmbeddingIdentity, embeddingIdentityKey, embedWithIdentity };
