const test = require("node:test");
const assert = require("node:assert/strict");

const { Notifier, assertNotifier } = require("../shared/notifier.js");
const { createFeishuNotifier, FeishuNotifier } = require("../connectors/feishu/notifier.js");
const { createEmailNotifier, EmailNotifier } = require("../weekly-financing/email-notifier.js");

test("Notifier interface requires name, sendText and sendFile", async () => {
  const notifier = new Notifier();

  assert.throws(() => notifier.name, /not implemented/);
  await assert.rejects(notifier.sendText({}, "hello"), /not implemented/);
  await assert.rejects(notifier.sendFile({}, "a.txt", Buffer.from("x")), /not implemented/);
  assert.throws(() => assertNotifier({ name: "broken", sendText: async () => {} }), /sendFile/);
});

test("FeishuNotifier implements shared notifier contract", async () => {
  const calls = [];
  const notifier = createFeishuNotifier({
    fetchImpl: async () => {
      throw new Error("fetch should be routed through sender mock");
    },
    sender: {
      sendFeishuTextMessageToReceiveId: async (payload) => {
        calls.push(["text", payload]);
        return { ok: true };
      },
      sendFeishuFileMessageToReceiveId: async (payload) => {
        calls.push(["file", payload]);
        return { ok: true, fileKey: "file_1" };
      }
    }
  });

  assert.equal(notifier instanceof FeishuNotifier, true);
  assert.equal(assertNotifier(notifier), notifier);

  const textResult = await notifier.sendText({ config: {}, receiveId: "oc_1", receiveIdType: "chat_id" }, "hello");
  const fileResult = await notifier.sendFile({ config: {}, receiveId: "oc_1" }, "report.pdf", Buffer.from("pdf"), { mime: "application/pdf" });

  assert.equal(textResult.ok, true);
  assert.equal(fileResult.fileKey, "file_1");
  assert.equal(calls[0][0], "text");
  assert.equal(calls[0][1].text, "hello");
  assert.equal(calls[1][0], "file");
  assert.equal(calls[1][1].filename, "report.pdf");
  assert.equal(calls[1][1].buffer.toString(), "pdf");
});

test("EmailNotifier implements shared notifier contract", async () => {
  const calls = [];
  const notifier = createEmailNotifier({
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => {
        calls.push(payload);
        return { ok: true, status: "sent", provider: "smtp" };
      }
    }
  });

  assert.equal(notifier instanceof EmailNotifier, true);
  assert.equal(assertNotifier(notifier), notifier);

  const textResult = await notifier.sendText(
    { recipients: ["team@example.com"], subject: "Digest", test: true },
    "# Weekly",
    { html: "<h1>Weekly</h1>" }
  );
  const fileResult = await notifier.sendFile({}, "report.pdf", Buffer.from("pdf"));

  assert.equal(textResult.ok, true);
  assert.deepEqual(calls[0], {
    subject: "Digest",
    markdown: "# Weekly",
    html: "<h1>Weekly</h1>",
    recipients: ["team@example.com"],
    test: true
  });
  assert.equal(fileResult.ok, false);
  assert.equal(fileResult.status, "unsupported");
});
