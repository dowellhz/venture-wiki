"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createMeetingSumRoutes,
  redactedJobPayload
} = require("../routes/meeting-sum-routes.js");

function createResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    }
  };
}

test("meeting-sum route starts a synchronous report with authenticated requester", async () => {
  let generatedInput = null;
  const responses = [];
  const routes = createMeetingSumRoutes({
    json: (_res, body, status = 200) => {
      responses.push({ body, status });
      return true;
    },
    readBodyJson: async () => ({
      filename: "会议纪要.pdf",
      mime: "application/pdf",
      dataBase64: "cGRm"
    }),
    meetingSumRuntime: {
      generate: async (input) => {
        generatedInput = input;
        return Result.ok({ reportId: "sum-1", status: "published" });
      }
    }
  });
  const handled = await routes.handle(
    { method: "POST" },
    createResponse(),
    new URL("http://localhost/api/meeting-sums"),
    { currentUser: { username: "lin" } }
  );

  assert.equal(handled, true);
  assert.equal(generatedInput.requestedBy, "lin");
  assert.equal(responses[0].body.reportId, "sum-1");
});

test("meeting-sum route returns a generated PDF", async () => {
  const routes = createMeetingSumRoutes({
    json: () => true,
    meetingSumRuntime: {
      renderPdf: async () => Result.ok({
        filename: "星河科技-公司研究.pdf",
        buffer: Buffer.from("%PDF-test")
      })
    }
  });
  const res = createResponse();
  const handled = await routes.handle(
    { method: "GET" },
    res,
    new URL("http://localhost/api/meeting-sums/sum-1/pdf")
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "application/pdf");
  assert.equal(res.body.subarray(0, 4).toString(), "%PDF");
});

test("meeting-sum background metadata never stores inline PDF data", async () => {
  const input = {
    filename: "会议纪要.pdf",
    companyName: "星河科技",
    dataBase64: "private-pdf-data",
    requestedBy: "lin"
  };
  const metadata = redactedJobPayload(input);

  assert.equal(metadata.hasInlinePdf, true);
  assert.equal(Object.hasOwn(metadata, "dataBase64"), false);
  assert.doesNotMatch(JSON.stringify(metadata), /private-pdf-data/);
});

test("meeting-sum read surfaces return an explicit unavailable response", async () => {
  const responses = [];
  const unavailable = Result.fail("会议纪要能力未启用", { unavailable: true });
  const routes = createMeetingSumRoutes({
    json: (_res, body, status = 200) => {
      responses.push({ body, status });
      return true;
    },
    meetingSumRuntime: {
      read: async () => unavailable,
      listVersions: async () => unavailable,
      renderPdf: async () => unavailable
    }
  });

  await routes.handle(
    { method: "GET" }, createResponse(), new URL("http://localhost/api/meeting-sums/sum-1")
  );
  await routes.handle(
    { method: "GET" }, createResponse(), new URL("http://localhost/api/meeting-sums/sum-1/versions")
  );
  await routes.handle(
    { method: "GET" }, createResponse(), new URL("http://localhost/api/meeting-sums/sum-1/pdf")
  );

  assert.deepEqual(responses.map(({ status }) => status), [503, 503, 503]);
  assert.ok(responses.every(({ body }) => body.unavailable === true));
});
