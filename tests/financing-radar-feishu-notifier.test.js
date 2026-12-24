const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createRadarFeishuNotifier,
  safeFeishuFilename
} = require("../radar-company/feishu-notifier.js");

test("radar Feishu notifier sends summary, PDF and context once", async () => {
  const calls = [];
  const marked = [];
  const notifier = createRadarFeishuNotifier({
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      if (url.includes("/api/entries/pdf")) {
        return {
          ok: true,
          arrayBuffer: async () => Buffer.from("pdf")
        };
      }
      return {
        ok: true,
        json: async () => url.includes("switch-context")
          ? { ok: true, switched: 1 }
          : { ok: true, total: 1, sent: 1, failed: 0, skipped: 0 }
      };
    },
    findEntryById: async () => ({ id: "entry_1", title: "测试公司", summary: "测试公司是一家 AI 公司。" }),
    claimNotification: async () => ({ claimed: true, claim: { claimId: "claim-1" } }),
    markNotified: async (jobId, result, companyKey, claim) => marked.push({ jobId, result, companyKey, claim }),
    internalApiHeaders: (headers = {}) => ({ ...headers, "X-Test": "1" }),
    normalizeCompanyKey: (value) => String(value || "").toLowerCase()
  });

  const result = await notifier.notifyRadarJobFeishuOnce(
    { companyName: "测试公司", round: "A轮" },
    { entryId: "entry_1", jobId: "job_1" },
    { serverBaseUrl: "https://wiki.example" }
  );

  assert.equal(result.sent, 2);
  assert.equal(calls.length, 4);
  assert.deepEqual(marked.map((item) => item.jobId), ["job_1"]);
  assert.equal(marked[0].companyKey, "测试公司");
  assert.equal(marked[0].claim.claimId, "claim-1");
});

test("radar Feishu notifier skips duplicate claims and sanitizes filenames", async () => {
  const notifier = createRadarFeishuNotifier({
    claimNotification: async () => ({ claimed: false, alreadyNotified: true, reason: "already-notified" }),
    markNotified: async () => {
      throw new Error("should not mark duplicate");
    },
    internalApiHeaders: (headers = {}) => headers
  });

  const result = await notifier.notifyRadarJobFeishuOnce({ companyName: "A" }, { jobId: "job_1" }, { serverBaseUrl: "https://wiki.example" });
  assert.equal(result.alreadyNotified, true);
  assert.equal(safeFeishuFilename("A/B:C*D?E"), "A_B_C_D_E");
});


test("summary success followed by PDF failure is retained as uncertain rather than fully notified", async () => {
  let stored;
  const notifier = createRadarFeishuNotifier({
    findEntryById: async () => ({ id: "entry", title: "公司" }),
    claimNotification: async () => ({ claimed: true }),
    markNotified: async (_id, result) => { stored = result; },
    internalApiHeaders: headers => headers || {},
    fetchImpl: async url => url.includes("/pdf?") ? { ok: false, status: 503 }
      : { ok: true, json: async () => ({ ok: true, sent: 1, total: 1 }) }
  });
  const result = await notifier.notifyRadarJobFeishuOnce({ companyName: "公司" }, { jobId: "job", entryId: "entry" }, { serverBaseUrl: "https://wiki.example" });
  assert.equal(result.sent, 1);
  assert.equal(stored.deliveryStatus, "uncertain");
  assert.equal(stored.ok, false);
});

test("uncertain claim never calls the broadcast transport and is not reported as already notified", async () => {
  const notifier = createRadarFeishuNotifier({
    claimNotification: async () => ({ claimed: false, reason: "delivery-uncertain", alreadyNotified: false }),
    fetchImpl: async () => assert.fail("must not send"),
    markNotified: async () => assert.fail("must not overwrite claim")
  });
  const result = await notifier.notifyRadarJobFeishuOnce({ companyName: "公司" }, { jobId: "job" }, {});
  assert.equal(result.deliveryStatus, "uncertain");
  assert.equal(result.alreadyNotified, false);
});
