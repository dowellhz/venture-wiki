"use strict";

const { Result } = require("../shared/result.js");

function createEntityWatchService({
  repository = null,
  id = () => `watch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  now = () => new Date().toISOString()
} = {}) {
  async function subscribe(payload = {}) {
    const watch = normalizeWatch(payload, { id, now });
    if (!watch.actor || !watch.refId) return Result.fail("watch actor and entity are required");
    if (!repository?.upsertEntityWatch) return Result.fail("entity watch repository unavailable");
    try {
      return await repository.upsertEntityWatch(watch);
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function unsubscribe(payload = {}) {
    const actor = String(payload.actor || "").trim();
    const refType = normalizeRefType(payload.refType);
    const refId = String(payload.refId || "").trim();
    if (!actor || !refId) return Result.fail("watch actor and entity are required");
    if (!repository?.deleteEntityWatch) return Result.fail("entity watch repository unavailable");
    try {
      return await repository.deleteEntityWatch({ actor, refType, refId });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function list(actor = "") {
    const safeActor = String(actor || "").trim();
    if (!safeActor || !repository?.listEntityWatches) return Result.ok({ watches: [] });
    try {
      return Result.ok({ watches: await repository.listEntityWatches({ actor: safeActor }) });
    } catch (error) {
      return Result.fail(error, { watches: [] });
    }
  }

  async function readFeed(actor = "", options = {}) {
    const safeActor = String(actor || "").trim();
    if (!safeActor || !repository?.listEntityWatchChanges) return Result.ok({ items: [], unread: 0 });
    try {
      const items = await repository.listEntityWatchChanges({
        actor: safeActor,
        limit: Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 30))
      });
      return Result.ok({
        items,
        unread: items.filter((item) => item.unread).length
      });
    } catch (error) {
      return Result.fail(error, { items: [], unread: 0 });
    }
  }

  async function markSeen(payload = {}) {
    const actor = String(payload.actor || "").trim();
    if (!actor || !repository?.markEntityWatchesSeen) return Result.fail("entity watch repository unavailable");
    try {
      return await repository.markEntityWatchesSeen({
        actor,
        refType: payload.refType ? normalizeRefType(payload.refType) : "",
        refId: String(payload.refId || "").trim(),
        seenAt: now()
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { subscribe, unsubscribe, list, readFeed, markSeen };
}

function normalizeWatch(payload = {}, { id, now } = {}) {
  const timestamp = now();
  return {
    id: String(payload.id || id()),
    actor: String(payload.actor || "").trim(),
    refType: normalizeRefType(payload.refType),
    refId: String(payload.refId || "").trim(),
    label: String(payload.label || "").trim().slice(0, 200),
    channels: normalizeChannels(payload.channels),
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

function normalizeRefType(value = "") {
  return String(value || "").trim() === "us_company" ? "us_company" : "wiki_entry";
}

function normalizeChannels(value = []) {
  const channels = Array.isArray(value) ? value : [value];
  const allowed = new Set(["in_app", "email", "feishu"]);
  const normalized = Array.from(new Set(channels.map(String).filter((item) => allowed.has(item))));
  return normalized.length ? normalized : ["in_app"];
}

module.exports = {
  createEntityWatchService,
  normalizeChannels,
  normalizeWatch
};
