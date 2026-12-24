"use strict";

const ENTRY_STATUS = Object.freeze({
  DRAFT: "draft",
  PUBLISHED: "published",
  ARCHIVED: "archived"
});

const STATUS_ALIASES = Object.freeze({
  草稿: ENTRY_STATUS.DRAFT,
  已发布: ENTRY_STATUS.PUBLISHED,
  已归档: ENTRY_STATUS.ARCHIVED
});

class Entry {
  constructor({
    id = "",
    title = "",
    type = "公司",
    status = ENTRY_STATUS.DRAFT,
    sections = {},
    publishedAt = "",
    updatedAt = ""
  } = {}) {
    this.id = String(id || "").trim();
    this.title = String(title || "").trim();
    this.type = String(type || "公司").trim();
    this.status = normalizeStatus(status);
    this.sections = sections && typeof sections === "object" ? { ...sections } : {};
    this.publishedAt = publishedAt || "";
    this.updatedAt = updatedAt || "";
  }

  static from(value = {}) {
    return value instanceof Entry ? value : new Entry(value);
  }

  canPublish() {
    return Boolean(this.id && this.title && this.status === ENTRY_STATUS.DRAFT && Object.keys(this.sections).length > 0);
  }

  publish({ now = () => new Date().toISOString() } = {}) {
    if (!this.canPublish()) throw new Error("Entry cannot be published");
    const timestamp = now();
    this.status = ENTRY_STATUS.PUBLISHED;
    this.publishedAt = timestamp;
    this.updatedAt = timestamp;
    return this;
  }

  toJSON() {
    return {
      id: this.id,
      title: this.title,
      type: this.type,
      status: this.status,
      sections: { ...this.sections },
      publishedAt: this.publishedAt,
      updatedAt: this.updatedAt
    };
  }
}

function normalizeStatus(status) {
  const value = String(status || "").trim();
  if (STATUS_ALIASES[value]) return STATUS_ALIASES[value];
  return Object.values(ENTRY_STATUS).includes(value) ? value : ENTRY_STATUS.DRAFT;
}

module.exports = { Entry, ENTRY_STATUS };
