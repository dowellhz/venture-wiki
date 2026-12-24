"use strict";

const { createContentRelationRoutes } = require("./content-relation-routes.js");
const { createCompanySimilarityRoutes } = require("./company-similarity-routes.js");
const { createResearchGraphRoutes } = require("./research-graph-routes.js");
const { createContentRecommendationRoutes } = require("./content-recommendation-routes.js");

function createApiRelationRouteGroup({
  json,
  logApi,
  readBodyJson,
  contentRelationService,
  companySimilarityService = null,
  usCompanySimilarityService = null,
  recommendationService = null,
  researchGraphService,
  isAdminUser
} = {}) {
  const relationFeedbackService = createRelationFeedbackPort(contentRelationService);
  return {
    companySimilarityRoutes: createCompanySimilarityRoutes({
      json,
      logApi,
      readBodyJson,
      isAdminUser,
      companySimilarityService,
      usCompanySimilarityService
    }),
    contentRelationRoutes: createContentRelationRoutes({
      json,
      logApi,
      readBodyJson,
      contentRelationService,
      relationFeedbackService,
      isAdminUser
    }),
    contentRecommendationRoutes: createContentRecommendationRoutes({
      json,
      logApi,
      readBodyJson,
      recommendationService,
      isAdminUser
    }),
    researchGraphRoutes: createResearchGraphRoutes({
      json,
      logApi,
      readBodyJson,
      researchGraphService,
      contentRelationService
    })
  };
}

function createRelationFeedbackPort(service) {
  if (typeof service?.listFeedback !== "function" || typeof service?.recordFeedback !== "function") {
    return null;
  }
  return Object.freeze({
    list: (message) => service.listFeedback(message),
    record: (message) => service.recordFeedback(message)
  });
}

module.exports = { createApiRelationRouteGroup };
