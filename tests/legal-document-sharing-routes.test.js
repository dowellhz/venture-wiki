"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalDocumentRoutes } = require("../legal-document/routes.js");
const { createMockResponse, parseJsonBody } = require("./helpers/http.js");
const { json } = require("../shared/http-utils.js");

function createTestbed() {
  let body = {};
  const routes = createLegalDocumentRoutes({
    json,
    logApi: () => {},
    readBodyJson: async () => body
  });

  return async function request(method, pathname, nextBody = {}, context = {}) {
    body = nextBody;
    const res = createMockResponse();
    await routes.handle({ method }, res, new URL(pathname, "http://localhost"), context);
    return { statusCode: res.statusCode, payload: parseJsonBody(res) };
  };
}

test("shared legal collections allow reads and QA while restricting library writes", async () => {
  const request = createTestbed();
  const alice = { currentUser: { username: "alice" } };
  const bob = { currentUser: { username: "bob" } };
  const admin = { currentUser: { username: "admin" } };

  const created = await request("POST", "/api/legal/collections", { name: "团队法律资料" }, alice);
  const collectionId = created.payload.collection.id;
  assert.equal(created.payload.collection.visibility, "private");
  assert.equal(created.payload.collection.canManage, true);

  const privateList = await request("GET", "/api/legal/collections", {}, bob);
  assert.equal(privateList.payload.collections.length, 0);

  const shared = await request("PATCH", `/api/legal/collections/${collectionId}`, { visibility: "shared" }, alice);
  assert.equal(shared.payload.collection.visibility, "shared");

  const sharedList = await request("GET", "/api/legal/collections", {}, bob);
  assert.equal(sharedList.payload.collections.length, 1);
  assert.equal(sharedList.payload.collections[0].canManage, false);

  const forbiddenUpload = await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "bob.txt",
    dataBase64: Buffer.from("not allowed").toString("base64")
  }, bob);
  assert.equal(forbiddenUpload.statusCode, 404);

  const ownerUpload = await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "rules.txt",
    contentType: "text/plain",
    dataBase64: Buffer.from("第一条 团队成员可以查阅本规则。").toString("base64")
  }, alice);
  assert.equal(ownerUpload.payload.ok, true);

  const bobQuestion = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "团队成员可以做什么？"
  }, bob);
  assert.equal(bobQuestion.payload.ok, true);

  const aliceSessions = await request("GET", `/api/legal/collections/${collectionId}/sessions`, {}, alice);
  const bobSessions = await request("GET", `/api/legal/collections/${collectionId}/sessions`, {}, bob);
  assert.equal(aliceSessions.payload.sessions.length, 0);
  assert.equal(bobSessions.payload.sessions.length, 1);

  const forbiddenDelete = await request("DELETE", `/api/legal/files/${ownerUpload.payload.file.id}`, {}, bob);
  assert.equal(forbiddenDelete.statusCode, 404);

  const privateAgain = await request("PATCH", `/api/legal/collections/${collectionId}`, { visibility: "private" }, admin);
  assert.equal(privateAgain.payload.collection.visibility, "private");
  const hiddenAgain = await request("GET", "/api/legal/collections", {}, bob);
  assert.equal(hiddenAgain.payload.collections.length, 0);
});
