"use strict";

const {
  createPublicUrlPolicy,
  defaultResolveHostname,
  isPrivateAddress
} = require("../shared/public-url-policy.js");

async function assertSafePublicUrl(value, {
  resolveHostname = defaultResolveHostname,
  timeoutMs = 30000
} = {}) {
  const policy = createPublicUrlPolicy({
    resolveHostname,
    dnsTimeoutMs: timeoutMs
  });
  return policy.validate(value, { timeoutMs });
}

module.exports = {
  assertSafePublicUrl,
  defaultResolveHostname,
  isPrivateAddress
};
