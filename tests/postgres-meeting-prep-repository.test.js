"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresMeetingPrepRepository } = require("../storage/postgres/meeting-prep/postgres-meeting-prep-repository.js");

test("postgres meeting prep repository atomically increments and stores versions", async () => {
  const calls = [];
  const repository = createPostgresMeetingPrepRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ version: 3 }] };
    }
  });
  const result = await repository.save({
    id: "brief_1",
    companyId: "company_1",
    companyName: "Acme",
    meetingAt: "2026-07-25T00:00:00.000Z",
    sourceIds: ["s1"],
    quality: { ok: true }
  });
  assert.equal(result.ok, true);
  assert.equal(result.version, 3);
  assert.match(calls[0].sql, /latest_version = wiki_meeting_prep_briefs\.latest_version \+ 1/);
  assert.match(calls[0].sql, /wiki_meeting_prep_brief_versions/);
});

test("postgres meeting prep repository reuses the version for the same generation", async () => {
  const calls = [];
  const repository = createPostgresMeetingPrepRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ version: 4 }] };
    }
  });
  const result = await repository.save({
    id: "brief_1",
    generationId: "job_meeting_prep_1",
    companyName: "xLLM",
    meetingAt: "2026-07-29T00:00:00.000Z"
  });

  assert.equal(result.version, 4);
  assert.match(calls[0].sql, /data->>'generationId'/);
  assert.match(calls[0].sql, /WHERE NOT EXISTS \(SELECT 1 FROM existing\)/);
  assert.match(calls[0].sql, /WHERE write_version/);
  assert.equal(calls[0].params[9], "job_meeting_prep_1");
});

test("postgres meeting prep repository reads latest and company history", async () => {
  const repository = createPostgresMeetingPrepRepository({
    query: async (sql) => sql.includes("WHERE id = $1")
      ? { rows: [{ data: { id: "brief_1" }, latest_version: 2 }] }
      : { rows: [{ data: { id: "brief_1" }, latest_version: 2 }] }
  });
  assert.deepEqual(await repository.getLatest("brief_1"), { id: "brief_1", version: 2 });
  assert.deepEqual(await repository.listByCompany("company_1"), [{ id: "brief_1", version: 2 }]);
});

test("postgres meeting prep repository recalls reports by company or attendee identity", async () => {
  const calls = [];
  const repository = createPostgresMeetingPrepRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          data: { id: "brief_old", subjectName: "RedX" },
          latest_version: 2,
          updated_at: "2026-07-20T00:00:00.000Z"
        }]
      };
    }
  });
  const reports = await repository.findRelated({
    companyName: "RedX",
    subjectName: "RedX",
    attendeeNames: ["刘童璇"]
  });
  assert.match(calls[0].sql, /data->'attendeeNames' \?\| \$3::text\[\]/);
  assert.deepEqual(calls[0].params.slice(0, 3), ["RedX", "RedX", ["刘童璇"]]);
  assert.equal(reports[0].version, 2);
  assert.equal(reports[0].previousUpdatedAt, "2026-07-20T00:00:00.000Z");
});

test("postgres meeting prep repository saves a subject-only sparse brief", async () => {
  const calls = [];
  const repository = createPostgresMeetingPrepRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ version: 1 }] };
    }
  });
  const result = await repository.save({
    id: "brief_sparse",
    companyName: "",
    subjectName: "刘童璇 · xLLM",
    meetingAt: "2026-07-20T00:00:00.000Z",
    sections: {}
  });
  assert.equal(result.ok, true);
  assert.equal(calls[0].params[2], "");
});
