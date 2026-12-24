"use strict";

const { createMarkdownEntryAiService, stripMarkdownFence } = require("../ai/public.js");

function createProfileMarkdownAiService(deps = {}) {
  return createMarkdownEntryAiService({
    ...deps,
    fixedLayoutTypes: "行业、人物或政策法规"
  });
}

module.exports = {
  createProfileMarkdownAiService,
  stripMarkdownFence
};
