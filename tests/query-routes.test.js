"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createQueryRoutes } = require("../routes/query-routes.js");

test("QA route prefers the versioned module query port", async () => {
  const calls = [];
  let response = null;
  const routes = createQueryRoutes({
    json: async (_res, payload) => { response = payload; },
    readBodyJson: async () => ({ question: "目标问题" }),
    answerQuestion: async (message) => {
      calls.push(message);
      return { ok: true, answer: "模块回答" };
    },
    qaService: {
      answerQuestion: async () => { throw new Error("concrete QA service must not be called"); }
    }
  });

  const handled = await routes.handle(
    { method: "POST" }, {}, new URL("http://localhost/api/ask")
  );

  assert.equal(handled, undefined);
  assert.deepEqual(calls, [{ question: "目标问题" }]);
  assert.deepEqual(response, { ok: true, answer: "模块回答" });
});
