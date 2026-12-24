"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { deflateRawSync } = require("node:zlib");
const {
  decodeXmlEntities,
  unzipEntries
} = require("../ingest/material/office-open-xml-package.js");

test("office package reader extracts stored ZIP entries and XML entities", () => {
  const archive = createStoredZip([
    ["ppt/slides/slide1.xml", Buffer.from("<a:t>收入 &amp; 客户</a:t>")],
    ["ppt/media/logo.png", Buffer.from("png")]
  ]);
  const entries = unzipEntries(archive);

  assert.equal(entries.get("ppt/slides/slide1.xml").toString("utf8"), "<a:t>收入 &amp; 客户</a:t>");
  assert.equal(entries.get("ppt/media/logo.png").toString("utf8"), "png");
  assert.equal(decodeXmlEntities("&lt;&gt;&quot;&apos;&amp;"), "<>\"'&");
  assert.throws(() => unzipEntries(Buffer.from("not-a-zip")), /不是有效的 Office Open XML/);
});

function createStoredZip(values) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const [name, content, settings = {}] of values) {
    const nameBuffer = Buffer.from(name);
    const raw = Buffer.from(content);
    const data = settings.deflate ? deflateRawSync(raw) : raw;
    const declared = settings.declared ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(settings.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    localParts.push(local, nameBuffer, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(settings.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, nameBuffer);
    localOffset += local.length + nameBuffer.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(values.length, 8);
  eocd.writeUInt16LE(values.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}


test("Office ZIP checks input, count, entry and aggregate limits before inflating", () => {
  const archive = createStoredZip([["a", "1234", {deflate: true}], ["b", "5678", {deflate: true}]]);
  for (const limits of [{inputBytes: 1}, {entries: 1}, {entryBytes: 3}, {entryBytes: 4, totalBytes: 7}]) {
    assert.throws(() => unzipEntries(archive, {limits, inflate: () => assert.fail("must reject before inflate")}), {code: "OFFICE_PACKAGE_LIMIT_EXCEEDED"});
  }
  assert.equal(unzipEntries(archive, {limits: {entryBytes: 4, totalBytes: 8}}).size, 2);
});

test("Office ZIP bounds actual inflation even when declared size is forged", () => {
  const archive = createStoredZip([["word/document.xml", Buffer.alloc(1024 * 1024, 65), {deflate: true, declared: 1}]]);
  assert.throws(() => unzipEntries(archive), {code: "OFFICE_PACKAGE_LIMIT_EXCEEDED"});
  const valid = createStoredZip([["word/document.xml", "body", {deflate: true}]]);
  assert.equal(unzipEntries(valid).get("word/document.xml").toString(), "body");
});

test("Office ZIP rejects truncated directories, invalid offsets, duplicate names and false counts", () => {
  const archive = createStoredZip([["a", "body"]]);
  const offset = archive.readUInt32LE(archive.length - 6);
  const badOffset = Buffer.from(archive); badOffset.writeUInt32LE(0xffffffff, offset + 42);
  const badCount = Buffer.from(archive); badCount.writeUInt16LE(2, badCount.length - 14); badCount.writeUInt16LE(2, badCount.length - 12);
  for (const broken of [archive.subarray(0, archive.length - 1), badOffset, badCount, createStoredZip([["a", "one"], ["a", "two"]])]) {
    assert.throws(() => unzipEntries(broken), {code: "OFFICE_PACKAGE_INVALID"});
  }
});
