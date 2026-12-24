"use strict";
const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
const { stableHash } = require("../../shared/vector-document-utils.js");

function createMaterialDocumentDerivation(document, chunking, embeddingIdentity) {
  return createDerivedArtifactDescriptor({
    artifactType: "material-vector-document",
    transformKey: "material-vector-index",
    transformVersion: 1,
    sourceRevision: document.contentHash,
    dependencies: {
      documentBuilderVersion: 1,
      chunking,
      embedding: embeddingIdentity
    }
  });
}

function createMaterialChunkDerivation(content, chunking, embeddingIdentity) {
  return createDerivedArtifactDescriptor({
    artifactType: "material-vector-chunk",
    transformKey: "material-chunk-embedding",
    transformVersion: 1,
    sourceRevision: stableHash(content),
    dependencies: { chunking, embedding: embeddingIdentity }
  });
}

module.exports = { createMaterialDocumentDerivation, createMaterialChunkDerivation };
