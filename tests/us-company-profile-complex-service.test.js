const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createUsCompanyComplexProfileService,
  _test
} = require("../us-company/profile-complex-service.js");

test("US complex profile default timeout is ten minutes", () => {
  assert.equal(_test.DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS, 600000);
  assert.equal(_test.readPositiveInt("", _test.DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS), 600000);
  assert.equal(_test.readPositiveInt("90000", _test.DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS), 90000);
});

test("US complex profile rejects disabled generation before scheduling work", async () => {
  let scheduled = false;
  const service = createUsCompanyComplexProfileService({
    getConfigValue: (key) => key === "US_COMPANY_COMPLEX_PROFILE_ENABLED" ? "0" : "",
    scheduleTimeout: () => {
      scheduled = true;
    }
  });
  await assert.rejects(service.enhanceCandidateProfile({ id: "us_1" }), /disabled/);
  assert.equal(scheduled, false);
});

test("US complex profile injects sources versions signal and audits success", async () => {
  const audits = [];
  const cancelled = [];
  const service = createUsCompanyComplexProfileService({
    getConfigValue: (key) => key.endsWith("TIMEOUT_MS") ? "90000" : "1",
    scheduleTimeout: (_callback, timeoutMs) => ({ timeoutMs }),
    cancelTimeout: (timer) => cancelled.push(timer),
    calculateProfileStats: (company) => ({ fields: company.fields || 0 }),
    buildEnhancedCompany: async (candidate, sources, versions, options) => {
      assert.equal(candidate.id, "us_1");
      assert.equal(sources.length, 1);
      assert.equal(versions.length, 1);
      assert.ok(options.context.signal);
      assert.equal(options.context.traceId, "trace_1");
      return { ...candidate, fields: 2 };
    },
    appendAuditEvent: async (...args) => audits.push(args)
  });
  const enhanced = await service.enhanceCandidateProfile({ id: "us_1", title: "Acme", fields: 1 }, {
    sources: [{}],
    versions: [{}],
    context: { traceId: "trace_1" }
  });
  assert.equal(enhanced.fields, 2);
  assert.deepEqual(cancelled, [{ timeoutMs: 90000 }]);
  assert.equal(audits[0][0], "us_company.profile_complex.generated");
  assert.deepEqual(audits[0][1].before, { fields: 1 });
  assert.deepEqual(audits[0][1].after, { fields: 2 });
});

test("US complex profile clears timeout audits failure and preserves original error", async () => {
  const audits = [];
  let cancelled = 0;
  const failure = new Error("model unavailable");
  const service = createUsCompanyComplexProfileService({
    getConfigValue: () => "",
    scheduleTimeout: () => "timer",
    cancelTimeout: () => {
      cancelled += 1;
    },
    buildEnhancedCompany: async () => {
      throw failure;
    },
    appendAuditEvent: async (...args) => {
      audits.push(args);
      throw new Error("audit unavailable");
    }
  });
  await assert.rejects(service.enhanceCandidateProfile({ usCompanyId: "us_2", nameEn: "Beta" }), (error) => error === failure);
  assert.equal(cancelled, 1);
  assert.equal(audits[0][0], "us_company.profile_complex.failed");
  assert.equal(audits[0][1].reason, "model unavailable");
});

test("US complex profile signal prefers available parent and timeout signals", () => {
  const parent = new AbortController().signal;
  const timeout = new AbortController().signal;
  const combined = _test.buildProfileSignal(parent, timeout);
  assert.ok(combined);
  assert.equal(_test.buildProfileSignal(null, timeout), timeout);
  assert.equal(_test.readPositiveInt("-1", 10), 10);
  assert.equal(_test.readPositiveInt("not-number", 10), 10);
});

test("US publish forwards cancellation and task context through the real profile wrapper", async () => {
  const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");
  const controller = new AbortController();
  const reason = new Error("user cancelled");
  const checkpoint = async () => {};
  const reportProgress = () => {};
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    usCompanyStore: { commitUsCompanyPublish: async () => assert.fail("cancelled generation must not publish") },
    profileService: createUsCompanyComplexProfileService({
      getConfigValue: () => "",
      calculateProfileStats: () => ({}),
      buildEnhancedCompany: async (candidate, _sources, _versions, { context }) => {
        assert.equal(context.actor, "review");
        assert.equal(context.taskId, "task-1");
        assert.equal(context.checkpoint, checkpoint);
        assert.equal(context.reportProgress, reportProgress);
        controller.abort(reason);
        assert.equal(context.signal.aborted, true);
        return candidate;
      }
    })
  });
  await assert.rejects(service.publishCandidate({ id: "candidate", nameEn: "Acme" }, {
    actor: "review", taskId: "task-1", signal: controller.signal, checkpoint, reportProgress
  }), (error) => error === reason);
});

test("US profile wrapper does not start work for an already cancelled parent", async () => {
  const controller = new AbortController();
  controller.abort(new Error("stopped"));
  const service = createUsCompanyComplexProfileService({
    scheduleTimeout: () => assert.fail("must not schedule"),
    buildEnhancedCompany: async () => assert.fail("must not generate")
  });
  await assert.rejects(service.enhanceCandidateProfile({}, { context: { signal: controller.signal } }), /stopped/);
});
