"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMessageClaimService
} = require("../connectors/feishu/message-claim-service.js");

test("Feishu message claims accept an id once and let id-less events pass", () => {
  const values = new Map();
  const service = createMessageClaimService({ cache: values });

  assert.equal(service.claim("message-1"), true);
  assert.equal(service.claim("message-1"), false);
  assert.equal(service.claim(""), true);
});
