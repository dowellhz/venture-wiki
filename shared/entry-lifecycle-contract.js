"use strict";

const ENTRY_STATES = Object.freeze({
  DRAFT: "草稿",
  PUBLISHED: "已发布",
  ARCHIVED: "已归档"
});

const DRAFT_STATES = Object.freeze({
  DRAFT: "草稿",
  PUBLISHED: "已发布",
  REJECTED: "已退回",
  ARCHIVED: "已归档"
});

module.exports = {
  DRAFT_STATES,
  ENTRY_STATES
};
