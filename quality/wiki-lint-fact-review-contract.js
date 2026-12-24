"use strict";
const { Result } = require("../shared/result.js");
const FACT_REVIEW_DESIGN_VERSION = "wiki-lint-fact-review-v4";
const MAX_FACT_REVIEW_REQUEST_BYTES = 262144;
function checkFactReviewRequestSize(messages) {
  const bytes = Buffer.byteLength(JSON.stringify(messages), "utf8");
  return bytes <= MAX_FACT_REVIEW_REQUEST_BYTES ? Result.ok({ bytes })
    : Result.fail("事实审计输入超过单次请求上限，不能截断后宣告复审通过", { code: "FACT_AUDIT_INPUT_TOO_LARGE", bytes });
}
module.exports = { FACT_REVIEW_DESIGN_VERSION, MAX_FACT_REVIEW_REQUEST_BYTES, checkFactReviewRequestSize };
