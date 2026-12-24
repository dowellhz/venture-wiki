"use strict";

const {
  test,
  assert,
  createFixture,
  failedCandidate,
  financingDraft
} = require("./helpers/financing-retained-draft-recovery-fixtures.js");

test("retained draft recovery never reopens an explicit manual entity review", async () => {
  for (const candidate of [
    {
      ...failedCandidate(),
      autoIngestDisposition: "manual-review",
      autoIngestFailureCategory: "entity-routing-evidence"
    },
    {
      ...failedCandidate(),
      autoIngestDisposition: "",
      workflow: {
        stage: "manual_review",
        outcome: "blocked",
        blockingCode: "entity-routing-evidence",
        nextAction: "manual_review"
      }
    }
  ]) {
    const fixture = createFixture({
      candidate,
      draft: financingDraft(),
      approval: { ok: true, entryId: "unsafe" }
    });

    const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

    assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
    assert.equal(fixture.approvalCalls.length, 0);
    assert.equal(fixture.marks.length, 0);
  }
});
