"use strict";
const { open } = require("node:fs/promises");
const { constants } = require("node:fs");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");

async function readBoundedFile(filePath, maxBytes, { openFile = open, signal } = {}) {
  throwIfAborted(signal);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 128 * 1024 * 1024) throw failure("FILE_READ_LIMIT_INVALID", "文件读取限额无效");
  const handle = await openFile(filePath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    throwIfAborted(signal);
    const stat = await handle.stat();
    throwIfAborted(signal);
    if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 0) throw failure("FILE_READ_INVALID_TYPE", "文件类型或大小超出预期");
    if (stat.size > maxBytes) throw failure("FILE_READ_LIMIT_EXCEEDED", "文件大小超出预期");
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      throwIfAborted(signal);
      const length = Math.min(bytes.length - offset, 64 * 1024);
      const { bytesRead } = await handle.read(bytes, offset, length, offset);
      throwIfAborted(signal);
      if (!Number.isSafeInteger(bytesRead) || bytesRead < 0 || bytesRead > length) throw failure("FILE_READ_INVALID_RESULT", "文件读取字节数无效");
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > stat.size) throw failure("FILE_READ_CHANGED", "文件读取时增长");
    return bytes.subarray(0, offset);
  } finally { await handle.close(); }
}
function failure(code, message) { return Object.assign(new Error(message), { code }); }
module.exports = { readBoundedFile };
