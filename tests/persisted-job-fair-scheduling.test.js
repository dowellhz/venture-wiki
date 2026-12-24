"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveWorkerJobPriority } = require("../ingest/ingest-worker-job-runtime.js");
const { createPersistedJobLifecycle } = require("../storage/jobs/persisted-job-lifecycle.js");

test("five hundred lint jobs cannot starve ingest, classification, or profile repair", () => {
  const lifecycle = createPersistedJobLifecycle({
    activeJobs: new Map(),
    sanitizeProgressEvent: (value) => value,
    retainProgressEvents: (value) => value
  });
  const createdAt = "2026-08-04T09:59:00.000Z";
  const lintJobs = Array.from({ length: 500 }, (_, index) => ({
    id: `lint_${index}`,
    type: "wiki-lint",
    status: "queued",
    createdAt
  }));
  const jobs = [
    ...lintJobs,
    { id: "ingest_1", type: "ingest-materials", status: "queued", createdAt },
    { id: "classification_1", type: "company-directory-classification", status: "queued", createdAt },
    { id: "profile_1", type: "company-profile-remediation", status: "queued", createdAt }
  ];
  const priorities = {
    "ingest-materials": 49,
    "company-directory-classification": 65,
    "company-profile-remediation": 70,
    "wiki-lint": 90
  };

  const scheduled = lifecycle.prioritizePersistedJobs(jobs, {
    nowMs: Date.parse("2026-08-04T10:00:00.000Z"),
    jobPriority: (job) => priorities[job.type]
  });

  assert.deepEqual(scheduled.slice(0, 4).map((job) => job.id), [
    "ingest_1",
    "classification_1",
    "profile_1",
    "lint_0"
  ]);
});

test("publication effects outrank maintenance work after a deployment resumes the queue", () => {
  const lifecycle = createPersistedJobLifecycle({
    activeJobs: new Map(),
    sanitizeProgressEvent: (value) => value,
    retainProgressEvents: (value) => value
  });
  const createdAt = "2026-10-15T08:00:00.000Z";
  const jobs = [
    { id: "classification", type: "company-directory-classification", status: "queued", createdAt },
    { id: "publication_1", type: "entry-publication-effects", status: "queued", createdAt },
    { id: "vector", type: "material-vector-index", status: "queued", createdAt },
    { id: "publication_2", type: "entry-publication-effects", status: "queued", createdAt }
  ];

  const scheduled = lifecycle.prioritizePersistedJobs(jobs, {
    nowMs: Date.parse("2026-10-16T03:37:00.000Z"),
    jobPriority: resolveWorkerJobPriority,
    jobTypeWeights: { "entry-publication-effects": 5 }
  });

  assert.deepEqual(scheduled.slice(0, 2).map((job) => job.id), [
    "publication_1",
    "publication_2"
  ]);
});
