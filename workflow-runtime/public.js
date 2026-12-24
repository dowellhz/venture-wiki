"use strict";

const {
  VECTOR_INDEX_JOB_TYPE,
  enqueueMaterialVectorIndexJob
} = require("./material-vector-index-job-contract.js");
const {
  ORIGIN_PRIORITY,
  buildCompanyIngestPayload,
  buildIngestIdempotencyKey,
  inferOrigin,
  normalizeIngestJobPayload,
  resolveIngestPriority
} = require("./ingest-job-protocol.js");

module.exports = {
  ORIGIN_PRIORITY,
  VECTOR_INDEX_JOB_TYPE,
  buildCompanyIngestPayload,
  buildIngestIdempotencyKey,
  enqueueMaterialVectorIndexJob,
  inferOrigin,
  normalizeIngestJobPayload,
  resolveIngestPriority
};
