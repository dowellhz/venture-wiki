"use strict";

function radarScanTaskId(jobId) {
  return typeof jobId === "string" && jobId && jobId === jobId.trim()
    ? `financing-radar-scan:v1:${jobId}` : "";
}

module.exports = { radarScanTaskId };
