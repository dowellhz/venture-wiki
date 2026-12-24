const assert = require("node:assert/strict");
const test = require("node:test");

const {
  claimRadarFeishuNotificationState,
  completeRadarFeishuNotificationState,
  normalizeRadarFeishuCompanyKey,
  radarFeishuNotifyKey
} = require("../radar-company/feishu-notify-dedupe.js");

test("radar feishu notify claim blocks duplicate job before sending", () => {
  const first = claimRadarFeishuNotificationState({}, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  }, { now: "2026-06-30T05:00:00.000Z" });

  assert.equal(first.claimed, true);
  assert.equal(first.claim.key, "job:job_financing_radar_1");
  assert.deepEqual(first.financingRadar.feishuNotifiedJobIds, []);
  assert.deepEqual(first.financingRadar.feishuNotifiedCompanyKeys, []);

  const second = claimRadarFeishuNotificationState(first.financingRadar, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  }, { now: "2026-06-30T05:01:00.000Z" });

  assert.equal(second.claimed, false);
  assert.equal(second.alreadyNotified, false);
  assert.equal(second.reason, "in-progress");
});

test("radar feishu notify completion blocks later job and company duplicates", () => {
  const claimed = claimRadarFeishuNotificationState({}, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  }, { now: "2026-06-30T05:00:00.000Z" });
  const completed = completeRadarFeishuNotificationState(claimed.financingRadar, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天",
    notifyResult: { sent: 4, failed: 0, skipped: 3 }
  }, { now: "2026-06-30T05:02:00.000Z" });

  assert.deepEqual(completed.feishuNotifiedJobIds, ["job_financing_radar_1"]);
  assert.deepEqual(completed.feishuNotifiedCompanyKeys, ["谱星航天"]);

  const sameJob = claimRadarFeishuNotificationState(completed, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  });
  assert.equal(sameJob.claimed, false);
  assert.equal(sameJob.alreadyNotified, true);

  const sameCompany = claimRadarFeishuNotificationState(completed, {
    jobId: "job_financing_radar_2",
    companyName: "谱星航天"
  });
  assert.equal(sameCompany.claimed, false);
  assert.equal(sameCompany.alreadyNotified, true);
});

test("radar feishu notify stale claim still blocks duplicate sending", () => {
  const claimed = claimRadarFeishuNotificationState({}, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  }, { now: "2026-06-30T05:00:00.000Z", ttlMs: 1000 });
  const duplicate = claimRadarFeishuNotificationState(claimed.financingRadar, {
    jobId: "job_financing_radar_1",
    companyName: "谱星航天"
  }, { now: "2026-06-30T05:00:02.000Z", ttlMs: 1000 });

  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.alreadyNotified, false);
  assert.equal(duplicate.reason, "in-progress");
});

test("radar feishu notify normalizes company key", () => {
  assert.equal(normalizeRadarFeishuCompanyKey("上海谱星航天科技有限公司（测试）"), "上海谱星航天科技有限公司");
  assert.equal(radarFeishuNotifyKey({ companyKey: "谱 星-航天" }), "company:谱星航天");
});


test("uncertain notification keeps its claim without claiming confirmed delivery or sending again", () => {
  const radar = completeRadarFeishuNotificationState({ feishuNotifiedJobIds: ["job"], feishuNotifiedCompanyKeys: ["公司"] }, {
    jobId: "job", companyKey: "公司", deliveryStatus: "uncertain", notified: false,
    notifyResult: { sent: 1, failed: 1, error: "response lost" }
  });
  assert.deepEqual(radar.feishuNotifiedJobIds, []);
  assert.deepEqual(radar.feishuNotifiedCompanyKeys, []);
  assert.equal(radar.lastFeishuNotifyResult.deliveryStatus, "uncertain");
  const duplicate = claimRadarFeishuNotificationState(radar, { jobId: "other", companyKey: "公司" });
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.alreadyNotified, false);
  assert.equal(duplicate.reason, "delivery-uncertain");
});
