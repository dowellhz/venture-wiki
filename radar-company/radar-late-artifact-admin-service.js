"use strict";
const { Result } = require("../shared/result.js");

function createRadarLateArtifactAdminService({ store } = {}) {
  async function read(payload = {}) {
    if (!store?.isEnabled?.() || typeof store.readLateRadarModelArtifact !== "function") {
      return Result.fail("迟到产物存储不可用", {
        code: "RADAR_LATE_ARTIFACT_UNAVAILABLE", retryable: false
      });
    }
    return store.readLateRadarModelArtifact({
      taskId: String(payload.taskId || ""),
      requestKey: String(payload.requestKey || "")
    });
  }
  return { read };
}

module.exports = { createRadarLateArtifactAdminService };
