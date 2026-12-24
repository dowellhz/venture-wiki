"use strict";

const { inflateRawSync } = require("node:zlib");

const { normalizeOfficePackageLimits } = require("../../shared/resource-limit-contracts.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");

function unzipEntries(buffer, { limits, signal, inflate = inflateRawSync } = {}) {
  throwIfAborted(signal);
  const budget = normalizeOfficePackageLimits(limits);
  if (!Buffer.isBuffer(buffer)) throw new TypeError("Office ZIP input must be a Buffer");
  checkLimit(buffer.length, budget.inputBytes, "inputBytes");
  const records = readRecords(buffer, budget, signal);
  const entries = new Map();
  let total = 0;
  for (const record of records) {
    throwIfAborted(signal);
    if (record.name.endsWith("/")) continue;
    const compressed = buffer.subarray(record.dataOffset, record.dataOffset + record.compressedSize);
    const maxOutputLength = Math.max(1, Math.min(budget.entryBytes, budget.totalBytes - total, record.uncompressedSize));
    let value;
    try {
      value = record.method === 0 ? Buffer.from(compressed) : inflate(compressed, { maxOutputLength });
    } catch (error) {
      if (error.code === "ERR_BUFFER_TOO_LARGE") throw packageError("OFFICE_PACKAGE_LIMIT_EXCEEDED", "Office ZIP 实际解压大小超过声明或资源上限");
      throw error;
    }
    if (value.length !== record.uncompressedSize) throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 解压大小与目录不一致");
    checkLimit(value.length, budget.entryBytes, "entryBytes");
    total += value.length;
    checkLimit(total, budget.totalBytes, "totalBytes");
    entries.set(record.name, value);
  }
  return entries;
}

function readRecords(buffer, limits, signal) {
  const endRecord = findEndOfCentralDirectory(buffer);
  if (endRecord < 0) throw packageError("OFFICE_PACKAGE_INVALID", "不是有效的 Office Open XML/ZIP 文件");
  const count = buffer.readUInt16LE(endRecord + 10);
  if (buffer.readUInt32LE(endRecord + 4) !== 0 || buffer.readUInt16LE(endRecord + 8) !== count || count === 0xffff) {
    throw packageError("OFFICE_PACKAGE_UNSUPPORTED", "Office ZIP 不支持多卷或 ZIP64");
  }
  checkLimit(count, limits.entries, "entries");
  const size = buffer.readUInt32LE(endRecord + 12);
  const start = buffer.readUInt32LE(endRecord + 16);
  requireRange(start, size, endRecord);
  const end = start + size;
  const records = [], names = new Set();
  let offset = start, total = 0;
  while (offset < end) {
    throwIfAborted(signal);
    checkLimit(records.length + 1, limits.entries, "entries");
    requireRange(offset, 46, end);
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 中央目录损坏");
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10);
    if ((flags & 1) || ![0, 8].includes(method)) throw packageError("OFFICE_PACKAGE_UNSUPPORTED", "Office ZIP 加密或压缩方式不支持");
    const compressedSize = buffer.readUInt32LE(offset + 20), uncompressedSize = buffer.readUInt32LE(offset + 24);
    checkLimit(uncompressedSize, limits.entryBytes, "entryBytes");
    total += uncompressedSize;
    checkLimit(total, limits.totalBytes, "totalBytes");
    const nameLength = buffer.readUInt16LE(offset + 28);
    const recordSize = 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    requireRange(offset, recordSize, end);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    if (!name || names.has(name)) throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 条目名称为空或重复");
    names.add(name);
    const localOffset = buffer.readUInt32LE(offset + 42);
    requireRange(localOffset, 30, start);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50 || buffer.readUInt16LE(localOffset + 8) !== method) {
      throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 本地头不匹配");
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const dataOffset = localOffset + 30 + localNameLength + buffer.readUInt16LE(localOffset + 28);
    requireRange(localOffset + 30, dataOffset - localOffset - 30, start);
    if (buffer.toString("utf8", localOffset + 30, localOffset + 30 + localNameLength) !== name) {
      throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 本地名称不匹配");
    }
    requireRange(dataOffset, compressedSize, start);
    if (method === 0 && compressedSize !== uncompressedSize) throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 存储大小不匹配");
    records.push({ name, method, compressedSize, uncompressedSize, dataOffset });
    offset += recordSize;
  }
  if (records.length !== count) throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 条目数量不匹配");
  return records;
}

function requireRange(offset, size, end) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > end) {
    throw packageError("OFFICE_PACKAGE_INVALID", "Office ZIP 数据范围越界");
  }
}
function checkLimit(value, limit, field) {
  if (value > limit) throw packageError("OFFICE_PACKAGE_LIMIT_EXCEEDED", `Office ZIP ${field} 超过限制：${value}/${limit}`);
}
function packageError(code, message) { return Object.assign(new Error(message), { code }); }
function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50 && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) return offset;
  }
  return -1;
}

function decodeXmlEntities(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractOfficeParagraphText(xml, prefix) {
  const tokens = prefix === "w"
    ? /<w:(tab|br)\s*\/>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g
    : /<a:(tab|br)\s*\/>|<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g;
  return Array.from(String(xml || "").matchAll(tokens), ([, tag, text]) =>
    tag === "tab" ? "\t" : tag === "br" ? "\n" : decodeXmlEntities(text)).join("");
}

module.exports = {
  extractOfficeParagraphText,
  decodeXmlEntities,
  unzipEntries
};
