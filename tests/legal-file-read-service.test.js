"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createLegalFileReadService } = require("../legal-document/legal-file-read-service.js");

test("legal file reader returns display metadata and original bytes", async () => {
  const file = {
    id: "file_1",
    collectionId: "collection_1",
    filename: "contract.pdf",
    contentType: "application/pdf",
    originalPath: "/retained/contract.pdf"
  };
  const service = createLegalFileReadService({
    store: {
      getFile: async () => file,
      readFileContent: async () => ({ text: "合同正文" }),
      listChunks: async () => [{ id: "chunk_1" }],
      readOriginalFile: async () => ({ buffer: Buffer.from("pdf") })
    },
    getManageableCollection: async () => ({ id: "collection_1" })
  });

  const display = await service.getFileDisplay("file_1", { currentUser: { id: "user_1" } });
  assert.equal(display.display.type, "pdf");
  assert.equal(display.display.originalUrl, "/api/legal/files/file_1/original");
  assert.equal(display.chunks.length, 1);
  const original = await service.getOriginalFile("file_1", { currentUser: { id: "user_1" } });
  assert.equal(original.buffer.toString(), "pdf");
});

test("legal file reader preserves management checks and unsupported deletion", async () => {
  const file = { id: "file_1", collectionId: "collection_1" };
  let service = createLegalFileReadService({
    store: { getFile: async () => file },
    getManageableCollection: async () => null
  });
  assert.equal((await service.deleteFile("file_1")).status, 404);

  service = createLegalFileReadService({
    store: { getFile: async () => file },
    getManageableCollection: async () => ({ id: "collection_1" })
  });
  assert.equal((await service.deleteFile("file_1")).status, 501);
});
