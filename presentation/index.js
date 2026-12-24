"use strict";

const {
  createPresentationGenerationService
} = require("./presentation-generation-service.js");
const {
  createPresentationQualityGateService
} = require("./presentation-quality-gate-service.js");
const {
  createPresentationRendererGateway
} = require("./presentation-renderer-gateway.js");
const {
  inspectPptxBuffer,
  REQUIRED_OOXML_MEMBERS
} = require("./pptx-buffer-inspector.js");
const {
  createPresentationModule
} = require("./presentation-module.js");
const {
  inspectPresentationOoxmlGeometry
} = require("./presentation-ooxml-geometry-inspector.js");
const {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  normalizePresentationGenerationRequest
} = require("./presentation-generation-request.js");

module.exports = {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  REQUIRED_OOXML_MEMBERS,
  createPresentationGenerationService,
  createPresentationModule,
  createPresentationQualityGateService,
  createPresentationRendererGateway,
  inspectPptxBuffer,
  inspectPresentationOoxmlGeometry,
  normalizePresentationGenerationRequest
};
