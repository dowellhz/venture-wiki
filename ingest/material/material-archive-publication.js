"use strict";
const path = require("node:path");
const { Result } = require("../../shared/result.js");

function createPreparedArchivePublisher({ rootDir, fileSystem, verify }) {
  return async function publishPreparedArchive(prepared, { assertActive = () => {} } = {}) {
    try {
      const target = prepared?.source?.archivePath;
      const relative = typeof target === "string" ? path.relative(path.resolve(rootDir), path.resolve(target)) : "";
      if (prepared?.version !== 1 || !relative || relative === ".." || relative.startsWith(`..${path.sep}`)
        || path.isAbsolute(relative) || prepared.pendingPath !== path.join(path.dirname(target), `.pending-${path.basename(target)}`)) {
        return Result.fail("归档发布回执路径无效", { code: "ARCHIVE_PREPARED_INVALID" });
      }
      assertActive();
      const confirmPublished = () => verify({ source: prepared.source });
      try {
        await fileSystem.lstat(target);
        return await confirmPublished();
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const pending = await verify({ source: prepared.source, readPath: prepared.pendingPath });
      // Another owner may have renamed the same prepared generation during verification.
      if (!pending?.ok) {
        const published = await confirmPublished();
        return published?.ok ? published : pending;
      }
      assertActive();
      try {
        await fileSystem.rename(prepared.pendingPath, target);
      } catch (error) {
        const published = await confirmPublished();
        if (!published?.ok) throw error;
      }
      return await confirmPublished();
    } catch (error) {
      return Result.fail(error, { code: error.code || "ARCHIVE_PUBLICATION_UNCONFIRMED" });
    }
  };
}
module.exports = { createPreparedArchivePublisher };
