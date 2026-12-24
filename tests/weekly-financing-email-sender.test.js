const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWeeklyFinancingEmailSender,
  buildEmailDeliveryKey,
  buildMimeMessage,
  normalizeRecipients,
  formatAddressHeader,
  extractEmailAddress,
  readSmtpConfig,
  readEmailProvider,
  readResendConfig
} = require("../weekly-financing/email-sender.js");
test("weekly financing email sender skips when disabled", async () => {
  const sender = createWeeklyFinancingEmailSender({
    env: {},
    smtpClient: async () => {
      throw new Error("should not send");
    }
  });

  const result = await sender.sendWeeklyDigestEmail({ subject: "测试", markdown: "hello", html: "<p>hello</p>" });

  assert.equal(result.skipped, true);
  assert.match(result.error, /未开启/);
});

test("weekly financing email sender sends through injected smtp client", async () => {
  let captured;
  const sender = createWeeklyFinancingEmailSender({
    now: () => "2026-07-02T00:00:00.000Z",
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_FROM: "Wiki <wiki@example.com>",
      WEEKLY_FINANCING_EMAIL_TO: "a@example.com,b@example.com",
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "465",
      SMTP_SECURE: "1"
    },
    smtpClient: async (payload) => {
      captured = payload;
      return { ok: true, messageId: "message_1" };
    }
  });

  const result = await sender.sendWeeklyDigestEmail({
    subject: "本周投融资观察",
    markdown: "# Hello",
    html: "<h1>Hello</h1>",
    recipients: ["subscriber@example.com"],
    attachments: [{ filename: "digest.pdf", contentType: "application/pdf", content: Buffer.from("pdf") }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "sent");
  assert.equal(result.messageId, "message_1");
  assert.deepEqual(result.recipients, ["a@example.com", "b@example.com", "subscriber@example.com"]);
  assert.deepEqual(result.attachments.map((item) => item.filename), ["digest.pdf"]);
  assert.equal(captured.host, "smtp.example.com");
  assert.equal(captured.secure, true);
  assert.match(captured.message, /multipart\/mixed/);
  assert.match(captured.message, /Subject: =\?UTF-8\?B\?/);
});

test("weekly financing email sender sends through injected resend client", async () => {
  let captured;
  const sender = createWeeklyFinancingEmailSender({
    now: () => "2026-07-02T00:00:00.000Z",
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_PROVIDER: "resend",
      WEEKLY_FINANCING_EMAIL_FROM: "Enterprise Wiki <weekly@example.com>",
      WEEKLY_FINANCING_EMAIL_TO: "a@example.com",
      RESEND_API_KEY: "re_test"
    },
    resendClient: async (payload) => {
      captured = payload;
      return { ok: true, messageId: "resend_1" };
    },
    smtpClient: async () => {
      throw new Error("should not send smtp");
    }
  });

  const result = await sender.sendWeeklyDigestEmail({
    subject: "本周投融资观察",
    markdown: "Summary",
    html: "<p>Summary</p>",
    attachments: [{ filename: "digest.pdf", contentType: "application/pdf", content: Buffer.from("pdf") }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.provider, "resend");
  assert.equal(result.messageId, "resend_1");
  assert.equal(captured.apiKey, "re_test");
  assert.equal(captured.from, "Enterprise Wiki <weekly@example.com>");
  assert.deepEqual(captured.to, ["a@example.com"]);
  assert.equal(captured.text, "Summary");
  assert.match(captured.idempotencyKey, /^weekly-financing-[a-f0-9]{32}$/);
  assert.equal(captured.attachments[0].filename, "digest.pdf");
});

test("weekly financing email identity is stable for retries and changes with payload", async () => {
  const input = {
    from: "wiki@example.com",
    to: ["a@example.com"],
    subject: "Digest",
    markdown: "Summary",
    html: "<p>Summary</p>",
    attachments: [{ filename: "digest.pdf", contentType: "application/pdf", content: Buffer.from("pdf") }]
  };
  const first = buildEmailDeliveryKey(input);
  const retry = buildEmailDeliveryKey({ ...input });
  const changed = buildEmailDeliveryKey({ ...input, markdown: "Updated" });
  assert.equal(first, retry);
  assert.notEqual(first, changed);
  const message = buildMimeMessage({ ...input, messageId: first, generatedAt: "2026-07-02T00:00:00.000Z" });
  assert.match(message, new RegExp(`Message-ID: <${first}@enterprise-wiki\\.local>`));
});

test("buildMimeMessage creates text and html alternatives", () => {
  const message = buildMimeMessage({
    from: "wiki@example.com",
    to: ["a@example.com"],
    subject: "Digest",
    markdown: "Plain text",
    html: "<p>HTML</p>",
    generatedAt: "2026-07-02T00:00:00.000Z"
  });

  assert.match(message, /Content-Type: text\/plain; charset=utf-8/);
  assert.match(message, /Content-Type: text\/html; charset=utf-8/);
  assert.match(message, /Plain text/);
  assert.match(message, /<p>HTML<\/p>/);
});

test("buildMimeMessage attaches PDF while keeping summary alternatives", () => {
  const message = buildMimeMessage({
    from: "wiki@example.com",
    to: ["a@example.com"],
    subject: "Digest",
    markdown: "Summary",
    html: "<p>Summary</p>",
    attachments: [{
      filename: "digest.pdf",
      contentType: "application/pdf",
      content: Buffer.from("%PDF-1.4")
    }],
    generatedAt: "2026-07-02T00:00:00.000Z"
  });

  assert.match(message, /multipart\/mixed/);
  assert.match(message, /multipart\/alternative/);
  assert.match(message, /Content-Disposition: attachment; filename="digest\.pdf"/);
  assert.match(message, /Content-Type: application\/pdf; name="digest\.pdf"/);
});

test("email helper normalizes recipients and smtp config", () => {
  assert.deepEqual(normalizeRecipients("a@example.com,b@example.com\na@example.com"), ["a@example.com", "b@example.com"]);
  assert.equal(extractEmailAddress("Wiki <wiki@example.com>"), "wiki@example.com");
  assert.equal(formatAddressHeader(" Wiki <wiki@example.com> "), "Wiki <wiki@example.com>");
  assert.equal(readEmailProvider({ RESEND_API_KEY: "re_test" }), "resend");
  assert.equal(readEmailProvider({ WEEKLY_FINANCING_EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_test" }), "smtp");
  assert.equal(readResendConfig({ RESEND_API_KEY: "re_test" }).baseUrl, "https://api.resend.com");
  const config = readSmtpConfig({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "587" });
  assert.equal(config.host, "smtp.example.com");
  assert.equal(config.startTls, true);
  assert.equal(config.secure, false);
});

test("weekly financing email sender fails when required sender config is missing", async () => {
  const sender = createWeeklyFinancingEmailSender({
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_TO: "a@example.com",
      SMTP_HOST: "smtp.example.com"
    },
    smtpClient: async () => {
      throw new Error("should not send");
    }
  });

  const result = await sender.sendWeeklyDigestEmail({ subject: "Digest", markdown: "hello" });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /缺少 WEEKLY_FINANCING_EMAIL_FROM/);
});

test("weekly financing email sender fails when recipients are empty", async () => {
  const sender = createWeeklyFinancingEmailSender({
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_FROM: "wiki@example.com",
      SMTP_HOST: "smtp.example.com"
    },
    smtpClient: async () => {
      throw new Error("should not send");
    }
  });

  const result = await sender.sendWeeklyDigestEmail({ subject: "Digest", markdown: "hello" });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /缺少收件人/);
});

test("weekly financing email sender uses test recipients and subject prefix", async () => {
  let captured;
  const sender = createWeeklyFinancingEmailSender({
    now: () => "2026-07-02T00:00:00.000Z",
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_FROM: "Wiki <wiki@example.com>",
      WEEKLY_FINANCING_EMAIL_TO: "prod@example.com",
      WEEKLY_FINANCING_EMAIL_TEST_TO: "test@example.com",
      SMTP_HOST: "smtp.example.com"
    },
    smtpClient: async (payload) => {
      captured = payload;
      return { ok: true };
    }
  });

  const result = await sender.sendWeeklyDigestEmail({ subject: "Digest", markdown: "hello", test: true });

  assert.equal(result.ok, true);
  assert.deepEqual(result.recipients, ["test@example.com"]);
  assert.deepEqual(captured.to, ["test@example.com"]);
  assert.match(captured.message, /Subject: \[TEST\] Digest/);
});

test("weekly financing email sender propagates smtp client failure", async () => {
  const sender = createWeeklyFinancingEmailSender({
    env: {
      WEEKLY_FINANCING_EMAIL_ENABLED: "1",
      WEEKLY_FINANCING_EMAIL_FROM: "wiki@example.com",
      WEEKLY_FINANCING_EMAIL_TO: "a@example.com",
      SMTP_HOST: "smtp.example.com"
    },
    smtpClient: async () => {
      throw new Error("smtp rejected");
    }
  });

  await assert.rejects(
    sender.sendWeeklyDigestEmail({ subject: "Digest", markdown: "hello" }),
    /smtp rejected/
  );
});
