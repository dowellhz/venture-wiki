"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWriteRoutes } = require("../routes/entry-write-routes.js");
const { createIngestRoutes } = require("../routes/ingest-routes.js");
const { createServerJobRunnerFactory } = require("../server/server-job-runners.js");
const receipt = { ok: true, id: "version-1", entryId: "entry-1", versionNo: 1 };

for (const path of ["/api/drafts/approve", "/api/entries/regenerate", "/api/ingest-materials"]) {
  test(`${path} reuses only server-confirmed publication versions`, async () => {
    for (const confirmed of [true, false]) {
      let writes = 0, response;
      const result = { ok: true, entryId: "entry-1", autoApproved: true, ...(confirmed ? { publicationVersion: receipt } : {}) };
      const deps = { json: async (_res, value) => { response = value; },
        readBodyJson: async () => ({ entryId: "entry-1", draftId: "draft-1", publicationVersion: receipt }),
        entryMutationAuthorization: { authorizeManage: () => ({ ok: true, actor: "admin" }) },
        entryWorkflowService: { approveDraft: async () => result, regenerateEntryDraft: async () => result },
        ingestService: { ingestMaterials: async () => result },
        recordEntryVersionFromState: async () => { writes++; },
        wikiLintService: { runLint: async () => ({ ok: true }) }, readClientStateForResponse: async () => ({}),
        runCancelableJob: async (_id, run) => run({}) };
      const routes = path.includes("ingest-materials") ? createIngestRoutes(deps) : createEntryWriteRoutes(deps);
      await routes.handle({ method: "POST" }, {}, new URL(`http://localhost${path}`));
      assert.equal(response.ok, true);
      assert.equal(writes, confirmed ? 0 : 1, "client receipt cannot suppress version recording");
    }
  });
}

for (const type of ["ingest-materials", "entry-regenerate"]) {
  test(`${type} restart runner preserves the committed version without another record`, async () => {
    let writes = 0;
    const result = { ok: true, autoApproved: true, entryId: "entry-1", publicationVersion: receipt };
    const service = createServerJobRunnerFactory({ readClientState: async () => ({}),
      postgresWikiStore: { readEntryById: async () => ({ id: "entry-1" }), writeEntryRecord: async () => ({ ok: true }),
        recordEntryVersionAndUpdatePointer: async () => { writes++; return receipt; } },
      runtimeRefs: { ingestService: { ingestMaterials: async () => result },
        entryWorkflowService: { regenerateEntryDraft: async () => result }, wikiLintService: { runLint: async () => ({ ok: true }) } } });
    const actual = await service.createPersistedJobRunner({ type, payload: { entryId: "entry-1" } })({});
    assert.deepEqual(actual.publicationVersion, receipt);
    assert.equal(writes, 0);
  });
}
