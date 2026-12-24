"use strict";

const { createEntryQualityDecision } = require("../../../quality/entry-quality-decision.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresEntryQualityDecisionCommandStore({
  withClient,
  upsertDraftWithClient,
  appendDecisionWithClient
} = {}) {
  async function commitBlockedDraftQualityDecision({ draft, qualityDecision } = {}) {
    if (!draft?.id || !qualityDecision?.decision) {
      return Result.fail("draft and quality decision required");
    }
    if (![withClient, upsertDraftWithClient, appendDecisionWithClient]
      .every((dependency) => typeof dependency === "function")) {
      return Result.fail("Draft quality decision boundary unavailable");
    }
    return withClient((client) => withTransaction(client, async (tx) => {
      const decision = createEntryQualityDecision({
        subjectType: "draft",
        subject: draft,
        draftId: draft.id,
        decision: qualityDecision.decision,
        actor: qualityDecision.actor,
        decidedAt: qualityDecision.decidedAt
      });
      await upsertDraftWithClient(tx, draft);
      const saved = await appendDecisionWithClient(tx, decision);
      return Result.ok({
        draftId: draft.id,
        qualityDecisionId: saved?.decisionId || decision.decisionId
      });
    })).catch((error) => Result.fail(error));
  }

  return Object.freeze({ commitBlockedDraftQualityDecision });
}

module.exports = { createPostgresEntryQualityDecisionCommandStore };
