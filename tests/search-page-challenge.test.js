"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { assertNoSearchChallenge, isChallengeTitle, isChallengeUrl } = require("../browser-search/search-page-challenge.js");

test("search challenge detector recognizes common browser blocks", async () => {
  assert.equal(isChallengeTitle("Attention Required! | Cloudflare"), true);
  assert.equal(isChallengeTitle("Startpage Blocked"), true);
  assert.equal(isChallengeTitle("OpenAI funding - Startpage Search Results"), false);
  assert.equal(isChallengeUrl("https://www.startpage.com/sp/captcha-block#details"), true);
  assert.equal(isChallengeUrl("https://example.com/research/challenge-response-paper"), false);
  await assert.rejects(
    () => assertNoSearchChallenge({ title: async () => "Captcha" }, "startpage"),
    (error) => error.code === "captcha" && error.retryable === false
  );
  await assert.doesNotReject(() => assertNoSearchChallenge({ title: async () => "Bing" }, "bing"));
  await assert.rejects(
    () => assertNoSearchChallenge({ title: async () => "Search", url: () => "https://www.startpage.com/sp/captcha-block" }, "startpage"),
    (error) => error.code === "captcha" && error.retryable === false
  );
});
