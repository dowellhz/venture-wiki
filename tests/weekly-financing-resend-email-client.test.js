const test = require("node:test");
const assert = require("node:assert/strict");

const {
  sendResendMail,
  buildResendPayload,
  isRetryableResendError,
  normalizeResendAttachments
} = require("../weekly-financing/resend-email-client.js");

test("buildResendPayload formats html text and base64 attachments", () => {
  const payload = buildResendPayload({
    from: "Wiki <weekly@example.com>",
    to: "a@example.com,b@example.com",
    subject: "Digest",
    text: "Summary",
    html: "<p>Summary</p>",
    attachments: [{ filename: "digest.pdf", content: Buffer.from("pdf") }]
  });

  assert.equal(payload.from, "Wiki <weekly@example.com>");
  assert.deepEqual(payload.to, ["a@example.com", "b@example.com"]);
  assert.equal(payload.text, "Summary");
  assert.equal(payload.html, "<p>Summary</p>");
  assert.deepEqual(payload.attachments, [{ filename: "digest.pdf", content: "cGRm" }]);
});

test("normalizeResendAttachments accepts base64 input", () => {
  assert.deepEqual(
    normalizeResendAttachments([{ filename: "digest.pdf", content: "cGRm", encoding: "base64" }]),
    [{ filename: "digest.pdf", content: "cGRm" }]
  );
});

test("buildResendPayload applies safe fallbacks and drops invalid attachments", () => {
  const payload = buildResendPayload({
    from: "weekly@example.com",
    to: " a@example.com; a@example.com\nb@example.com ",
    text: "<unsafe & summary>",
    attachments: [
      { name: "note.txt", buffer: Buffer.from("note") },
      { filename: "", content: "ignored" },
      { filename: "empty.txt", content: "" }
    ]
  });

  assert.deepEqual(payload.to, ["a@example.com", "b@example.com"]);
  assert.equal(payload.subject, "本周投融资观察");
  assert.equal(payload.html, "<pre>&lt;unsafe &amp; summary&gt;</pre>");
  assert.deepEqual(payload.attachments, [{ filename: "note.txt", content: "bm90ZQ==" }]);
});

test("normalizeResendAttachments rejects non-array and empty content", () => {
  assert.deepEqual(normalizeResendAttachments(null), []);
  assert.deepEqual(normalizeResendAttachments([
    null,
    { filename: "empty.txt", content: "" },
    { filename: "zero.txt", buffer: Buffer.alloc(0) }
  ]), []);
});

test("sendResendMail posts to Resend API", async () => {
  let captured;
  const result = await sendResendMail({
    apiKey: "re_test",
    baseUrl: "https://api.resend.test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    subject: "Digest",
    text: "Summary",
    html: "<p>Summary</p>",
    idempotencyKey: "weekly-1",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return createJsonResponse(200, { id: "email_1" });
    }
  });

  assert.deepEqual(result, { ok: true, messageId: "email_1" });
  assert.equal(captured.url, "https://api.resend.test/emails");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, "Bearer re_test");
  assert.equal(captured.options.headers["Idempotency-Key"], "weekly-1");
  assert.equal(JSON.parse(captured.options.body).subject, "Digest");
});

test("sendResendMail surfaces provider errors", async () => {
  await assert.rejects(
    sendResendMail({
      apiKey: "re_test",
      from: "Wiki <weekly@example.com>",
      to: ["a@example.com"],
      subject: "Digest",
      fetchImpl: async () => createJsonResponse(422, { message: "Domain not verified" })
    }),
    /Domain not verified/
  );
});

test("sendResendMail surfaces plain-text provider errors and trims base URLs", async () => {
  let requestedUrl = "";
  await assert.rejects(sendResendMail({
    apiKey: "re_test",
    baseUrl: "https://api.resend.test///",
    from: "Wiki <weekly@example.com>",
    to: "a@example.com",
    fetchImpl: async (url) => {
      requestedUrl = url;
      return createTextResponse(400, "invalid request");
    }
  }), /invalid request/);

  assert.equal(requestedUrl, "https://api.resend.test/emails");
});

test("sendResendMail accepts an empty success response", async () => {
  const result = await sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    fetchImpl: async () => createTextResponse(204, "")
  });

  assert.deepEqual(result, { ok: true, messageId: "" });
});

test("sendResendMail retries transient provider errors with an idempotency key", async () => {
  let attempts = 0;
  const result = await sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    subject: "Digest",
    idempotencyKey: "weekly-1",
    retryDelayMs: 0,
    sleep: async () => {},
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? createJsonResponse(503, { message: "temporarily unavailable" })
        : createJsonResponse(200, { id: "email_2" });
    }
  });

  assert.deepEqual(result, { ok: true, messageId: "email_2" });
  assert.equal(attempts, 2);
});

test("sendResendMail does not retry permanent provider errors", async () => {
  let attempts = 0;
  await assert.rejects(sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    subject: "Digest",
    idempotencyKey: "weekly-1",
    maxAttempts: 3,
    retryDelayMs: 0,
    fetchImpl: async () => {
      attempts += 1;
      return createJsonResponse(422, { message: "Domain not verified" });
    }
  }), /Domain not verified/);

  assert.equal(attempts, 1);
  assert.equal(isRetryableResendError({ status: 429 }), true);
  assert.equal(isRetryableResendError({ status: 500 }), true);
  assert.equal(isRetryableResendError({ status: 422 }), false);
  assert.equal(isRetryableResendError({ status: 408 }), true);
  assert.equal(isRetryableResendError({ statusCode: 502 }), true);
  assert.equal(isRetryableResendError(new Error("network unavailable")), true);
});

test("sendResendMail never retries without an idempotency key", async () => {
  let attempts = 0;
  await assert.rejects(sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    maxAttempts: 5,
    retryDelayMs: 0,
    fetchImpl: async () => {
      attempts += 1;
      throw new Error("network unavailable");
    }
  }), /network unavailable/);

  assert.equal(attempts, 1);
});

test("sendResendMail retries network errors with normalized retry options", async () => {
  let attempts = 0;
  let sleeps = 0;
  const result = await sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    idempotencyKey: "weekly-network",
    maxAttempts: 2,
    retryDelayMs: 1,
    sleep: async () => { sleeps += 1; },
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("network unavailable");
      return createJsonResponse(200, { id: "email_network" });
    }
  });

  assert.deepEqual(result, { ok: true, messageId: "email_network" });
  assert.equal(attempts, 2);
  assert.equal(sleeps, 1);
});

test("sendResendMail reports bounded request timeouts", async () => {
  await assert.rejects(sendResendMail({
    apiKey: "re_test",
    from: "Wiki <weekly@example.com>",
    to: ["a@example.com"],
    subject: "Digest",
    timeoutMs: 1,
    maxAttempts: 1,
    idempotencyKey: "weekly-1",
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    })
  }), /timed out after 1ms/);
});

test("sendResendMail validates required request inputs", async () => {
  await assert.rejects(sendResendMail(), /RESEND_API_KEY required/);
  await assert.rejects(sendResendMail({ apiKey: "re_test" }), /sender required/);
  await assert.rejects(sendResendMail({ apiKey: "re_test", from: "weekly@example.com" }), /recipients required/);
  await assert.rejects(sendResendMail({
    apiKey: "re_test",
    from: "weekly@example.com",
    to: ["a@example.com"],
    fetchImpl: null
  }), /fetch implementation required/);
});

function createJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(body);
    }
  };
}

function createTextResponse(status, text) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return text;
    }
  };
}
