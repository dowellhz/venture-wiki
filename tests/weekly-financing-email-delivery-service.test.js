"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createWeeklyFinancingEmailDeliveryService,
  buildPdfAttachments,
  safeFilename
} = require("../weekly-financing/weekly-financing-email-delivery-service.js");

function createFixture(overrides = {}) {
  const writes = [];
  const logs = [];
  const storage = {
    join: (...parts) => parts.join("/"),
    writeJson: async (path, value) => writes.push({ path, value }),
    readBuffer: async () => Buffer.from("%PDF"),
    ...overrides.storage
  };
  const service = createWeeklyFinancingEmailDeliveryService({
    subscriptionService: {
      listActiveEmails: async () => ["subscriber@example.com"]
    },
    emailSender: {
      sendWeeklyDigestEmail: async () => ({ ok: true, status: "sent", messageId: "mail_1" })
    },
    logger: {
      error: (message, detail) => logs.push({ message, detail })
    },
    ...overrides,
    storage
  });
  return { service, writes, logs };
}

test("weekly financing email delivery persists successful provider result", async () => {
  const fixture = createFixture();
  const result = await fixture.service.sendDigestEmail({
    digest: { id: "weekly-1", subject: "Digest", title: "Weekly Digest" },
    markdown: "Summary",
    html: "<p>Summary</p>",
    outputDir: "/digest"
  });

  assert.equal(result.status, "sent");
  assert.equal(fixture.writes.length, 1);
  assert.equal(fixture.writes[0].value.messageId, "mail_1");
});

test("weekly financing email delivery records subscriber lookup failure", async () => {
  const fixture = createFixture({
    subscriptionService: {
      listActiveEmails: async () => {
        throw new Error("subscription store unavailable");
      }
    }
  });

  const result = await fixture.service.sendDigestEmail({
    digest: { id: "weekly-1", subject: "Digest" },
    outputDir: "/digest"
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /subscription store unavailable/);
  assert.equal(fixture.writes[0].value.status, "failed");
});

test("weekly financing email delivery preserves sent status when receipt persistence fails", async () => {
  const fixture = createFixture({
    storage: {
      join: (...parts) => parts.join("/"),
      readBuffer: async () => Buffer.from("%PDF"),
      writeJson: async () => {
        throw new Error("disk unavailable");
      }
    }
  });

  const result = await fixture.service.sendDigestEmail({
    digest: { id: "weekly-1", subject: "Digest" },
    outputDir: "/digest"
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "sent");
  assert.equal(result.receiptPersisted, false);
  assert.match(result.persistenceError, /disk unavailable/);
  assert.match(fixture.logs[0].message, /persistence failed/);
});

test("weekly financing email delivery preserves provider failure when receipt persistence also fails", async () => {
  const fixture = createFixture({
    storage: {
      join: (...parts) => parts.join("/"),
      readBuffer: async () => null,
      writeJson: async () => {
        throw new Error("disk unavailable");
      }
    },
    emailSender: {
      sendWeeklyDigestEmail: async () => {
        throw new Error("provider timeout");
      }
    }
  });

  const result = await fixture.service.sendDigestEmail({
    digest: { id: "weekly-1", subject: "Digest" },
    outputDir: "/digest"
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /provider timeout/);
  assert.match(result.persistenceError, /disk unavailable/);
});

test("weekly financing email delivery builds safe optional PDF attachments", () => {
  assert.deepEqual(buildPdfAttachments({ title: "A/B: Weekly?" }, null), []);
  const attachments = buildPdfAttachments({ title: "A/B: Weekly?" }, Buffer.from("pdf"));
  assert.equal(attachments[0].filename, "A-B- Weekly-.pdf");
  assert.equal(safeFilename(" \n "), "weekly-financing-digest");
});
