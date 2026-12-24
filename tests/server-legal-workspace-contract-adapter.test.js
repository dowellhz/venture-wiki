"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createLegalWorkspaceContractAdapter
} = require("../server/server-legal-workspace-contract-adapter.js");

test("Legal Workspace adapter preserves route service shape and auth context", async () => {
  const calls = [];
  const context = { currentUser: { username: "legal-admin" } };
  const service = createLegalWorkspaceContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return { ok: true };
      }
    }
  });

  await service.listCollections(context);
  await service.createCollection({ name: "交易文件" }, context);
  await service.addFile("collection_1", { filename: "contract.pdf" }, context);
  await service.answerQuestion("collection_1", { question: "违约责任？" }, context);
  await service.getOriginalFile("file_1", context);
  await service.addSessionMessage("session_1", { content: "补充问题" }, context);
  await service.getCitationLocator("file_1", "2", context);
  await service.exportMessagePdf("message_1", context);

  assert.deepEqual(calls, [
    request("query", "retrieval.legal.collections", {}, context),
    request("command", "retrieval.legal.collection.create", { input: { name: "交易文件" } }, context),
    request("command", "retrieval.legal.collection.add-file", {
      collectionId: "collection_1", input: { filename: "contract.pdf" }
    }, context),
    request("command", "retrieval.legal.collection.answer", {
      collectionId: "collection_1", input: { question: "违约责任？" }
    }, context),
    request("query", "retrieval.legal.file.original", { fileId: "file_1" }, context),
    request("command", "retrieval.legal.session.add-message", {
      sessionId: "session_1", input: { content: "补充问题" }
    }, context),
    request("query", "retrieval.legal.citation.locator", {
      fileId: "file_1", pageNumber: "2"
    }, context),
    request("query", "retrieval.legal.message.export-pdf", { messageId: "message_1" }, context)
  ]);
});

test("Legal Workspace adapter requires an application module catalog", () => {
  assert.throws(() => createLegalWorkspaceContractAdapter(), /application module catalog is required/);
});

function request(kind, name, message, context) {
  return { kind, name, version: 1, message, context };
}
