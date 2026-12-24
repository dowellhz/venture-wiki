"use strict";

const { SEARCH_ENGINE_ERROR_CODES, SearchEngineError } = require("./search-engine-error.js");

async function assertNoSearchChallenge(page, engine) {
  if (typeof page?.title !== "function") return;
  const title = String(await page.title().catch(() => "")).trim();
  const url = typeof page?.url === "function" ? String(page.url() || "") : "";
  if (!isChallengeTitle(title) && !isChallengeUrl(url)) return;
  throw new SearchEngineError(
    SEARCH_ENGINE_ERROR_CODES.CAPTCHA,
    `${engine} returned a challenge page (${title || "unknown title"})`,
    { engine, retryable: false }
  );
}

function isChallengeTitle(value) {
  return /captcha|\bblocked\b|connection (?:has been )?suspended|attention required|just a moment|verify (you are|that you are) human|unusual traffic/i.test(String(value || ""));
}

function isChallengeUrl(value) {
  return /\/(?:captcha(?:-block)?|challenge)(?:[/?#]|$)/i.test(String(value || ""));
}

module.exports = { assertNoSearchChallenge, isChallengeTitle, isChallengeUrl };
