"use strict";

const { createReviewInboxService } = require("../review-inbox/review-inbox-service.js");
const { createReviewInboxRoutes } = require("./review-inbox-routes.js");
const { createEntityWatchService } = require("../entity-watch/entity-watch-service.js");
const { createEntityWatchRoutes } = require("./entity-watch-routes.js");

function createReviewInboxRouteGroup({
  json,
  logApi,
  readBodyJson,
  isAdminUser,
  readClientStateCore,
  personDuplicateReviewStateService,
  postgresWikiStore,
  getDraftPublicationFreshnessConfig,
  getDraftReviewRetentionConfig,
  entityWatchService: injectedEntityWatchService,
  reviewInboxService: injectedReviewInboxService,
  now
} = {}) {
  const reviewInboxService = injectedReviewInboxService === undefined
    ? createReviewInboxService({
        readDrafts: async () => (await readClientStateCore())?.drafts || [],
        readPersonDuplicateReviews: () => personDuplicateReviewStateService.listPendingReviews(),
        getDraftPublicationFreshnessConfig,
        getDraftReviewRetentionConfig,
        now
      })
    : injectedReviewInboxService;
  const reviewInboxRoutes = createReviewInboxRoutes({
    json,
    logApi,
    reviewInboxService,
    isAdminUser
  });
  const entityWatchService = injectedEntityWatchService === undefined
    ? createEntityWatchService({ repository: postgresWikiStore })
    : injectedEntityWatchService;
  const entityWatchRoutes = createEntityWatchRoutes({
    json,
    logApi,
    readBodyJson,
    entityWatchService
  });
  return {
    reviewInboxRoutes: {
      async handle(...args) {
        if (await reviewInboxRoutes.handle(...args)) return true;
        return entityWatchRoutes.handle(...args);
      }
    }
  };
}

module.exports = { createReviewInboxRouteGroup };
