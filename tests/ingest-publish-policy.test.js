const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applyPublishPolicyToOptions,
  hasUploadedEvidence,
  resolveIngestPublishPolicy
} = require("../ingest/ingest-publish-policy.js");

test("publish policy allows uploaded company material to auto publish by default", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: {},
    material: { sourcePriority: "upload-first", text: "上传资料" }
  });

  assert.equal(policy.autoApprove, true);
  assert.equal(policy.requiresHumanReview, false);
});

test("publish policy downgrades public-only insufficient evidence to review", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: {},
    material: { sourcePriority: "public-only", requireSourceVerification: true, text: "搜索摘要" }
  });

  assert.equal(policy.autoApprove, false);
  assert.equal(policy.bypassQualityGate, false);
  assert.equal(policy.requiresHumanReview, true);
  assert.deepEqual(policy.reasons, ["public-evidence-insufficient"]);
});

test("publish policy keeps industry report auto publish explicit", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "行业",
    options: {},
    material: { requireSourceVerification: true }
  });

  assert.equal(policy.autoApprove, true);
  assert.equal(policy.bypassQualityGate, true);
  assert.equal(policy.requiresHumanReview, false);
  assert.deepEqual(policy.reasons, ["industry-report-auto-publish"]);
});

test("publish policy preserves an industry report with blocking evidence findings as a draft", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "行业",
    options: {},
    material: {
      autoPublishEligible: false,
      requiresHumanReview: true,
      researchPlan: {
        blockingReasons: ["未抓取到可核验来源"]
      }
    }
  });

  assert.equal(policy.autoApprove, false);
  assert.equal(policy.bypassQualityGate, false);
  assert.equal(policy.requiresHumanReview, true);
  assert.deepEqual(policy.reasons, ["industry-report-draft-preserved"]);
});

test("publish policy applies explicit auto approve disable", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: { autoApprove: false },
    material: { sourcePriority: "upload-first", text: "上传资料" }
  });
  const options = applyPublishPolicyToOptions({ uploader: "tester" }, policy);

  assert.equal(policy.autoApprove, false);
  assert.equal(options.autoApprove, false);
  assert.equal(options.publishPolicy.requiresHumanReview, true);
});

test("publish policy leaves radar quality decisions to the company quality gate", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: { channel: "融资雷达" },
    material: { sourcePriority: "public-only", text: "雷达资料正文" },
    draft: {
      type: "公司",
      quality: {
        status: "blocked",
        score: 40
      }
    }
  });

  assert.equal(policy.autoApprove, true);
  assert.equal(policy.requiresHumanReview, false);
  assert.deepEqual(policy.reasons, ["default-auto-publish"]);
});

test("publish policy does not duplicate radar review-status gating", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: { channel: "融资雷达" },
    material: { sourcePriority: "public-only", text: "雷达资料正文" },
    draft: { type: "公司", quality: { status: "review", score: 92 } }
  });

  assert.equal(policy.autoApprove, true);
  assert.equal(policy.requiresHumanReview, false);
  assert.deepEqual(policy.reasons, ["default-auto-publish"]);
});

test("publish policy delegates low-score radar blocking to the quality gate", () => {
  const policy = resolveIngestPublishPolicy({
    entryType: "公司",
    options: { channel: "融资雷达" },
    material: { sourcePriority: "public-only", text: "雷达资料正文" },
    draft: {
      type: "公司",
      quality: {
        status: "blocked",
        score: 39
      }
    }
  });

  assert.equal(policy.autoApprove, true);
  assert.equal(policy.requiresHumanReview, false);
  assert.deepEqual(policy.reasons, ["default-auto-publish"]);
});

test("uploaded evidence detection accepts local and feishu files", () => {
  assert.equal(hasUploadedEvidence({ path: "browser-local://a.md", text: "正文" }), true);
  assert.equal(hasUploadedEvidence({ path: "feishu-file://b.pdf", text: "正文" }), true);
  assert.equal(hasUploadedEvidence({ sourcePriority: "public-only", text: "摘要" }), false);
});
