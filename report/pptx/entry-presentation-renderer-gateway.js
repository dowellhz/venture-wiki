"use strict";

const {
  createPresentationRendererGateway
} = require("../../presentation/index.js");

function createEntryPresentationRendererGateway({ primary = null, fallback } = {}) {
  return createPresentationRendererGateway({
    primary,
    fallback,
    primaryName: "presenton",
    fallbackName: "pptxgenjs",
    describeFallback: ({ error }) => `Presenton 自动回退：${error}`
  });
}

module.exports = { createEntryPresentationRendererGateway };
