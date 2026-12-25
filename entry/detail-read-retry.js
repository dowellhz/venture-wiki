"use strict";

const { withRetry } = require("../shared/retry.js");

// Only retry a read that could not get a connection. Never replay a whole detail request.
const readDetailPart = withRetry((read) => read(), {
  maxAttempts: 2,
  baseDelayMs: 80,
  shouldRetry: (error) => error?.postgresFailure === "acquire_timeout"
});

module.exports = { readDetailPart };
