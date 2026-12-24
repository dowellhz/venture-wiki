"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createUsCompanyRelationProjectionQueueService
} = require("../content-relation/us-company-relation-projection-queue-service.js");

test("US company relation queue persists the canonical projection task", async () => {
  const tasks = [];
  const service = createUsCompanyRelationProjectionQueueService({
    repository: {
      enqueueProjectionTask: async (task) => {
        tasks.push(task);
        return Result.ok({ task: { id: "task_1", ...task } });
      }
    }
  });

  const result = await service.enqueueUsCompany("us_company_1", {
    actor: "US radar",
    sourceRevision: "funding:3:revision_1"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(tasks, [{
    ownerType: "us_company",
    ownerId: "us_company_1",
    projectorKey: "us_company_funding_v1",
    sourceRevision: "funding:3:revision_1",
    actor: "US radar"
  }]);
});

test("US company relation queue retries bounded failures and emits an observable result", async () => {
  let attempts = 0;
  const audits = [];
  const service = createUsCompanyRelationProjectionQueueService({
    repository: {
      enqueueProjectionTask: async () => {
        attempts += 1;
        return Result.fail("database unavailable");
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    retryOptions: { maxAttempts: 2, baseDelayMs: 0 }
  });

  const result = await service.enqueueUsCompany("us_company_2");

  assert.equal(attempts, 2);
  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.equal(audits[0].type, "us_company.content_relation_projection.enqueue_failed");
});

test("US company relation queue reconciles missing historical projections", async () => {
  const limits = [];
  const service = createUsCompanyRelationProjectionQueueService({
    repository: {
      enqueueMissingUsCompanyProjectionTasks: async ({ limit }) => {
        limits.push(limit);
        return Result.ok({ enqueued: 169, ownerIds: ["us_company_1"] });
      }
    }
  });

  const result = await service.reconcileMissingUsCompanies({ limit: 500 });

  assert.equal(result.ok, true);
  assert.equal(result.enqueued, 169);
  assert.deepEqual(limits, [500]);
});
