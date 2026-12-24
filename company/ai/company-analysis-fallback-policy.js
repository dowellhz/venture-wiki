"use strict";

function markUnverifiedCompanyFallback(result = {}, reason = "model_unavailable") {
  if (String(result.type || "").trim() !== "公司") return result;
  return {
    ...result,
    generationState: {
      ...(result.generationState || {}),
      status: "incomplete",
      semanticFallback: true,
      retryable: true,
      reason
    }
  };
}

module.exports = {
  markUnverifiedCompanyFallback
};
