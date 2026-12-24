"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalCitationService, quoteMatchesChunk } = require("../legal-document/legal-citation-service.js");

test("legal citation service validates quotes against retrieved chunks", () => {
  const service = createLegalCitationService();
  const hits = [{
    id: "chunk_1",
    fileId: "file_1",
    text: "未经出租人书面同意，承租人不得转让合同权益。",
    quote: "承租人不得转让合同权益",
    locator: { type: "line-range", lineStart: 2, lineEnd: 2 },
    file: { name: "合同.txt" }
  }];

  const citations = service.buildCitationsFromHits(hits);

  assert.equal(citations.length, 1);
  assert.equal(citations[0].chunkId, "chunk_1");
  assert.equal(citations[0].locator.lineStart, 2);
  assert.equal(quoteMatchesChunk("不得转让合同权益", hits[0].text), true);
  assert.equal(quoteMatchesChunk("完全无关内容", hits[0].text), false);
});
