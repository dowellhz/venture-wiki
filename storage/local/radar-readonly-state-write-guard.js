"use strict";

const { isDeepStrictEqual } = require("node:util");
const { localRadarWriteError } = require("../../radar-company/financing-radar-storage-capabilities.js");

function createRadarReadonlyStateWriteGuard({ isPostgresEnabled }) {
  return async function prepareStateWrite(state, { readCurrentState, skipAfterWrite = false }) {
    if (isPostgresEnabled()) {
      if (skipAfterWrite !== true) throw Object.assign(new Error(
        "Postgres 模式禁止文件整库业务写入；请使用领域 Repository，文件仅允许显式快照。"
      ), { code: "POSTGRES_FILE_BUSINESS_WRITE_DISABLED", retryable: false });
      return structuredClone(state);
    }
    // Capture before awaiting: a caller cannot change the checked projection
    // while the current file is being read or content is externalized.
    const captured = structuredClone(state);
    const current = await readCurrentState();
    if (!isDeepStrictEqual(captured?.financingRadar, current?.financingRadar)) {
      throw localRadarWriteError("full-state-write");
    }
    return captured;
  };
}

module.exports = { createRadarReadonlyStateWriteGuard };
