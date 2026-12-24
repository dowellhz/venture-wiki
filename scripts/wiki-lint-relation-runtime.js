"use strict";

const {
  createPostgresContentRelationRepository
} = require("../storage/postgres/content-relation/postgres-content-relation-repository.js");
const {
  createRelationLintSnapshotService
} = require("../content-relation/relation-lint-snapshot-service.js");
const {
  createRelationLintCommandService
} = require("../content-relation/relation-lint-command-service.js");

function createWikiLintRelationRuntime({ postgresWikiStore, repository = null, now }) {
  const relationRepository = repository || createPostgresContentRelationRepository({ postgresWikiStore });
  const snapshotService = createRelationLintSnapshotService({ repository: relationRepository });
  return {
    relationSnapshotService: {
      readLintRelationSnapshot: snapshotService.readSnapshot
    },
    relationCommandService: createRelationLintCommandService({
      repository: relationRepository,
      now
    })
  };
}

module.exports = {
  createWikiLintRelationRuntime
};
