"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalDocumentRoutes } = require("../legal-document/routes.js");
const { createMockResponse, parseJsonBody } = require("./helpers/http.js");
const { json } = require("../shared/http-utils.js");

function createTestbed(routeDeps = {}) {
  let body = {};
  const routes = createLegalDocumentRoutes({
    json,
    logApi: () => {},
    readBodyJson: async () => body,
    ...routeDeps
  });

  async function request(method, pathname, nextBody = {}, context = { currentUser: { username: "tester" } }) {
    body = nextBody;
    const res = createMockResponse();
    const handled = await routes.handle({ method }, res, new URL(pathname, "http://localhost"), context);
    return { handled, statusCode: res.statusCode, payload: parseJsonBody(res) };
  }

  async function rawRequest(method, pathname, nextBody = {}, context = { currentUser: { username: "tester" } }) {
    body = nextBody;
    const res = createMockResponse();
    const handled = await routes.handle({ method }, res, new URL(pathname, "http://localhost"), context);
    return { handled, res };
  }

  return { request, rawRequest };
}

test("legal document routes retrieve with hidden rewritten legal query", async () => {
  const { request } = createTestbed({
    queryRewriteService: {
      rewrite: async ({ question, files }) => {
        assert.equal(question, "能转吗？");
        assert.equal(files[0].jurisdiction, "us");
        return {
          query: "tenant assign lease rights landlord consent",
          status: "rewritten",
          engine: "test-rewriter",
          jurisdictionCounts: { cn: 0, us: 1 }
        };
      }
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "US lease review" });
  const collectionId = created.payload.collection.id;
  await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "lease.txt",
    contentType: "text/plain",
    jurisdiction: "us",
    dataBase64: Buffer.from("Section 8 Assignment\nThe tenant may not assign lease rights without landlord consent.").toString("base64")
  });
  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "能转吗？"
  });

  assert.equal(qa.payload.ok, true);
  assert.match(qa.payload.answer, /assign lease rights/);
  assert.equal(qa.payload.retrievalTrace.queryRewriteStatus, "rewritten");
  assert.equal(qa.payload.retrievalTrace.queryRewriteEngine, "test-rewriter");
  assert.equal(qa.payload.retrievalTrace.jurisdictionCounts.us, 1);
  assert.doesNotMatch(JSON.stringify(qa.payload), /tenant assign lease rights landlord consent/);
});

test("legal document routes expand rewritten Chinese query for English US law materials", async () => {
  const { request } = createTestbed({
    legalModelAnswerer: {
      rewriteQuestion: async () => ({
        rewrittenQuestion: "美元基金投资中国人工智能公司的美国法限制",
        queryPlan: {
          entities: ["U.S. person", "artificial intelligence company", "country of concern"],
          relations: ["outbound investment"],
          legalIssues: ["prohibited transaction", "notifiable transaction"]
        },
        engine: "mock-rewriter"
      })
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "US outbound investment" });
  const collectionId = created.payload.collection.id;
  await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "31 CFR Part 850.txt",
    contentType: "text/plain",
    jurisdiction: "us",
    dataBase64: Buffer.from("Subpart C Prohibited Transactions\nA U.S. person may not undertake a prohibited transaction involving artificial intelligence systems in a country of concern.").toString("base64")
  });
  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "美元基金投资中国 AI 公司有哪些问题？"
  });

  assert.equal(qa.payload.ok, true);
  assert.match(qa.payload.answer, /artificial intelligence systems/);
  assert.equal(qa.payload.citations.length, 1);
  assert.equal(qa.payload.retrievalTrace.queryExpansionApplied, true);
  assert.equal(qa.payload.retrievalTrace.jurisdictionCounts.us, 1);
});

test("legal document session follow-up sends history to rewrite and answer services", async () => {
  const rewriteCalls = [];
  const answerCalls = [];
  const { request } = createTestbed({
    queryRewriteService: {
      rewrite: async ({ question, history }) => {
        rewriteCalls.push({ question, history });
        return {
          query: question.includes("例外") ? "excepted transaction exception" : "covered transaction investment",
          status: "rewritten",
          engine: "test-rewriter",
          jurisdictionCounts: { cn: 0, us: 1 }
        };
      }
    },
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ question, contexts, history }) => {
        answerCalls.push({ question, history });
        return {
          answer: `${question} 需要依据命中材料判断。[L1]`,
          citations: [{ chunkId: contexts[0].id, fileId: contexts[0].fileId, quote: contexts[0].quote || contexts[0].text }]
        };
      }
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "历史追问" });
  const collectionId = created.payload.collection.id;
  await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "31 CFR.txt",
    contentType: "text/plain",
    jurisdiction: "us",
    dataBase64: Buffer.from("A covered transaction may be notifiable.\nAn excepted transaction may be exempt from certain requirements.").toString("base64")
  });
  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "美元基金投资中国 AI 公司有什么限制？"
  });
  assert.equal(qa.payload.ok, true);

  const followUp = await request("POST", `/api/legal/qa/sessions/${qa.payload.session.id}/messages`, {
    question: "那例外呢？"
  });

  assert.equal(followUp.payload.ok, true);
  assert.equal(rewriteCalls.at(-1).question, "那例外呢？");
  assert.equal(rewriteCalls.at(-1).history.length, 2);
  assert.equal(rewriteCalls.at(-1).history[0].role, "user");
  assert.match(rewriteCalls.at(-1).history[0].content, /美元基金投资中国 AI 公司/);
  assert.equal(answerCalls.at(-1).history.length, 2);
  assert.match(answerCalls.at(-1).history[1].content, /需要依据命中材料判断/);
});
