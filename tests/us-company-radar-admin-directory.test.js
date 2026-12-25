const test = require("node:test");
const assert = require("node:assert/strict");

const { createUsCompanyRadarAdminService } = require("../us-company/admin-service.js");
const { createLocalUsCompanyDirectoryStateReader } = require("../storage/local/us-company-directory-state-reader.js");

test("admin status reconciles candidates linked to native US companies as published", async () => {
  let savedState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_xcures",
        nameEn: "XCures",
        status: "auto_publish_ready",
        linkedEntryId: "us_xcures",
        linkedEntryTitle: "xCures",
        matchStatus: "linked_existing_candidate",
        updatedAt: "2026-07-01T00:00:00.000Z"
      }],
      runs: []
    }
  };
  const writes = [];
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      writes.push(next);
      savedState = next;
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRecords: async () => [{
        id: "us_xcures",
        type: "US公司",
        title: "xCures",
        website: "https://xcures.com",
        updatedAt: "2026-07-01T01:00:00.000Z",
        usCompanyStorageVersion: 2
      }]
    }
  });

  const result = await service.getStatus();
  const candidate = result.candidates[0];

  assert.equal(candidate.status, "published_new");
  assert.equal(candidate.publishedUsCompanyId, "us_xcures");
  assert.equal(candidate.publishedEntryId, "");
  assert.equal(candidate.ingestStatus, "completed");
  assert.equal(writes.length, 1);
});

test("worker recovery reconciles native matches even when status reads use a precomputed page", async () => {
  let radar = {
    config: { enabled: "1", autoPublishEnabled: "1" },
    candidates: [{
      id: "candidate_oxmiq",
      nameEn: "OXMIQ",
      status: "auto_publish_ready",
      linkedEntryId: "us_oxmiq",
      linkedEntryTitle: "OXMIQ",
      matchStatus: "linked_existing_candidate"
    }],
    runs: []
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({ usCompanyRadar: radar }),
    writeState: async (state) => {
      radar = state.usCompanyRadar;
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRadarState: async () => radar,
      writeUsCompanyRadarState: async (next) => {
        radar = next;
      },
      readUsCompanyRadarStatusState: async () => ({
        usCompanyRadarStatusPrecomputed: true,
        usCompanyRadar: radar,
        usCompanyRadarMetrics: { totalCandidates: 1 },
        usCompanyRadarPage: { candidates: { total: 1 }, runs: { total: 0 } }
      }),
      readUsCompanyRecords: async () => [{
        id: "us_oxmiq",
        type: "US公司",
        title: "OXMIQ",
        usCompanyStorageVersion: 2
      }]
    }
  });

  const result = await service.runAction({ action: "recover-candidates", actor: "worker" });
  const candidate = result.candidates.find((item) => item.id === "candidate_oxmiq");
  assert.equal(result.recovered, 1);
  assert.equal(candidate.status, "published_new");
  assert.equal(candidate.publishedUsCompanyId, "us_oxmiq");
});

test("admin status reads generated US companies from company store for published counts", async () => {
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({
      usCompanyRadar: {
        candidates: [
          { id: "candidate_acme", nameEn: "Acme", status: "published_new", publishedUsCompanyId: "us_acme", updatedAt: "2026-07-01T00:00:00.000Z" },
          { id: "candidate_bad", nameEn: "Bad Lead", status: "archived_low_confidence", updatedAt: "2026-07-01T00:00:00.000Z" }
        ],
        runs: []
      }
    }),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRecords: async () => [
        { id: "us_acme", type: "US公司", title: "Acme Inc.", updatedAt: "2026-07-01T01:00:00.000Z", usCompanyStorageVersion: 2 },
        { id: "us_beta", type: "US公司", title: "Beta AI", updatedAt: "2026-07-01T02:00:00.000Z", usCompanyStorageVersion: 2 }
      ]
    }
  });

  const result = await service.getStatus();

  assert.equal(result.radarCandidateCount, 2);
  assert.equal(result.directoryItemCount, 2);
  assert.equal(result.metrics.totalCandidates, 2);
  assert.equal(result.metrics.generatedCompanies, 2);
  assert.equal(result.metrics.published, 2);
  assert.equal(result.metrics.archived, 1);
  assert.equal(result.candidates.length, 3);
  assert.ok(result.candidates.some((candidate) => candidate.nameEn === "Beta AI" && candidate.syntheticRadarCandidate));
});

test("admin status can use precomputed paged US radar state without full radar read", async () => {
  let fullRadarRead = false;
  const service = createUsCompanyRadarAdminService({
    readState: async () => {
      throw new Error("full state read should not be used");
    },
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRadarState: async () => {
        fullRadarRead = true;
        return {};
      },
      readUsCompanyRadarStatusState: async (options) => {
        assert.deepEqual(options, { candidateLimit: 2, runLimit: 20 });
        return {
          usCompanyRadarStatusPrecomputed: true,
          usCompanyRadar: {
            config: { enabled: "1" },
            candidates: [
              { id: "candidate_1", nameEn: "Paged AI", status: "discovered" },
              { id: "candidate_2", nameEn: "Ready AI", status: "auto_publish_ready" }
            ],
            runs: [{ id: "run_1", finishedAt: "2026-07-01T00:00:00.000Z" }]
          },
          latestRun: { id: "run_1", finishedAt: "2026-07-01T00:00:00.000Z" },
          usCompanyRadarMetrics: { totalCandidates: 12, published: 5, archived: 2, active: 5 },
          usCompanyRadarPage: { candidates: { total: 12 }, runs: { total: 4 } }
        };
      },
      readUsCompanyRecords: async () => []
    }
  });

  const result = await service.getStatus({ candidateLimit: "2", runLimit: "1" });

  assert.equal(fullRadarRead, false);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.radarCandidateCount, 12);
  assert.equal(result.pagination.candidates.hasMore, true);
  assert.equal(result.metrics.totalCandidates, 12);
  assert.equal(result.metrics.published, 5);
  assert.equal(result.runs.length, 1);
  assert.equal(result.pagination.runs.hasMore, true);
});

test("worker status uses precomputed metrics without hydrating the full US company directory", async () => {
  let directoryReads = 0;
  const service = createUsCompanyRadarAdminService({
    readState: async () => { throw new Error("full state read should not be used"); },
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRadarStatusState: async (options) => {
        assert.deepEqual(options, { candidateLimit: 1, runLimit: 20 });
        return {
          usCompanyRadarStatusPrecomputed: true,
          usCompanyRadar: {
            config: { enabled: "1", autoEnrichEnabled: "1" },
            candidates: [{ id: "candidate_1", status: "discovered" }],
            runs: [{ id: "run_1", status: "succeeded", finishedAt: "2026-10-21T00:00:00.000Z" }]
          },
          latestRun: { id: "run_1", status: "succeeded", finishedAt: "2026-10-21T00:00:00.000Z" },
          usCompanyRadarMetrics: { totalCandidates: 42, active: 1, published: 41 },
          usCompanyRadarPage: { candidates: { total: 42 }, runs: { total: 3 } }
        };
      },
      readUsCompanyRecords: async () => {
        directoryReads += 1;
        return [];
      }
    }
  });

  const result = await service.getWorkerStatus();

  assert.equal(directoryReads, 0);
  assert.equal(result.radarCandidateCount, 42);
  assert.equal(result.metrics.active, 1);
  assert.equal(result.latestRun.id, "run_1");
  assert.equal(result.candidates, undefined);
  assert.equal(result.directoryItems, undefined);
});

test("admin directory pages generated and linked US companies", async () => {
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({
      usCompanyRadar: {
        candidates: [
          { id: "raw", nameEn: "Raw AI", status: "discovered", updatedAt: "2026-06-30T00:00:00.000Z" },
          { id: "published_1", nameEn: "Acme AI", status: "published_new", publishedEntryId: "entry_1", investors: "Example Ventures", updatedAt: "2026-06-30T03:00:00.000Z" },
          { id: "linked_1", nameEn: "Beta Bio", status: "linked_existing", linkedEntryId: "entry_2", investors: "Bio Capital", updatedAt: "2026-06-30T02:00:00.000Z" },
          { id: "published_2", nameEn: "Gamma Robotics", status: "published_new", publishedEntryId: "entry_3", investors: "Example Ventures", updatedAt: "2026-06-30T01:00:00.000Z" }
        ],
        runs: []
      }
    }),
    writeState: async () => {},
    appendAuditEvent: async () => {}
  });

  const page = await service.getDirectory({ page: "1", pageSize: "2", q: "Example", sort: "name_asc" });
  assert.equal(page.ok, true);
  assert.equal(page.total, 2);
  assert.deepEqual(page.items.map((item) => item.id), ["published_1", "published_2"]);
  assert.equal(page.pagination.pageSize, 2);
  assert.equal(page.metrics.total, 3);

  const linked = await service.getDirectory({ filter: "linked" });
  assert.deepEqual(linked.items.map((item) => item.id), ["linked_1"]);
});

test("admin directory reads generated US companies from dedicated company store first", async () => {
  let legacyQueryCalled = false;
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({ usCompanyRadar: { candidates: [], runs: [] } }),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRecords: async () => [{
        id: "us_company_1",
        title: "Dedicated AI",
        type: "US公司",
        status: "已发布",
        summary: "Dedicated AI 是一家美国公司。",
        updatedAt: "2026-06-30T00:00:00.000Z",
        tags: ["US"]
      }],
      query: async () => {
        legacyQueryCalled = true;
        return { rows: [] };
      }
    }
  });

  const page = await service.getDirectory({ page: "1", pageSize: "10" });

  assert.equal(page.ok, true);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].nameEn, "Dedicated AI");
  assert.equal(page.items[0].publishedEntryId, "");
  assert.equal(legacyQueryCalled, false);
});

test("admin directory does not read ordinary entry fallback when US store is empty", async () => {
  let ordinaryQueryCalled = false;
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({ usCompanyRadar: { candidates: [], runs: [] } }),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRecords: async () => [],
      query: async () => {
        ordinaryQueryCalled = true;
        return {
          rows: [{
            data: {
              id: "entry_ordinary_us",
              title: "Ordinary US",
              type: "公司",
              tags: ["US"]
            }
          }]
        };
      }
    }
  });

  const page = await service.getDirectory({ page: "1", pageSize: "10" });

  assert.equal(page.ok, true);
  assert.equal(page.total, 0);
  assert.equal(ordinaryQueryCalled, false);
});

test("admin directory can read local US company entries through state reader", async () => {
  const auditEvents = [];
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({
      usCompanyRadar: { candidates: [], runs: [] }
    }),
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    usCompanyDirectoryStateReader: createLocalUsCompanyDirectoryStateReader({
      readState: async () => ({
        usCompanyRadar: { candidates: [], runs: [] },
        usCompanyEntries: [{
          id: "us_company_local",
          companyId: "us_company_local",
          publishedUsCompanyId: "us_company_local",
          nameEn: "Local Smoke AI",
          oneLinerZh: "本地 file-mode US 公司目录样本。",
          fundingRound: "Seed",
          status: "published_new",
          updatedAt: "2026-07-01T00:00:00.000Z"
        }]
      }),
      appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
    })
  });

  const status = await service.getStatus();

  assert.equal(status.ok, true);
  assert.equal(status.directoryItemCount, 1);
  assert.equal(status.directoryItems[0].nameEn, "Local Smoke AI");
  assert.equal(auditEvents.some((event) => event.type === "us_company.directory.local_projection_read"), true);
});

test("admin directory falls back to local state reader when native store is disabled", async () => {
  let nativeReadCalled = false;
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({ usCompanyRadar: { candidates: [], runs: [] } }),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      isEnabled: () => false,
      readUsCompanyRecords: async () => {
        nativeReadCalled = true;
        return [];
      }
    },
    usCompanyDirectoryStateReader: {
      readGeneratedUsCompanyEntries: async () => [{
        id: "us_file_mode_admin",
        title: "Admin File Mode AI",
        type: "US公司",
        updatedAt: "2026-07-01T00:00:00.000Z"
      }]
    }
  });

  const status = await service.getStatus();

  assert.equal(status.ok, true);
  assert.equal(status.directoryItemCount, 1);
  assert.equal(status.directoryItems[0].nameEn, "Admin File Mode AI");
  assert.equal(nativeReadCalled, false);
});

test("admin can archive stale low-confidence US candidates", async () => {
  const auditEvents = [];
  let savedState = {
    usCompanyRadar: {
      config: { lowConfidenceRetentionDays: "30" },
      candidates: [
        { id: "old_low", nameEn: "Old Low", status: "low_confidence", discoveredAt: "2026-04-01T00:00:00.000Z" },
        { id: "old_published", nameEn: "Old Published", status: "published_new", publishedEntryId: "entry_1", discoveredAt: "2026-04-01T00:00:00.000Z" },
        { id: "fresh_low", nameEn: "Fresh Low", status: "low_confidence", discoveredAt: new Date().toISOString() }
      ],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
  });
  const result = await service.runAction({ action: "archive-stale-low-confidence", actor: "test", retentionDays: 30 });
  assert.equal(result.ok, true);
  assert.equal(result.candidates.find((item) => item.id === "old_low").status, "archived_low_confidence");
  assert.equal(result.candidates.find((item) => item.id === "old_published").status, "published_new");
  assert.equal(result.candidates.find((item) => item.id === "fresh_low").status, "low_confidence");
  assert.equal(auditEvents[0].type, "us_company.radar.archive_stale_low_confidence");
  assert.equal(auditEvents[0].detail.archived, 1);
});

test("radar page requests the compact store view without changing full status reads", async () => {
  const requests = [];
  const service = createUsCompanyRadarAdminService({
    postgresWikiStore: {
      readUsCompanyRadarStatusState: async options => {
        requests.push(options);
        return { usCompanyRadarStatusPrecomputed: true, usCompanyRadar: { candidates: [], runs: [] } };
      },
      readUsCompanyRecords: () => assert.fail("full company read"),
      readUsCompanyDirectoryRecords: async () => []
    }
  });
  await service.getStatus({ pageView: true });
  await service.getStatus();
  assert.deepEqual(requests.map(request => request.pageView), [true, undefined]);
});
