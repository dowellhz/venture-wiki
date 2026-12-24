"use strict";

const fileSystem = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { readBoundedFile } = require("../shared/bounded-file-reader.js");

const CURSOR_VERSION = 1;
const MAX_CURSOR_BYTES = 8 * 1024;
const MAX_OFFSET = 100_000_000;

function createSourceRetentionScanCursorStore({ cursorPath, fileSystem: fs = fileSystem, readBytes = readBoundedFile,
  now = Date.now, newId = randomUUID } = {}) {
  if (!cursorPath) throw new Error("来源恢复扫描游标路径未配置");

  async function read() {
    let bytes;
    try { bytes = await readBytes(cursorPath, MAX_CURSOR_BYTES); }
    catch (error) {
      if (error?.code === "ENOENT") return { version: CURSOR_VERSION, offset: 0, cycles: 0 };
      throw error;
    }
    const cursor = JSON.parse(bytes.toString("utf8"));
    if (cursor?.version !== CURSOR_VERSION || !Number.isSafeInteger(cursor.offset)
      || cursor.offset < 0 || cursor.offset > MAX_OFFSET || !Number.isSafeInteger(cursor.cycles)
      || cursor.cycles < 0 || cursor.cycles > MAX_OFFSET) throw new Error("来源恢复扫描游标无效");
    return cursor;
  }

  async function commit({ offset, cycles }) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_OFFSET
      || !Number.isSafeInteger(cycles) || cycles < 0 || cycles > MAX_OFFSET) {
      throw new Error("来源恢复扫描游标提交参数无效");
    }
    await fs.mkdir(path.dirname(cursorPath), { recursive: true });
    const temporary = `${cursorPath}.pending-${newId()}`;
    const cursor = { version: CURSOR_VERSION, offset, cycles, updatedAt: new Date(now()).toISOString() };
    let failure;
    try {
      await fs.writeFile(temporary, JSON.stringify(cursor), { flag: "wx", flush: true });
      await fs.rename(temporary, cursorPath);
    } catch (error) { failure = error; }
    try { await fs.unlink(temporary); }
    catch (error) { if (error?.code !== "ENOENT" && !failure) failure = error; }
    if (failure) throw failure;
    return cursor;
  }

  return { read, commit };
}

module.exports = { createSourceRetentionScanCursorStore };
