"use strict";

const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  getContentRecommendationConfig,
  getContentRelationConfig,
  getDraftReviewRetentionConfig
} = require("../shared/runtime-config.js");
const { createResearchGraphService } = require("../report/research-graph-service.js");
const { createContentRelationService } = require("../content-relation/content-relation-service.js");
const {
  createPostgresContentRelationRepository
} = require("../storage/postgres/content-relation/postgres-content-relation-repository.js");
const { createRecommendationRuntime } = require("../recommendation/recommendation-runtime.js");
const { createStaleDraftArchivalService } = require("../entry/stale-draft-archival-service.js");
const {
  startContentRelationProjectionDrain,
  startDraftRetentionDrain,
  startRecommendationDrain
} = require("../server/server-lifecycle.js");

function createKnowledgeMaintenanceSchedulerRuntime({
  postgresWikiStore,
  contentRelationRepository = null,
  recommendationRepository = null,
  researchGraphPort = null,
  appendAuditEvent = async () => {},
  signalWithTimeout,
  logger = null,
  now = () => new Date().toISOString(),
  env = undefined,
  timers = {},
  factories = {}
} = {}) {
  if (!postgresWikiStore?.isEnabled?.()) throw new Error("Maintenance schedulers require PostgreSQL");
  const relationConfig = getContentRelationConfig(env);
  const buildResearchGraph = factories.createResearchGraphService || createResearchGraphService;
  const buildRelationRepository = factories.createPostgresContentRelationRepository
    || createPostgresContentRelationRepository;
  const buildContentRelation = factories.createContentRelationService || createContentRelationService;
  const buildRecommendation = factories.createRecommendationRuntime || createRecommendationRuntime;
  const buildArchival = factories.createStaleDraftArchivalService || createStaleDraftArchivalService;
  const researchGraphService = buildResearchGraph({
    runtimePort: researchGraphPort,
    investmentFieldTaxonomy,
    writesEnabled: relationConfig.legacyGraphWritesEnabled,
    now
  });
  const contentRelationService = buildContentRelation({
    postgresWikiStore,
    repository: contentRelationRepository || buildRelationRepository({ postgresWikiStore }),
    now,
    config: relationConfig,
    getModelConfig: require("../shared/runtime-config.js").getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    logger,
    researchGraphService
  });
  const recommendationService = buildRecommendation({
    postgresWikiStore,
    recommendationRepository,
    appendAuditEvent,
    now: () => new Date(now()),
    config: getContentRecommendationConfig(env)
  }).recommendationService;
  const staleDraftArchivalService = buildArchival({
    readDraftArchivalCandidates: postgresWikiStore.readDraftArchivalCandidates,
    archiveDraftRecord: postgresWikiStore.archiveDraftRecord,
    appendAuditEvent,
    now
  });
  const handles = [];

  async function start() {
    const relation = startContentRelationProjectionDrain({
      contentRelationService,
      jobLogger: logger,
      setIntervalImpl: timers.setInterval || setInterval
    });
    if (relation) handles.push(relation);
    const recommendation = startRecommendationDrain({
      recommendationService,
      jobLogger: logger,
      setIntervalImpl: timers.setInterval || setInterval
    });
    if (recommendation) {
      handles.push(recommendation.timer);
      await recommendation.initial;
    }
    const retention = startDraftRetentionDrain({
      staleDraftArchivalService,
      config: getDraftReviewRetentionConfig(env),
      jobLogger: logger,
      setIntervalImpl: timers.setInterval || setInterval
    });
    if (retention) {
      handles.push(retention.timer);
      await retention.initial;
    }
    logger?.info?.("maintenance schedulers started");
  }

  function close() {
    const clear = timers.clearInterval || clearInterval;
    for (const handle of handles.filter(Boolean)) clear(handle);
    handles.length = 0;
  }

  return Object.freeze({ close, start });
}

module.exports = { createKnowledgeMaintenanceSchedulerRuntime };
