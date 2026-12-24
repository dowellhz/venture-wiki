"use strict";

const { buildLegalAnswerReviewInstructions } = require("./legal-answer-instructions.js");

function createLegalAnswerQualityGateService({ legalModelAnswerer = null } = {}) {
  async function review({ question = "", answer = "", citations = [], contexts = [], answerMode = "file" } = {}) {
    if (!legalModelAnswerer?.reviewAnswer || legalModelAnswerer.isAvailable?.() === false) {
      return { status: "skipped", answer, citations, issues: [] };
    }
    try {
      const result = await legalModelAnswerer.reviewAnswer({
        question,
        answer,
        citations,
        contexts,
        answerMode,
        instructions: buildLegalAnswerReviewInstructions()
      });
      return normalizeReviewResult(result, { answer, citations });
    } catch (error) {
      return {
        status: "failed",
        answer,
        citations,
        issues: [],
        error: error.message || String(error)
      };
    }
  }

  return { review };
}

function normalizeReviewResult(result = {}, fallback = {}) {
  const issues = Array.isArray(result.issues)
    ? result.issues.map((issue) => String(issue || "").trim()).filter(Boolean).slice(0, 8)
    : [];
  const answer = String(result.answer || "").trim();
  const citations = Array.isArray(result.citations) ? result.citations : fallback.citations;
  if (!answer) return { status: "invalid", answer: fallback.answer, citations: fallback.citations, issues };
  return {
    status: result.pass === true ? "passed" : "revised",
    answer,
    citations,
    issues
  };
}

module.exports = { createLegalAnswerQualityGateService, normalizeReviewResult };
